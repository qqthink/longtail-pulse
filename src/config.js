import fs from 'node:fs';
import path from 'node:path';

// Lightweight .env loader (no external dependency needed)
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

const apiKey = (process.env.COINGECKO_API_KEY || '').trim();
const apiTier = (process.env.COINGECKO_API_TIER || 'demo').trim().toLowerCase();

export const config = {
  port: Number(process.env.PORT || 3090),
  coingeckoApiKey: apiKey,
  coingeckoApiTier: apiTier === 'pro' ? 'pro' : 'demo',

  // GeckoTerminal v2 public API vs CoinGecko Onchain API (identical JSON:API schema)
  geckoTerminalBaseUrl: apiKey
    ? (apiTier === 'pro'
      ? 'https://pro-api.coingecko.com/api/v3/onchain'
      : 'https://api.coingecko.com/api/v3/onchain')
    : 'https://api.geckoterminal.com/api/v2',

  // CoinGecko v3 Market API
  coingeckoBaseUrl: apiKey && apiTier === 'pro'
    ? 'https://pro-api.coingecko.com/api/v3'
    : 'https://api.coingecko.com/api/v3',

  // Solana Mainnet RPC (with safe public fallbacks)
  solanaRpcUrls: [
    process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
    'https://solana-rpc.publicnode.com'
  ].filter(Boolean),

  // Target Solana DEXes to aggregate
  trackedDexes: ['raydium', 'meteora', 'orca', 'pumpswap'],

  // Rate limiting & Cache TTLs (tuned to stay comfortably inside public quota)
  geckoMinIntervalMs: apiKey ? 350 : 2200,
  geckoBackgroundDelayMs: apiKey ? 400 : 4500,
  coingeckoMinIntervalMs: apiKey ? 350 : 2200,
  solanaRpcMinIntervalMs: 250,

  cacheTtl: {
    poolsMs: 150_000,       // 2.5 minutes fresh cache for pool feeds
    dexPoolsMs: 240_000,    // 4 minutes for per-DEX supplemental feeds
    macroMs: 150_000,       // 2.5 minutes for CoinGecko SOL macro
    ohlcvMs: 300_000,       // 5 minutes per pool OHLCV
    rpcTelemetryMs: 30_000, // 30 seconds for live Solana slot/TPS
    mintInfoMs: 600_000     // 10 minutes for immutable/slow-changing token mint audit
  },

  refreshCooldownMs: 30_000
};
