import { config } from '../config.js';
import { sleep } from '../clients/rateLimiter.js';
import {
  fetchTrendingPools,
  fetchNewPools,
  fetchDexPools,
  fetchPoolOhlcv,
  fetchSolanaMarketMacro,
  getGeckoClientStats
} from '../clients/geckoClient.js';
import {
  fetchSolanaNetworkTelemetry,
  fetchTokenMintAudit,
  getSolanaRpcStats
} from '../clients/solanaRpcClient.js';
import {
  buildPoolUniverse,
  computeFullAnalytics,
  buildMultiWindowFallbackSeries
} from '../analytics/engine.js';
import { generateAlphaBriefing } from '../media/briefingEngine.js';

class PulseService {
  constructor() {
    this.startedAt = Date.now();
    this.lastManualRefreshAt = 0;
    this.lastSnapshot = null;
    this.lastPools = [];
    this.feedStore = new Map(); // key -> { cohort, payload, fetchedAt }
    this.dexEnrichmentPromise = null;
    this.coreLoadPromise = null;
    this.stopped = false;
  }

  shutdown() {
    this.stopped = true;
  }

  /**
   * Loads core live feeds (Trending, New, Top pools + CoinGecko SOL macro + Solana RPC)
   * and triggers staggered background enrichment across Raydium, Meteora, Orca & PumpSwap.
   */
  async getSnapshot({ forceRefresh = false, waitForDexEnrichment = false } = {}) {
    const now = Date.now();
    const isFresh = this.lastSnapshot && (now - this.lastSnapshot.syncedAt) < config.cacheTtl.poolsMs;

    if (!forceRefresh && isFresh) {
      // Refresh lightweight Solana RPC telemetry if >30s old without blocking pool cache
      if (!this.lastSnapshot.solanaRpc || (now - (this.lastSnapshot.solanaRpc.fetchedAt || 0)) > config.cacheTtl.rpcTelemetryMs) {
        fetchSolanaNetworkTelemetry()
          .then((rpc) => {
            if (this.lastSnapshot) this.lastSnapshot.solanaRpc = rpc;
          })
          .catch(() => {});
      }
      if (waitForDexEnrichment && this.dexEnrichmentPromise) {
        await this.dexEnrichmentPromise;
      }
      return {
        analytics: this.lastSnapshot,
        pools: this.lastPools
      };
    }

    if (!this.coreLoadPromise || forceRefresh) {
      this.coreLoadPromise = this._loadCoreAndAssemble(forceRefresh).finally(() => {
        this.coreLoadPromise = null;
      });
    }

    await this.coreLoadPromise;

    // Trigger non-blocking progressive per-DEX enrichment for Raydium, Meteora, Orca, PumpSwap
    this._triggerDexEnrichment(forceRefresh);
    if (waitForDexEnrichment && this.dexEnrichmentPromise) {
      await this.dexEnrichmentPromise;
    }

    return {
      analytics: this.lastSnapshot,
      pools: this.lastPools
    };
  }

  async _loadCoreAndAssemble(forceRefresh) {
    // Run CoinGecko macro & Solana RPC in parallel with the serialized GeckoTerminal core feeds
    const macroPromise = fetchSolanaMarketMacro({ forceRefresh }).catch((err) => ({
      error: err.message,
      solPriceUsd: null,
      solChange24hPct: null,
      trendingCoins: []
    }));

    const rpcPromise = fetchSolanaNetworkTelemetry().catch((err) => ({
      error: err.message,
      slot: null,
      tps: null,
      nonVoteTps: null
    }));

    const trendingRes = await fetchTrendingPools({ page: 1, forceRefresh });
    this.feedStore.set('trending', { cohort: 'trending', payload: trendingRes.data, fetchedAt: trendingRes.fetchedAt });

    const newRes = await fetchNewPools({ page: 1, forceRefresh });
    this.feedStore.set('new', { cohort: 'new', payload: newRes.data, fetchedAt: newRes.fetchedAt });

    const [macro, solanaRpc] = await Promise.all([macroPromise, rpcPromise]);
    this._rebuildAnalytics({ macro, solanaRpc });
  }

