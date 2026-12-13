import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePool,
  buildPoolUniverse,
  computeFullAnalytics,
  computeDexBreakdown,
  computeSurvivalCurve,
  indexIncluded
} from '../src/analytics/engine.js';
import { generateAlphaBriefing } from '../src/media/briefingEngine.js';
import { createApp } from '../src/server.js';
import { pulseService } from '../src/services/pulseService.js';

// =========================================================================
// PART 1: Deterministic Quantitative Analytics Unit Tests
// =========================================================================

test('Analytics Engine: computes Liq/FDV, Vol/Liq Turnover, Buy Pressure & Organic vs Wash classification', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  const included = indexIncluded([
    {
      id: 'solana_MintOrganic1111111111111111111111111111111',
      type: 'token',
      attributes: { address: 'MintOrganic1111111111111111111111111111111', symbol: 'ORGX', name: 'OrganicX' }
    },
    {
      id: 'solana_MintWash1111111111111111111111111111111111',
      type: 'token',
      attributes: { address: 'MintWash1111111111111111111111111111111111', symbol: 'BOTZ', name: 'BotWash' }
    },
    { id: 'raydium-clmm', type: 'dex', attributes: { name: 'Raydium (CLMM)' } },
    { id: 'pumpswap', type: 'dex', attributes: { name: 'PumpSwap' } }
  ]);

  const organicRaw = {
    id: 'solana_PoolOrg1',
    attributes: {
      address: 'PoolOrg1',
      name: 'ORGX / SOL',
      base_token_price_usd: '0.25',
      reserve_in_usd: '200000',
      fdv_usd: '1000000',
      pool_created_at: '2026-12-01T00:00:00Z',
      volume_usd: { m5: '8000', h1: '95000', h6: '400000', h24: '1200000' },
      price_change_percentage: { m5: '2.1', h1: '8.4', h6: '15.0', h24: '42.0' },
      transactions: {
        m5: { buys: 42, sells: 18, buyers: 30, sellers: 14, unique_traders: 40 },
        h1: { buys: 310, sells: 190, buyers: 180, sellers: 120, unique_traders: 260 },
        h24: { buys: 2400, sells: 1600, buyers: 950, sellers: 700, unique_traders: 1400 }
      }
    },
    relationships: {
      base_token: { data: { id: 'solana_MintOrganic1111111111111111111111111111111' } },
      quote_token: { data: { id: 'solana_So11111111111111111111111111111111111111112' } },
      dex: { data: { id: 'raydium-clmm' } }
    }
  };

  const washRaw = {
    id: 'solana_PoolWash1',
    attributes: {
      address: 'PoolWash1',
      name: 'BOTZ / SOL',
      base_token_price_usd: '0.004',
      reserve_in_usd: '5000',
      fdv_usd: '2500000',
      pool_created_at: '2026-12-13T11:30:00Z',
      volume_usd: { m5: '25000', h1: '180000', h6: '900000', h24: '900000' },
      price_change_percentage: { m5: '-12.0', h1: '-25.0', h6: '110.0', h24: '110.0' },
      transactions: {
        m5: { buys: 10, sells: 40, buyers: 3, sellers: 4, unique_traders: 5 },
        h1: { buys: 80, sells: 220, buyers: 10, sellers: 12, unique_traders: 15 },
        h24: { buys: 500, sells: 700, buyers: 18, sellers: 20, unique_traders: 25 }
      }
    },
    relationships: {
      base_token: { data: { id: 'solana_MintWash1111111111111111111111111111111111' } },
      quote_token: { data: { id: 'solana_So11111111111111111111111111111111111111112' } },
      dex: { data: { id: 'pumpswap' } }
    }
  };

  const org = normalizePool(organicRaw, included, 'trending', now);
  const wash = normalizePool(washRaw, included, 'new', now);

  assert.equal(org.dexFamily, 'Raydium');
  assert.equal(org.metrics.liqToFdvPct, 20);
  assert.equal(org.metrics.liqHealthTier, 'Deep');
  assert.equal(org.metrics.volToLiqRatio, 6);
  assert.equal(org.transactions.m5.buyRatioPct, 70);
  assert.equal(org.transactions.h1.buyRatioPct, 62);
  assert.equal(org.transactions.h24.buyRatioPct, 60);
  assert.equal(org.metrics.flowSignalCode, 'organic');
  assert.ok(org.metrics.healthScore >= 75, `Expected high healthScore, got ${org.metrics.healthScore}`);

  assert.equal(wash.dexFamily, 'PumpSwap');
  assert.equal(wash.metrics.liqToFdvPct, 0.2);
  assert.equal(wash.metrics.liqHealthTier, 'Fragile');
  assert.equal(wash.metrics.volToLiqRatio, 180);
  assert.equal(wash.metrics.flowSignalCode, 'wash');
  assert.ok(wash.metrics.trapSeverity >= 70, `Expected high trapSeverity, got ${wash.metrics.trapSeverity}`);
  assert.ok(wash.riskFlags.length >= 3);

  // DEX Breakdown & Survival Curve verification
  const dexStats = computeDexBreakdown([org, wash]);
  assert.equal(dexStats.length, 2);
  assert.equal(dexStats[0].dexFamily, 'Raydium');
  assert.equal(Math.round(dexStats[0].volumeSharePct + dexStats[1].volumeSharePct), 100);

  const survival = computeSurvivalCurve([org, wash]);
  assert.equal(survival.length, 6);
  assert.equal(survival.find((b) => b.bucketId === 'lt_1h').poolCount, 1);
  assert.equal(survival.find((b) => b.bucketId === '7d_30d').poolCount, 1);
  assert.equal(survival.find((b) => b.bucketId === '7d_30d').survivalRatePct, 100);

  // Alpha Briefing verification
  const analytics = computeFullAnalytics([org, wash], {
    macro: { solPriceUsd: 58.12, solChange24hPct: 1.8, solVol24hUsd: 1.7e9 },
    solanaRpc: { slot: 480000000, nonVoteTps: 1450, epoch: 1113, epochProgressPct: 12.5 },
    syncedAt: now
  });
  const briefing = generateAlphaBriefing(analytics);
  assert.ok(briefing.thread.length >= 4);
  for (const tw of briefing.thread) {
    assert.ok(tw.charCount <= 280, `Tweet #${tw.index} exceeded 280 chars (${tw.charCount})`);
    assert.equal(tw.withinLimit, true);
  }
  assert.ok(briefing.markdown.includes('ORGX / SOL'));
  assert.ok(briefing.feed.items.length >= 2);
});

