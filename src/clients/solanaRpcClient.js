import { config } from '../config.js';
import { ResilientFetcher } from './rateLimiter.js';

const rpcQueue = new ResilientFetcher('SolanaRPC', {
  minIntervalMs: config.solanaRpcMinIntervalMs,
  maxRetries: 1,
  timeoutMs: 10_000
});

async function postRpcWithFallback(cacheKey, payload, ttlMs) {
  let lastErr = null;
  for (let i = 0; i < config.solanaRpcUrls.length; i += 1) {
    const endpoint = config.solanaRpcUrls[i];
    try {
      const res = await rpcQueue.fetchJson(`${cacheKey}:${i}`, endpoint, {
        ttlMs,
        fetchOptions: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      });
      return { ...res, endpoint };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All Solana RPC endpoints failed');
}

/**
 * Fetches live Solana Mainnet-Beta block height, slot, epoch progress, and real-time TPS
 */
export async function fetchSolanaNetworkTelemetry() {
  const payload = [
    { jsonrpc: '2.0', id: 1, method: 'getEpochInfo' },
    { jsonrpc: '2.0', id: 2, method: 'getRecentPerformanceSamples', params: [4] }
  ];

  const { data, fetchedAt, cached, endpoint } = await postRpcWithFallback(
    'sol:telemetry',
    payload,
    config.cacheTtl.rpcTelemetryMs
  );

  const results = Array.isArray(data) ? data : [];
  const epochInfo = results.find((r) => r.id === 1)?.result || {};
  const perfSamples = results.find((r) => r.id === 2)?.result || [];

  let avgTps = null;
  let avgNonVoteTps = null;
  let avgSlotTimeMs = null;

  if (Array.isArray(perfSamples) && perfSamples.length > 0) {
    let totalTx = 0;
    let totalNonVote = 0;
    let totalSecs = 0;
    let totalSlots = 0;

    for (const s of perfSamples) {
      if (s.samplePeriodSecs > 0) {
        totalTx += Number(s.numTransactions || 0);
        totalNonVote += Number(s.numNonVoteTransactions ?? s.numTransactions ?? 0);
        totalSecs += Number(s.samplePeriodSecs || 0);
        totalSlots += Number(s.numSlots || 0);
      }
    }

    if (totalSecs > 0) {
      avgTps = Math.round(totalTx / totalSecs);
      avgNonVoteTps = Math.round(totalNonVote / totalSecs);
    }
    if (totalSlots > 0) {
      avgSlotTimeMs = Math.round((totalSecs * 1000) / totalSlots);
    }
  }

  const slotIndex = Number(epochInfo.slotIndex ?? 0);
  const slotsInEpoch = Number(epochInfo.slotsInEpoch ?? 432000);
  const epochProgressPct = slotsInEpoch > 0 ? Number(((slotIndex / slotsInEpoch) * 100).toFixed(2)) : null;

  return {
    slot: epochInfo.absoluteSlot ?? null,
    blockHeight: epochInfo.blockHeight ?? null,
    epoch: epochInfo.epoch ?? null,
    epochProgressPct,
    tps: avgTps,
    nonVoteTps: avgNonVoteTps,
    avgSlotTimeMs,
    rpcEndpoint: endpoint,
    cached,
    fetchedAt,
    source: 'solana_mainnet_rpc'
  };
}

/**
 * Verifies a Solana SPL / Token-2022 mint directly on-chain via Mainnet RPC:
 * supply, decimals, mintAuthority, freezeAuthority, and program standard.
 */
export async function fetchTokenMintAudit(mintAddress) {
  if (!mintAddress || mintAddress.length < 30) {
    return null;
  }

  const payload = [
    { jsonrpc: '2.0', id: 1, method: 'getTokenSupply', params: [mintAddress] },
    { jsonrpc: '2.0', id: 2, method: 'getAccountInfo', params: [mintAddress, { encoding: 'jsonParsed' }] }
  ];

  const { data, fetchedAt, cached, endpoint } = await postRpcWithFallback(
    `sol:mint:${mintAddress}`,
    payload,
    config.cacheTtl.mintInfoMs
  );

  const results = Array.isArray(data) ? data : [];
  const supplyRes = results.find((r) => r.id === 1)?.result?.value || null;
  const accountVal = results.find((r) => r.id === 2)?.result?.value || null;
  const parsed = accountVal?.data?.parsed || null;
  const info = parsed?.info || null;

  const uiSupply = supplyRes?.uiAmount ?? (info && info.supply && Number.isFinite(info.decimals)
    ? Number(info.supply) / (10 ** info.decimals)
    : null);

  const mintAuthority = info ? info.mintAuthority : undefined;
  const freezeAuthority = info ? info.freezeAuthority : undefined;
  const program = accountVal?.data?.program || null;
  const extensions = Array.isArray(info?.extensions)
    ? info.extensions.map((ext) => ext.extension).filter(Boolean)
    : [];

  return {
    mintAddress,
    verified: Boolean(info || supplyRes),
    program: program || 'unknown',
    isToken2022: program === 'spl-token-2022',
    decimals: supplyRes?.decimals ?? info?.decimals ?? null,
    uiSupply,
    rawSupply: supplyRes?.amount ?? info?.supply ?? null,
    mintAuthorityRevoked: mintAuthority === null,
    freezeAuthorityRevoked: freezeAuthority === null,
    mintAuthority: mintAuthority ?? null,
    freezeAuthority: freezeAuthority ?? null,
    extensions,
    rpcSlot: results.find((r) => r.id === 1)?.result?.context?.slot ?? null,
    rpcEndpoint: endpoint,
    cached,
    fetchedAt,
    source: 'solana_mainnet_rpc'
  };
}

export function getSolanaRpcStats() {
  return rpcQueue.getStats();
}