  _triggerDexEnrichment(forceRefresh = false) {
    if (this.stopped || this.dexEnrichmentPromise) return;

    const now = Date.now();
    const allFresh = config.trackedDexes.every((dex) => {
      const entry = this.feedStore.get(`dex:${dex}`);
      return entry && (now - entry.fetchedAt) < config.cacheTtl.dexPoolsMs;
    });
    if (!forceRefresh && allFresh) return;

    this.dexEnrichmentPromise = (async () => {
      for (const dex of config.trackedDexes) {
        if (this.stopped) break;
        await sleep(config.geckoBackgroundDelayMs);
        if (this.stopped) break;
        try {
          const res = await fetchDexPools(dex, { page: 1, forceRefresh });
          if (this.stopped) break;
          this.feedStore.set(`dex:${dex}`, {
            cohort: `dex_${dex}`,
            payload: res.data,
            fetchedAt: res.fetchedAt
          });
          this._rebuildAnalytics({
            macro: this.lastSnapshot?.macro,
            solanaRpc: this.lastSnapshot?.solanaRpc
          });
        } catch (err) {
          // Stop background enrichment gently if upstream signals 429, preserving quota for interactive OHLCV
          if (String(err.message).includes('429')) break;
        }
      }
    })().finally(() => {
      this.dexEnrichmentPromise = null;
    });
  }

  _rebuildAnalytics({ macro, solanaRpc }) {
    const feeds = Array.from(this.feedStore.values());
    const pools = buildPoolUniverse(feeds, Date.now());
    const dexEnriched = config.trackedDexes.some((dex) => this.feedStore.has(`dex:${dex}`));
    const analytics = computeFullAnalytics(pools, {
      macro: macro || this.lastSnapshot?.macro || null,
      solanaRpc: solanaRpc || this.lastSnapshot?.solanaRpc || null,
      syncedAt: Date.now(),
      dexEnriched
    });

    this.lastPools = pools;
    this.lastSnapshot = analytics;
  }

  /**
   * Filters and sorts pools from the live universe
   */
  async queryPools(query = {}) {
    const { pools } = await this.getSnapshot();
    const {
      cohort = 'all',
      dex = 'all',
      signal = 'all',
      minLiq = 0,
      sort = 'vol24h',
      dir = 'desc',
      q = '',
      limit = 100
    } = query;

    let list = pools;

    if (cohort === 'trending') {
      list = list.filter((p) => p.cohorts.includes('trending'));
    } else if (cohort === 'new') {
      list = list.filter((p) => p.cohorts.includes('new'));
    } else if (cohort === 'organic') {
      list = list.filter((p) => p.metrics.flowSignalCode === 'organic');
    } else if (cohort === 'traps') {
      list = list.filter((p) => p.metrics.trapSeverity >= 35 || p.metrics.flowSignalCode === 'wash');
    }

    if (dex && dex !== 'all') {
      const target = String(dex).toLowerCase();
      list = list.filter((p) =>
        p.dexFamily.toLowerCase() === target || p.dexId.toLowerCase().includes(target)
      );
    }

    if (signal && signal !== 'all') {
      list = list.filter((p) => p.metrics.flowSignalCode === signal);
    }

    const minLiqNum = Number(minLiq) || 0;
    if (minLiqNum > 0) {
      list = list.filter((p) => (p.reserveUsd || 0) >= minLiqNum);
    }

    const term = String(q || '').trim().toLowerCase();
    if (term) {
      list = list.filter((p) =>
        p.name.toLowerCase().includes(term) ||
        p.baseSymbol.toLowerCase().includes(term) ||
        p.baseName.toLowerCase().includes(term) ||
        p.address.toLowerCase().includes(term) ||
        p.baseMint.toLowerCase().includes(term) ||
        p.dexName.toLowerCase().includes(term)
      );
    }

    const sortAccessors = {
      vol24h: (p) => p.volumeUsd.h24 ?? -1,
      vol1h: (p) => p.volumeUsd.h1 ?? -1,
      liquidity: (p) => p.reserveUsd ?? -1,
      liqToFdv: (p) => p.metrics.liqToFdvPct ?? -1,
      turnover: (p) => p.metrics.volToLiqRatio ?? -1,
      buyPressure1h: (p) => p.transactions.h1.buyRatioPct ?? -1,
      buyPressure5m: (p) => p.transactions.m5.buyRatioPct ?? -1,
      rotation: (p) => p.metrics.rotationPace ?? -1,
      healthScore: (p) => p.metrics.healthScore ?? -1,
      trapSeverity: (p) => p.metrics.trapSeverity ?? -1,
      change24h: (p) => p.priceChangePct.h24 ?? -9999,
      ageHours: (p) => p.ageHours ?? 999999
    };

    const getVal = sortAccessors[sort] || sortAccessors.vol24h;
    const multiplier = dir === 'asc' ? 1 : -1;

    const sorted = [...list].sort((a, b) => (getVal(a) - getVal(b)) * multiplier);
    const maxItems = Math.max(1, Math.min(250, Number(limit) || 100));

    return {
      totalMatched: sorted.length,
      totalUniverse: pools.length,
      syncedAt: this.lastSnapshot?.syncedAt || Date.now(),
      pools: sorted.slice(0, maxItems)
    };
  }