// =========================================================================
// PART 2: LIVE CoinGecko / GeckoTerminal + Solana Mainnet RPC HTTP Smoke Suite
// =========================================================================

test('Live Integration Suite: Express API + CoinGecko/GeckoTerminal + Solana Mainnet RPC', { timeout: 60_000 }, async (t) => {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    pulseService.shutdown();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  });

  let samplePoolAddress = null;

  await t.test('Frontend static assets serve 200 OK', async () => {
    const [htmlRes, cssRes, jsRes] = await Promise.all([
      fetch(`${baseUrl}/`),
      fetch(`${baseUrl}/styles.css`),
      fetch(`${baseUrl}/app.js`)
    ]);
    assert.equal(htmlRes.status, 200);
    assert.equal(cssRes.status, 200);
    assert.equal(jsRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('LONGTAIL PULSE'));
    assert.ok(html.includes('scatterChart'));
    assert.ok(html.includes('media-studio'));
  });

  await t.test('GET /api/overview fetches 100% live GeckoTerminal + CoinGecko + Solana Mainnet RPC data', async () => {
    const res = await fetch(`${baseUrl}/api/overview`);
    assert.equal(res.status, 200);
    const ov = await res.json();

    assert.ok(ov.summary.poolCount >= 20, `Expected >=20 live Solana pools, got ${ov.summary.poolCount}`);
    assert.ok(ov.summary.totalVolume24hUsd > 0, 'Expected real >$0 24h volume');
    assert.ok(ov.summary.totalLiquidityUsd > 0, 'Expected real >$0 liquidity');

    // CoinGecko Macro
    assert.ok(typeof ov.macro.solPriceUsd === 'number' && ov.macro.solPriceUsd > 1, `Expected live SOL USD price, got ${ov.macro.solPriceUsd}`);

    // Solana Mainnet RPC Telemetry
    assert.ok(typeof ov.solanaRpc.slot === 'number' && ov.solanaRpc.slot > 300_000_000, `Expected live Solana Mainnet slot, got ${ov.solanaRpc.slot}`);
    assert.ok(typeof ov.solanaRpc.nonVoteTps === 'number' && ov.solanaRpc.nonVoteTps > 10, `Expected live Solana non-vote TPS, got ${ov.solanaRpc.nonVoteTps}`);

    // Comparison, DEX Breakdown, Survival Curve, Highlights
    assert.ok(ov.comparison.trending.poolCount >= 10);
    assert.ok(ov.comparison.newPools.poolCount >= 10);
    assert.ok(ov.dexBreakdown.length >= 2, 'Expected multiple Solana DEX families');
    assert.equal(ov.survivalCurve.length, 6);
    assert.ok(ov.highlights.topSurging.length >= 3);
    assert.ok(ov.highlights.topTraps.length >= 1);
    assert.ok(ov.scatterPoints.length >= 10);

    samplePoolAddress = ov.highlights.topSurging[0].address;
  });

  await t.test('GET /api/pools supports filtering by cohort, DEX, liquidity, and sorting', async () => {
    const [allRes, trendRes, newRes] = await Promise.all([
      fetch(`${baseUrl}/api/pools?sort=vol24h&limit=30`),
      fetch(`${baseUrl}/api/pools?cohort=trending&sort=healthScore`),
      fetch(`${baseUrl}/api/pools?cohort=new&sort=turnover`)
    ]);
    assert.equal(allRes.status, 200);
    assert.equal(trendRes.status, 200);
    assert.equal(newRes.status, 200);

    const allData = await allRes.json();
    const trendData = await trendRes.json();
    const newData = await newRes.json();

    assert.ok(allData.pools.length >= 15);
    assert.ok(trendData.pools.every((p) => p.cohorts.includes('trending')));
    assert.ok(newData.pools.every((p) => p.cohorts.includes('new')));

    // Verify descending sort order
    if (allData.pools.length >= 2) {
      assert.ok(allData.pools[0].volumeUsd.h24 >= allData.pools[1].volumeUsd.h24);
    }
  });

  await t.test('GET /api/pools/:address/detail verifies live OHLCV + Solana Mainnet RPC token mint audit', async () => {
    assert.ok(samplePoolAddress, 'Missing sample pool address from overview');
    const res = await fetch(`${baseUrl}/api/pools/${encodeURIComponent(samplePoolAddress)}/detail`);
    assert.equal(res.status, 200);
    const detail = await res.json();

    assert.equal(detail.pool.address, samplePoolAddress);
    assert.ok(Array.isArray(detail.ohlcv.candles) && detail.ohlcv.candles.length >= 2, 'Expected real candle/trajectory series');
    assert.ok(detail.onChainAudit && detail.onChainAudit.verified === true, 'Expected verified Solana Mainnet RPC token mint audit');
    assert.ok(detail.onChainAudit.uiSupply > 0, 'Expected real positive on-chain token supply');
    assert.ok(detail.fdvCrossCheck && detail.fdvCrossCheck.rpcComputedFdvUsd > 0, 'Expected live RPC FDV cross-check');
  });

  await t.test('GET /api/briefing generates live X Thread (<=280 chars), Markdown Newsletter & JSON Feed', async () => {
    const [jsonRes, mdRes, txtRes, feedRes] = await Promise.all([
      fetch(`${baseUrl}/api/briefing`),
      fetch(`${baseUrl}/api/briefing?format=markdown`),
      fetch(`${baseUrl}/api/briefing?format=thread`),
      fetch(`${baseUrl}/api/briefing?format=feed`)
    ]);
    assert.equal(jsonRes.status, 200);
    assert.equal(mdRes.status, 200);
    assert.equal(txtRes.status, 200);
    assert.equal(feedRes.status, 200);

    const b = await jsonRes.json();
    assert.ok(b.thread.length >= 5);
    for (const tw of b.thread) {
      assert.ok(tw.charCount <= 280, `Live tweet #${tw.index} exceeded 280 chars: ${tw.charCount}`);
    }
    const md = await mdRes.text();
    assert.ok(md.includes('# LongTail Pulse'));
    assert.ok(md.includes('Top 5 Surging Solana Long-Tail Pools'));
    const feed = await feedRes.json();
    assert.equal(feed.version, 'https://jsonfeed.org/version/1.1');
    assert.ok(feed.items.length >= 5);
  });

  await t.test('GET /api/export/csv, /api/export/json, and /api/health succeed', async () => {
    const [csvRes, jsonRes, healthRes] = await Promise.all([
      fetch(`${baseUrl}/api/export/csv`),
      fetch(`${baseUrl}/api/export/json`),
      fetch(`${baseUrl}/api/health`)
    ]);
    assert.equal(csvRes.status, 200);
    assert.equal(jsonRes.status, 200);
    assert.equal(healthRes.status, 200);

    const csv = await csvRes.text();
    const lines = csv.trim().split('\n');
    assert.ok(lines.length >= 21, `Expected >=21 CSV lines, got ${lines.length}`);
    assert.ok(lines[0].includes('liq_to_fdv_pct'));

    const exported = await jsonRes.json();
    assert.ok(exported.pools.length >= 20);

    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.ok(health.trackedPoolCount >= 20);
  });
});
