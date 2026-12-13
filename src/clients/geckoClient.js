import { config } from '../config.js';
import { ResilientFetcher } from './rateLimiter.js';

const geckoQueue = new ResilientFetcher('GeckoTerminal', {
  minIntervalMs: config.geckoMinIntervalMs,
  maxRetries: 2,
  timeoutMs: 15_000
});

const cgQueue = new ResilientFetcher('CoinGecko', {
  minIntervalMs: config.coingeckoMinIntervalMs,
  maxRetries: 2,
  timeoutMs: 15_000
});

function geckoHeaders() {
  const headers = {
    Accept: 'application/json;version=20230302',
    'User-Agent': 'LongTail-Pulse/1.0 (+https://superteam.fun/earn/hackathon/long-tail)'
  };
  if (config.coingeckoApiKey) {
    const headerName = config.coingeckoApiTier === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
    headers[headerName] = config.coingeckoApiKey;
  }
  return headers;
}

function coingeckoHeaders() {
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'LongTail-Pulse/1.0 (+https://superteam.fun/earn/hackathon/long-tail)'
  };
  if (config.coingeckoApiKey) {
    const headerName = config.coingeckoApiTier === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
    headers[headerName] = config.coingeckoApiKey;
  }
  return headers;
}

export async function fetchTrendingPools({ page = 1, forceRefresh = false } = {}) {
  const url = `${config.geckoTerminalBaseUrl}/networks/solana/trending_pools?include=base_token,quote_token,dex&page=${page}`;
  return geckoQueue.fetchJson(`gt:trending:${page}`, url, {
    ttlMs: config.cacheTtl.poolsMs,
    fetchOptions: { headers: geckoHeaders() },
    forceRefresh
  });
}

export async function fetchNewPools({ page = 1, forceRefresh = false } = {}) {
  const url = `${config.geckoTerminalBaseUrl}/networks/solana/new_pools?include=base_token,quote_token,dex&page=${page}`;
  return geckoQueue.fetchJson(`gt:new:${page}`, url, {
    ttlMs: config.cacheTtl.poolsMs,
    fetchOptions: { headers: geckoHeaders() },
    forceRefresh
  });
}

export async function fetchTopPools({ page = 1, forceRefresh = false } = {}) {
  const url = `${config.geckoTerminalBaseUrl}/networks/solana/pools?include=base_token,quote_token,dex&page=${page}`;
  return geckoQueue.fetchJson(`gt:top:${page}`, url, {
    ttlMs: config.cacheTtl.poolsMs,
    fetchOptions: { headers: geckoHeaders() },
    forceRefresh
  });
}

export async function fetchDexPools(dexId, { page = 1, forceRefresh = false } = {}) {
  const safeDex = encodeURIComponent(dexId);
  const url = `${config.geckoTerminalBaseUrl}/networks/solana/dexes/${safeDex}/pools?include=base_token,quote_token,dex&page=${page}`;
  return geckoQueue.fetchJson(`gt:dex:${dexId}:${page}`, url, {
    ttlMs: config.cacheTtl.dexPoolsMs,
    fetchOptions: { headers: geckoHeaders() },
    forceRefresh,
    priority: 'low',
    maxRetries: 0
  });
}

export async function fetchPoolOhlcv(poolAddress, { timeframe = 'hour', aggregate = 1, limit = 24 } = {}) {
  const safeAddr = encodeURIComponent(poolAddress);
  const url = `${config.geckoTerminalBaseUrl}/networks/solana/pools/${safeAddr}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}&currency=usd`;
  const res = await geckoQueue.fetchJson(`gt:ohlcv:${poolAddress}:${timeframe}:${aggregate}:${limit}`, url, {
    ttlMs: config.cacheTtl.ohlcvMs,
    fetchOptions: { headers: geckoHeaders() },
    priority: 'high',
    maxRetries: 1
  });

  const rawList = res.data?.data?.attributes?.ohlcv_list || [];
  // Sort ascending by timestamp for chart rendering
  const candles = rawList
    .map(([ts, o, h, l, c, v]) => ({
      timestamp: Number(ts) * 1000,
      open: Number(o),
      high: Number(h),
      low: Number(l),
      close: Number(c),
      volumeUsd: Number(v)
    }))
    .filter((c) => Number.isFinite(c.timestamp) && Number.isFinite(c.close))
    .sort((a, b) => a.timestamp - b.timestamp);

  return {
    candles,
    timeframe,
    aggregate,
    source: 'geckoterminal_ohlcv',
    cached: res.cached,
    fetchedAt: res.fetchedAt
  };
}

export async function fetchSolanaMarketMacro({ forceRefresh = false } = {}) {
  const priceUrl = `${config.coingeckoBaseUrl}/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_market_cap=true&include_last_updated_at=true`;
  const trendingUrl = `${config.coingeckoBaseUrl}/search/trending`;

  const [priceRes, trendingRes] = await Promise.allSettled([
    cgQueue.fetchJson('cg:sol_price', priceUrl, {
      ttlMs: config.cacheTtl.macroMs,
      fetchOptions: { headers: coingeckoHeaders() },
      forceRefresh
    }),
    cgQueue.fetchJson('cg:trending', trendingUrl, {
      ttlMs: config.cacheTtl.macroMs * 2,
      fetchOptions: { headers: coingeckoHeaders() },
      forceRefresh
    })
  ]);

  const solData = priceRes.status === 'fulfilled' ? priceRes.value.data?.solana : null;
  const trendingCoinsRaw = trendingRes.status === 'fulfilled' ? (trendingRes.value.data?.coins || []) : [];

  const trendingCoins = trendingCoinsRaw.slice(0, 7).map((entry) => {
    const item = entry.item || {};
    return {
      id: item.id,
      name: item.name,
      symbol: item.symbol,
      marketCapRank: item.market_cap_rank ?? null,
      thumb: item.thumb || null,
      priceUsd: item.data?.price ?? null,
      change24hPct: item.data?.price_change_percentage_24h?.usd ?? null
    };
  });

  return {
    solPriceUsd: solData?.usd ?? null,
    solChange24hPct: solData?.usd_24h_change ?? null,
    solVol24hUsd: solData?.usd_24h_vol ?? null,
    solMarketCapUsd: solData?.usd_market_cap ?? null,
    lastUpdatedAt: solData?.last_updated_at ? solData.last_updated_at * 1000 : Date.now(),
    trendingCoins,
    source: 'coingecko_v3',
    apiMode: config.coingeckoApiKey ? `coingecko_${config.coingeckoApiTier}_key` : 'public_no_key'
  };
}

export function getGeckoClientStats() {
  return {
    geckoTerminal: geckoQueue.getStats(),
    coinGecko: cgQueue.getStats(),
    apiMode: config.coingeckoApiKey ? `coingecko_${config.coingeckoApiTier}_key` : 'public_no_key',
    baseUrls: {
      geckoTerminal: config.geckoTerminalBaseUrl,
      coinGecko: config.coingeckoBaseUrl
    }
  };
}