  /**
   * Deep live pool inspection: real GeckoTerminal OHLCV candles + real Solana Mainnet RPC token mint audit
   */
  async getPoolDetail(poolAddress) {
    const { pools } = await this.getSnapshot();
    const pool = pools.find((p) => p.address === poolAddress);
    if (!pool) {
      return null;
    }

    // Choose appropriate OHLCV granularity for pool age
    const isVeryYoung = pool.ageHours !== null && pool.ageHours < 6;
    const timeframe = isVeryYoung ? 'minute' : 'hour';
    const aggregate = isVeryYoung ? 15 : 1;

    const [ohlcvResult, mintAuditResult] = await Promise.allSettled([
      fetchPoolOhlcv(poolAddress, { timeframe, aggregate, limit: 24 }),
      fetchTokenMintAudit(pool.baseMint)
    ]);

    let ohlcv;
    if (ohlcvResult.status === 'fulfilled' && ohlcvResult.value.candles.length >= 2) {
      ohlcv = ohlcvResult.value;
    } else {
      ohlcv = {
        candles: buildMultiWindowFallbackSeries(pool),
        timeframe: 'multi_window',
        aggregate: 1,
        source: 'geckoterminal_multi_window',
        cached: true,
        fetchedAt: Date.now(),
        note: ohlcvResult.status === 'rejected'
          ? 'Using live GeckoTerminal multi-window price trajectory while OHLCV quota cools down'
          : 'Pool too fresh for multi-bar OHLCV; showing live multi-window trajectory'
      };
    }

    const onChainAudit = mintAuditResult.status === 'fulfilled' ? mintAuditResult.value : null;

    // Cross-check On-Chain FDV using live Solana RPC supply * live GeckoTerminal USD price
    let fdvCrossCheck = null;
    if (onChainAudit?.uiSupply && pool.priceUsd) {
      const rpcComputedFdvUsd = onChainAudit.uiSupply * pool.priceUsd;
      const variancePct = pool.fdvUsd && pool.fdvUsd > 0
        ? Number((((rpcComputedFdvUsd - pool.fdvUsd) / pool.fdvUsd) * 100).toFixed(2))
        : null;
      fdvCrossCheck = {
        rpcComputedFdvUsd: Number(rpcComputedFdvUsd.toFixed(2)),
        geckoFdvUsd: pool.fdvUsd,
        variancePct
      };
    }

    return {
      pool,
      ohlcv,
      onChainAudit,
      fdvCrossCheck
    };
  }

  /**
   * Automated Live Alpha Briefing (X Thread + Markdown Newsletter + JSON Feed)
   */
  async getAlphaBriefing() {
    const { analytics } = await this.getSnapshot();
    return generateAlphaBriefing(analytics);
  }

  /**
   * Rate-limit-safe manual refresh
   */
  async triggerRefresh() {
    const now = Date.now();
    const elapsed = now - this.lastManualRefreshAt;
    if (elapsed < config.refreshCooldownMs && this.lastSnapshot) {
      const retryInSec = Math.ceil((config.refreshCooldownMs - elapsed) / 1000);
      return {
        refreshed: false,
        cooldown: true,
        retryInSec,
        syncedAt: this.lastSnapshot.syncedAt,
        poolCount: this.lastPools.length
      };
    }
    this.lastManualRefreshAt = now;
    const { analytics, pools } = await this.getSnapshot({ forceRefresh: true });
    return {
      refreshed: true,
      cooldown: false,
      syncedAt: analytics.syncedAt,
      poolCount: pools.length
    };
  }

  /**
   * RFC-4180 CSV export of the live telemetry dataset
   */
  async exportCsv() {
    const { pools } = await this.getSnapshot();
    const headers = [
      'pool_address',
      'pair_name',
      'base_symbol',
      'base_mint',
      'dex_family',
      'dex_protocol',
      'cohorts',
      'price_usd',
      'liquidity_usd',
      'fdv_usd',
      'liq_to_fdv_pct',
      'vol_1h_usd',
      'vol_24h_usd',
      'vol_to_liq_turnover',
      'rotation_pace_x',
      'buy_ratio_5m_pct',
      'buy_ratio_1h_pct',
      'buy_ratio_24h_pct',
      'unique_traders_24h',
      'trades_per_trader_24h',
      'price_change_1h_pct',
      'price_change_24h_pct',
      'age_hours',
      'flow_signal',
      'health_score',
      'trap_severity',
      'risk_flags',
      'geckoterminal_url'
    ];

    const esc = (v) => {
      if (v === null || v === undefined) return '';
      const str = String(v);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const rows = pools.map((p) => [
      p.address,
      p.name,
      p.baseSymbol,
      p.baseMint,
      p.dexFamily,
      p.dexName,
      p.cohorts.join('|'),
      p.priceUsd,
      p.reserveUsd,
      p.fdvUsd,
      p.metrics.liqToFdvPct,
      p.volumeUsd.h1,
      p.volumeUsd.h24,
      p.metrics.volToLiqRatio,
      p.metrics.rotationPace,
      p.transactions.m5.buyRatioPct,
      p.transactions.h1.buyRatioPct,
      p.transactions.h24.buyRatioPct,
      p.transactions.h24.uniqueTraders,
      p.metrics.tradesPerTrader24h,
      p.priceChangePct.h1,
      p.priceChangePct.h24,
      p.ageHours,
      p.metrics.flowSignal,
      p.metrics.healthScore,
      p.metrics.trapSeverity,
      p.riskFlags.join('; '),
      p.links.geckoTerminal
    ].map(esc).join(','));

    return [headers.join(','), ...rows].join('\n');
  }

  getHealth() {
    return {
      status: 'ok',
      service: 'LongTail Pulse',
      version: '1.0.0',
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      trackedPoolCount: this.lastPools.length,
      dexEnriched: this.lastSnapshot?.dexEnriched ?? false,
      lastSyncedAt: this.lastSnapshot?.syncedAt ?? null,
      clients: {
        ...getGeckoClientStats(),
        solanaRpc: getSolanaRpcStats()
      }
    };
  }
}

export const pulseService = new PulseService();
