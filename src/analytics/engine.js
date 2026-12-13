/**
 * LongTail Pulse — Quantitative Solana Long-Tail DEX Analytics Engine
 * Pure deterministic analytics computed strictly from live CoinGecko / GeckoTerminal pool telemetry.
 */

const MAJOR_DEX_FAMILIES = [
  { family: 'Raydium', match: (id, name) => id.includes('raydium') || name.includes('raydium') },
  { family: 'Meteora', match: (id, name) => id.includes('meteora') || name.includes('meteora') },
  { family: 'Orca', match: (id, name) => id.includes('orca') || name.includes('orca') },
  { family: 'PumpSwap', match: (id, name) => id.includes('pump') || name.includes('pump') }
];

export function normalizeDexFamily(dexId = '', dexName = '') {
  const id = String(dexId || '').toLowerCase();
  const name = String(dexName || '').toLowerCase();
  for (const item of MAJOR_DEX_FAMILIES) {
    if (item.match(id, name)) return item.family;
  }
  return 'Other';
}

function num(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function nullableNum(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function median(values) {
  const arr = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (arr.length === 0) return null;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 === 1 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

export function mean(values) {
  const arr = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (arr.length === 0) return null;
  return arr.reduce((acc, v) => acc + v, 0) / arr.length;
}

function round(val, digits = 2) {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

function calcBuyPressure(windowObj) {
  const buys = num(windowObj?.buys, 0);
  const sells = num(windowObj?.sells, 0);
  const total = buys + sells;
  const buyers = num(windowObj?.buyers, 0);
  const sellers = num(windowObj?.sellers, 0);
  const uniqueTraders = num(windowObj?.unique_traders, Math.max(buyers, sellers));
  const buyRatioPct = total > 0 ? round((buys / total) * 100, 1) : null;
  const netPressure = total > 0 ? round(((buys - sells) / total) * 100, 1) : 0; // -100 to +100
  return { buys, sells, total, buyers, sellers, uniqueTraders, buyRatioPct, netPressure };
}

/**
 * Indexes JSON:API `included` entries (tokens & dexes) by id
 */
export function indexIncluded(included = []) {
  const map = new Map();
  for (const item of included || []) {
    if (item && item.id) {
      map.set(item.id, item);
    }
  }
  return map;
}

/**
 * Normalizes a single GeckoTerminal JSON:API pool record into a full analytics object
 */
export function normalizePool(rawPool, includedMap, cohortTag, nowMs = Date.now()) {
  const attr = rawPool?.attributes || {};
  const rels = rawPool?.relationships || {};

  const address = attr.address || String(rawPool?.id || '').replace(/^solana_/, '');
  const baseTokenId = rels.base_token?.data?.id || '';
  const quoteTokenId = rels.quote_token?.data?.id || '';
  const dexId = rels.dex?.data?.id || 'unknown';

  const baseIncluded = includedMap.get(baseTokenId)?.attributes || {};
  const quoteIncluded = includedMap.get(quoteTokenId)?.attributes || {};
  const dexIncluded = includedMap.get(dexId)?.attributes || {};

  const baseMint = baseIncluded.address || baseTokenId.replace(/^solana_/, '');
  const quoteMint = quoteIncluded.address || quoteTokenId.replace(/^solana_/, '');
  const dexName = dexIncluded.name || dexId;
  const dexFamily = normalizeDexFamily(dexId, dexName);

  const pairParts = String(attr.name || '').split('/').map((s) => s.trim());
  const baseSymbol = baseIncluded.symbol || pairParts[0] || 'UNKNOWN';
  const quoteSymbol = quoteIncluded.symbol || pairParts[1] || 'SOL';

  const priceUsd = nullableNum(attr.base_token_price_usd);
  const reserveUsd = num(attr.reserve_in_usd, 0);
  const fdvUsd = nullableNum(attr.fdv_usd);
  const marketCapUsd = nullableNum(attr.market_cap_usd);
  const valuationUsd = fdvUsd && fdvUsd > 0 ? fdvUsd : (marketCapUsd && marketCapUsd > 0 ? marketCapUsd : null);

  const createdAtMs = attr.pool_created_at ? Date.parse(attr.pool_created_at) : null;
  const ageHours = createdAtMs && Number.isFinite(createdAtMs)
    ? Math.max(0.02, (nowMs - createdAtMs) / 3_600_000)
    : null;

  const vol = {
    m5: num(attr.volume_usd?.m5, 0),
    m15: num(attr.volume_usd?.m15, 0),
    m30: num(attr.volume_usd?.m30, 0),
    h1: num(attr.volume_usd?.h1, 0),
    h6: num(attr.volume_usd?.h6, 0),
    h24: num(attr.volume_usd?.h24, 0)
  };

  const priceChange = {
    m5: nullableNum(attr.price_change_percentage?.m5),
    m15: nullableNum(attr.price_change_percentage?.m15),
    m30: nullableNum(attr.price_change_percentage?.m30),
    h1: nullableNum(attr.price_change_percentage?.h1),
    h6: nullableNum(attr.price_change_percentage?.h6),
    h24: nullableNum(attr.price_change_percentage?.h24)
  };

  const txns = {
    m5: calcBuyPressure(attr.transactions?.m5),
    m15: calcBuyPressure(attr.transactions?.m15),
    m30: calcBuyPressure(attr.transactions?.m30),
    h1: calcBuyPressure(attr.transactions?.h1),
    h6: calcBuyPressure(attr.transactions?.h6),
    h24: calcBuyPressure(attr.transactions?.h24)
  };

  // 1. Liquidity-to-FDV Health Ratio (%)
  const liqToFdvPct = valuationUsd && valuationUsd > 0
    ? round((reserveUsd / valuationUsd) * 100, 2)
    : null;

  let liqHealthTier = 'Unknown';
  if (liqToFdvPct !== null) {
    if (liqToFdvPct >= 15) liqHealthTier = 'Deep';
    else if (liqToFdvPct >= 5) liqHealthTier = 'Balanced';
    else if (liqToFdvPct >= 1.5) liqHealthTier = 'Thin';
    else liqHealthTier = 'Fragile';
  }

  // 2. 24h Volume-to-Liquidity Turnover Ratio
  const volToLiqRatio = reserveUsd >= 100 ? round(vol.h24 / reserveUsd, 2) : null;

  // Trader behavior ratios for Wash-Trade vs Organic classification
  const totalTx24h = txns.h24.total;
  const uniqueTraders24h = txns.h24.uniqueTraders;
  const tradesPerTrader24h = uniqueTraders24h > 0 ? round(totalTx24h / uniqueTraders24h, 2) : null;
  const avgTradeSizeUsd = totalTx24h > 0 ? round(vol.h24 / totalTx24h, 2) : null;

  // 3. Capital Rotation Velocity (1h volume run-rate vs 24h hourly average)
  const effectiveHours = ageHours !== null ? Math.min(24, Math.max(1, ageHours)) : 24;
  const hourlyAvgVol = vol.h24 / effectiveHours;
  const rotationPace = hourlyAvgVol > 50 ? round(vol.h1 / hourlyAvgVol, 2) : null;

  // 4. Buy Pressure Acceleration (5m vs 1h)
  const pressureDelta5mVs1h = (txns.m5.buyRatioPct !== null && txns.h1.buyRatioPct !== null)
    ? round(txns.m5.buyRatioPct - txns.h1.buyRatioPct, 1)
    : null;

  let momentumState = 'Neutral';
  if (pressureDelta5mVs1h !== null) {
    if (pressureDelta5mVs1h >= 8 && (txns.m5.buyRatioPct ?? 0) >= 55) momentumState = 'Accelerating';
    else if (pressureDelta5mVs1h <= -8 && (txns.m5.buyRatioPct ?? 100) <= 45) momentumState = 'Distributing';
    else if ((txns.h1.buyRatioPct ?? 50) >= 56) momentumState = 'Accumulating';
    else if ((txns.h1.buyRatioPct ?? 50) <= 44) momentumState = 'Selling';
  }

  // 5. Wash-Trade vs Organic Signal Classification
  const riskFlags = [];
  if (reserveUsd < 10_000) riskFlags.push('Paper-Thin Liquidity (<$10K)');
  else if (reserveUsd < 30_000) riskFlags.push('Shallow Depth (<$30K)');

  if (liqToFdvPct !== null && liqToFdvPct < 1.5) riskFlags.push(`Severe FDV Overhang (${liqToFdvPct}% Liq/FDV)`);
  if (volToLiqRatio !== null && volToLiqRatio > 100) riskFlags.push(`Extreme Turnover (${volToLiqRatio}x Vol/Liq)`);
  if (tradesPerTrader24h !== null && tradesPerTrader24h > 14 && totalTx24h >= 100) {
    riskFlags.push(`Bot/Wash Loop (${tradesPerTrader24h} txns/trader)`);
  }
  if (txns.h1.total >= 20 && txns.h1.buyRatioPct !== null && txns.h1.buyRatioPct < 36) {
    riskFlags.push(`Heavy 1h Sell Cascade (${txns.h1.buyRatioPct}% Buys)`);
  }
  if (ageHours !== null && ageHours < 2) {
    riskFlags.push('Ultra-Fresh Launch (<2h)');
  }
  if (vol.h24 > 50_000 && uniqueTraders24h > 0 && uniqueTraders24h < 40) {
    riskFlags.push(`Concentrated Wallet Flow (${uniqueTraders24h} traders)`);
  }

  let flowSignal = 'Organic';
  let flowSignalCode = 'organic';

  const isWashRisk =
    (volToLiqRatio !== null && volToLiqRatio > 100) ||
    (tradesPerTrader24h !== null && tradesPerTrader24h > 14 && totalTx24h >= 100) ||
    (reserveUsd < 10_000 && vol.h24 > 150_000) ||
    (vol.h24 > 100_000 && uniqueTraders24h > 0 && uniqueTraders24h < 35);

  if (isWashRisk) {
    flowSignal = 'Wash / Bot Risk';
    flowSignalCode = 'wash';
  } else if (vol.h24 < 5_000 || (volToLiqRatio !== null && volToLiqRatio < 0.25)) {
    flowSignal = 'Low Activity';
    flowSignalCode = 'quiet';
  } else if (
    reserveUsd >= 25_000 &&
    vol.h24 >= 50_000 &&
    (volToLiqRatio === null || (volToLiqRatio >= 0.8 && volToLiqRatio <= 35)) &&
    (uniqueTraders24h >= 80 || totalTx24h >= 200) &&
    (tradesPerTrader24h === null || tradesPerTrader24h <= 10)
  ) {
    flowSignal = 'Organic Surge';
    flowSignalCode = 'organic';
  } else {
    flowSignal = 'High-Velocity Speculation';
    flowSignalCode = 'speculation';
  }

  // 6. Composite Long-Tail Health Score (0 - 100)
  let score = 0;

  // Liquidity depth (max 25)
  if (reserveUsd >= 500_000) score += 25;
  else if (reserveUsd >= 150_000) score += 20;
  else if (reserveUsd >= 50_000) score += 15;
  else if (reserveUsd >= 15_000) score += 9;
  else if (reserveUsd >= 5_000) score += 4;

  // Liq/FDV health (max 20)
  if (liqToFdvPct !== null) {
    if (liqToFdvPct >= 15) score += 20;
    else if (liqToFdvPct >= 8) score += 16;
    else if (liqToFdvPct >= 4) score += 11;
    else if (liqToFdvPct >= 1.5) score += 6;
    else score += 1;
  } else {
    score += 8; // neutral if FDV unreported
  }

  // Organic flow quality (max 25)
  if (flowSignalCode === 'organic') score += 24;
  else if (flowSignalCode === 'speculation') score += 15;
  else if (flowSignalCode === 'quiet') score += 10;
  else score += 3; // wash risk penalty

  // Buy pressure sustainability (max 15)
  const bp1h = txns.h1.buyRatioPct ?? txns.h24.buyRatioPct ?? 50;
  if (bp1h >= 52 && bp1h <= 72) score += 15;
  else if (bp1h > 72) score += 11; // euphoric/one-sided slightly lower sustainability
  else if (bp1h >= 45) score += 9;
  else score += 3;

  // Pool survival maturity (max 15)
  if (ageHours !== null) {
    if (ageHours >= 720) score += 15;      // 30d+
    else if (ageHours >= 168) score += 13; // 7d+
    else if (ageHours >= 24) score += 10;  // 1d+
    else if (ageHours >= 6) score += 6;    // 6h+
    else score += 2;
  } else {
    score += 7;
  }

  const healthScore = Math.max(0, Math.min(100, Math.round(score)));

  // Risk Trap severity score (higher = riskier liquidity trap!)
  let trapSeverity = 0;
  if (reserveUsd < 10_000) trapSeverity += 35;
  else if (reserveUsd < 30_000) trapSeverity += 20;
  if (liqToFdvPct !== null && liqToFdvPct < 1.5) trapSeverity += 30;
  else if (liqToFdvPct !== null && liqToFdvPct < 3.5) trapSeverity += 15;
  if (flowSignalCode === 'wash') trapSeverity += 28;
  if (txns.h1.total >= 15 && (txns.h1.buyRatioPct ?? 50) < 40) trapSeverity += 18;
  if (vol.h24 >= 25_000 && reserveUsd < 25_000) trapSeverity += 12; // high volume luring traders into thin pool
  trapSeverity = Math.min(100, trapSeverity);

  return {
    id: rawPool?.id || `solana_${address}`,
    address,
    name: attr.name || `${baseSymbol} / ${quoteSymbol}`,
    baseSymbol,
    baseName: baseIncluded.name || baseSymbol,
    baseMint,
    baseImage: baseIncluded.image_url || null,
    coingeckoCoinId: baseIncluded.coingecko_coin_id || null,
    quoteSymbol,
    quoteMint,
    dexId,
    dexName,
    dexFamily,
    cohorts: [cohortTag],
    priceUsd,
    reserveUsd: round(reserveUsd, 2),
    fdvUsd: fdvUsd !== null ? round(fdvUsd, 2) : null,
    marketCapUsd: marketCapUsd !== null ? round(marketCapUsd, 2) : null,
    poolCreatedAt: attr.pool_created_at || null,
    ageHours: ageHours !== null ? round(ageHours, 2) : null,
    volumeUsd: {
      m5: round(vol.m5, 2),
      m15: round(vol.m15, 2),
      m30: round(vol.m30, 2),
      h1: round(vol.h1, 2),
      h6: round(vol.h6, 2),
      h24: round(vol.h24, 2)
    },
    priceChangePct: priceChange,
    transactions: txns,
    metrics: {
      liqToFdvPct,
      liqHealthTier,
      volToLiqRatio,
      tradesPerTrader24h,
      avgTradeSizeUsd,
      rotationPace,
      pressureDelta5mVs1h,
      momentumState,
      flowSignal,
      flowSignalCode,
      healthScore,
      trapSeverity
    },
    riskFlags,
    links: {
      geckoTerminal: `https://www.geckoterminal.com/solana/pools/${address}`,
      solscanPool: `https://solscan.io/account/${address}`,
      solscanToken: baseMint ? `https://solscan.io/token/${baseMint}` : null
    }
  };
}

/**
 * Merges multiple GeckoTerminal feed payloads into one deduplicated pool universe
 */
export function buildPoolUniverse(feedPayloads, nowMs = Date.now()) {
  const byAddress = new Map();

  for (const { cohort, payload } of feedPayloads) {
    if (!payload || !Array.isArray(payload.data)) continue;
    const includedMap = indexIncluded(payload.included || []);

    for (const rawPool of payload.data) {
      const normalized = normalizePool(rawPool, includedMap, cohort, nowMs);
      if (!normalized.address) continue;

      const existing = byAddress.get(normalized.address);
      if (!existing) {
        byAddress.set(normalized.address, normalized);
      } else {
        if (!existing.cohorts.includes(cohort)) {
          existing.cohorts.push(cohort);
        }
        // Keep richer metadata if one payload lacked image or coingeckoCoinId
        if (!existing.baseImage && normalized.baseImage) existing.baseImage = normalized.baseImage;
        if (!existing.coingeckoCoinId && normalized.coingeckoCoinId) existing.coingeckoCoinId = normalized.coingeckoCoinId;
      }
    }
  }

  return Array.from(byAddress.values()).sort((a, b) => (b.volumeUsd.h24 || 0) - (a.volumeUsd.h24 || 0));
}

function summarizeCohort(pools) {
  const count = pools.length;
  const totalVol24h = round(pools.reduce((s, p) => s + (p.volumeUsd.h24 || 0), 0), 2);
  const totalLiq = round(pools.reduce((s, p) => s + (p.reserveUsd || 0), 0), 2);
  const medianLiq = round(median(pools.map((p) => p.reserveUsd)), 2);
  const medianVol24h = round(median(pools.map((p) => p.volumeUsd.h24)), 2);
  const medianLiqToFdv = round(median(pools.map((p) => p.metrics.liqToFdvPct)), 2);
  const medianTurnover = round(median(pools.map((p) => p.metrics.volToLiqRatio)), 2);
  const avgBuyPressure1h = round(mean(pools.map((p) => p.transactions.h1.buyRatioPct)), 1);
  const avgBuyPressure24h = round(mean(pools.map((p) => p.transactions.h24.buyRatioPct)), 1);
  const avgHealthScore = round(mean(pools.map((p) => p.metrics.healthScore)), 1);
  const organicCount = pools.filter((p) => p.metrics.flowSignalCode === 'organic').length;
  const washCount = pools.filter((p) => p.metrics.flowSignalCode === 'wash').length;
  const avgTraders = round(mean(pools.map((p) => p.transactions.h24.uniqueTraders)), 0);

  return {
    poolCount: count,
    totalVolume24hUsd: totalVol24h,
    totalLiquidityUsd: totalLiq,
    medianLiquidityUsd: medianLiq,
    medianVolume24hUsd: medianVol24h,
    medianLiqToFdvPct: medianLiqToFdv,
    medianTurnover,
    avgBuyPressure1hPct: avgBuyPressure1h,
    avgBuyPressure24hPct: avgBuyPressure24h,
    avgHealthScore,
    organicPct: count > 0 ? round((organicCount / count) * 100, 1) : 0,
    washRiskPct: count > 0 ? round((washCount / count) * 100, 1) : 0,
    avgUniqueTraders24h: avgTraders
  };
}

/**
 * Computes DEX Market-Share Breakdown across Solana DEX venues
 */
export function computeDexBreakdown(pools) {
  const groups = new Map();
  const totalVol = pools.reduce((s, p) => s + (p.volumeUsd.h24 || 0), 0);
  const totalLiq = pools.reduce((s, p) => s + (p.reserveUsd || 0), 0);

  for (const pool of pools) {
    const fam = pool.dexFamily || 'Other';
    if (!groups.has(fam)) {
      groups.set(fam, { dexFamily: fam, pools: [], subProtocols: new Set() });
    }
    const g = groups.get(fam);
    g.pools.push(pool);
    g.subProtocols.add(pool.dexName);
  }

  return Array.from(groups.values())
    .map((g) => {
      const vol24h = g.pools.reduce((s, p) => s + (p.volumeUsd.h24 || 0), 0);
      const liq = g.pools.reduce((s, p) => s + (p.reserveUsd || 0), 0);
      const tx24h = g.pools.reduce((s, p) => s + (p.transactions.h24.total || 0), 0);
      return {
        dexFamily: g.dexFamily,
        subProtocols: Array.from(g.subProtocols),
        poolCount: g.pools.length,
        volume24hUsd: round(vol24h, 2),
        volumeSharePct: totalVol > 0 ? round((vol24h / totalVol) * 100, 1) : 0,
        liquidityUsd: round(liq, 2),
        liquiditySharePct: totalLiq > 0 ? round((liq / totalLiq) * 100, 1) : 0,
        txns24h: tx24h,
        medianTurnover: round(median(g.pools.map((p) => p.metrics.volToLiqRatio)), 2),
        avgBuyPressure1hPct: round(mean(g.pools.map((p) => p.transactions.h1.buyRatioPct)), 1),
        avgHealthScore: round(mean(g.pools.map((p) => p.metrics.healthScore)), 1)
      };
    })
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd);
}

/**
 * Computes the Long-Tail Pool Survival Curve: Pool Age Cohorts vs Retained Liquidity & Survival Rate
 */
export function computeSurvivalCurve(pools) {
  const buckets = [
    { id: 'lt_1h', label: '< 1h', minH: 0, maxH: 1 },
    { id: '1h_6h', label: '1h – 6h', minH: 1, maxH: 6 },
    { id: '6h_24h', label: '6h – 24h', minH: 6, maxH: 24 },
    { id: '1d_7d', label: '1d – 7d', minH: 24, maxH: 168 },
    { id: '7d_30d', label: '7d – 30d', minH: 168, maxH: 720 },
    { id: 'gt_30d', label: '30d+', minH: 720, maxH: Infinity }
  ];

  const SURVIVAL_LIQ_THRESHOLD = 50_000;

  return buckets.map((b) => {
    const matched = pools.filter((p) =>
      p.ageHours !== null && p.ageHours >= b.minH && p.ageHours < b.maxH
    );
    const survivors = matched.filter((p) => p.reserveUsd >= SURVIVAL_LIQ_THRESHOLD).length;
    return {
      bucketId: b.id,
      label: b.label,
      poolCount: matched.length,
      medianLiquidityUsd: round(median(matched.map((p) => p.reserveUsd)), 2) ?? 0,
      meanLiquidityUsd: round(mean(matched.map((p) => p.reserveUsd)), 2) ?? 0,
      medianVolume24hUsd: round(median(matched.map((p) => p.volumeUsd.h24)), 2) ?? 0,
      medianLiqToFdvPct: round(median(matched.map((p) => p.metrics.liqToFdvPct)), 2),
      survivalRatePct: matched.length > 0 ? round((survivors / matched.length) * 100, 1) : 0,
      avgHealthScore: round(mean(matched.map((p) => p.metrics.healthScore)), 1)
    };
  });
}

/**
 * Identifies the Top 5 Surging Long-Tail Pools and Top 3 Liquidity-Risk Traps from live data
 */
export function selectTopSurgingAndTraps(pools) {
  // Exclude blue-chip SOL/USDC/USDT stable pairs when picking long-tail surges
  const stableSymbols = new Set(['USDC', 'USDT', 'WSOL', 'SOL', 'JLP', 'JITOSOL', 'MSOL', 'BSOL', 'USDS', 'PYUSD']);

  const longTailCandidates = pools.filter((p) => {
    const base = String(p.baseSymbol || '').toUpperCase();
    return !stableSymbols.has(base) && (p.volumeUsd.h24 || 0) >= 15_000;
  });

  // Surging score balances organic health, positive volume velocity, liquidity depth, and buy pressure
  const surgingRanked = [...longTailCandidates]
    .filter((p) => p.reserveUsd >= 15_000 && p.metrics.flowSignalCode !== 'wash')
    .map((p) => {
      const surgeScore =
        Math.log10(Math.max(10, p.volumeUsd.h24)) * 12 +
        (p.metrics.healthScore * 0.55) +
        Math.min(25, Math.max(-10, (p.transactions.h1.buyRatioPct ?? 50) - 45)) +
        Math.min(18, (p.metrics.rotationPace ?? 1) * 5) +
        (p.metrics.flowSignalCode === 'organic' ? 12 : 0);
      return { pool: p, surgeScore: round(surgeScore, 2) };
    })
    .sort((a, b) => b.surgeScore - a.surgeScore);

  // Deduplicate by baseMint so Top 5 features 5 distinct long-tail tokens
  const seenSurgeMints = new Set();
  const topSurging = [];
  for (const item of surgingRanked) {
    const key = item.pool.baseMint || item.pool.baseSymbol;
    if (seenSurgeMints.has(key)) continue;
    seenSurgeMints.add(key);
    topSurging.push({ ...item.pool, surgeScore: item.surgeScore });
    if (topSurging.length >= 5) break;
  }

  // Fallback if universe is tight
  if (topSurging.length < 5) {
    for (const p of pools) {
      const key = p.baseMint || p.baseSymbol;
      if (seenSurgeMints.has(key)) continue;
      seenSurgeMints.add(key);
      topSurging.push({ ...p, surgeScore: p.metrics.healthScore });
      if (topSurging.length >= 5) break;
    }
  }

  // Liquidity-Risk Traps: pools with real activity/volume yet dangerous structural fragility
  const trapRanked = [...pools]
    .filter((p) => !seenSurgeMints.has(p.baseMint) && (p.riskFlags.length > 0 || p.metrics.trapSeverity >= 20))
    .sort((a, b) => {
      if (b.metrics.trapSeverity !== a.metrics.trapSeverity) {
        return b.metrics.trapSeverity - a.metrics.trapSeverity;
      }
      return (b.volumeUsd.h24 || 0) - (a.volumeUsd.h24 || 0);
    });

  const seenTrapMints = new Set();
  const topTraps = [];
  for (const p of trapRanked) {
    const key = p.baseMint || p.address;
    if (seenTrapMints.has(key)) continue;
    seenTrapMints.add(key);
    topTraps.push(p);
    if (topTraps.length >= 3) break;
  }

  return { topSurging, topTraps };
}

/**
 * Full Analytics Snapshot computed strictly from live fetched data
 */
export function computeFullAnalytics(pools, { macro = null, solanaRpc = null, syncedAt = Date.now(), dexEnriched = false } = {}) {
  const trendingPools = pools.filter((p) => p.cohorts.includes('trending'));
  const newPools = pools.filter((p) => p.cohorts.includes('new'));

  const overall = summarizeCohort(pools);
  const trendingStats = summarizeCohort(trendingPools);
  const newStats = summarizeCohort(newPools);
  const dexBreakdown = computeDexBreakdown(pools);
  const survivalCurve = computeSurvivalCurve(pools);
  const { topSurging, topTraps } = selectTopSurgingAndTraps(pools);

  // Scatter data: Liquidity Depth (X) vs Vol/Liq Turnover (Y), sized by 24h volume
  const scatterPoints = pools
    .filter((p) => p.reserveUsd >= 500 && p.metrics.volToLiqRatio !== null && p.metrics.volToLiqRatio > 0)
    .slice(0, 80)
    .map((p) => ({
      address: p.address,
      name: p.name,
      baseSymbol: p.baseSymbol,
      dexFamily: p.dexFamily,
      dexName: p.dexName,
      x: p.reserveUsd,
      y: p.metrics.volToLiqRatio,
      volume24hUsd: p.volumeUsd.h24,
      liqToFdvPct: p.metrics.liqToFdvPct,
      buyPressure1hPct: p.transactions.h1.buyRatioPct,
      healthScore: p.metrics.healthScore,
      flowSignal: p.metrics.flowSignal,
      flowSignalCode: p.metrics.flowSignalCode,
      cohorts: p.cohorts
    }));

  // Multi-window order flow aggregate across the entire long-tail market
  const aggregateOrderFlow = {
    m5: aggregateTxnsWindow(pools, 'm5'),
    h1: aggregateTxnsWindow(pools, 'h1'),
    h24: aggregateTxnsWindow(pools, 'h24')
  };

  return {
    syncedAt,
    dexEnriched,
    macro,
    solanaRpc,
    summary: {
      ...overall,
      trendingCount: trendingPools.length,
      newPoolsCount: newPools.length,
      riskTrapCount: pools.filter((p) => p.metrics.trapSeverity >= 40).length,
      aggregateOrderFlow
    },
    comparison: {
      trending: trendingStats,
      newPools: newStats
    },
    dexBreakdown,
    survivalCurve,
    scatterPoints,
    highlights: {
      topSurging,
      topTraps
    }
  };
}

function aggregateTxnsWindow(pools, key) {
  let buys = 0;
  let sells = 0;
  for (const p of pools) {
    buys += p.transactions[key]?.buys || 0;
    sells += p.transactions[key]?.sells || 0;
  }
  const total = buys + sells;
  return {
    buys,
    sells,
    total,
    buyRatioPct: total > 0 ? round((buys / total) * 100, 1) : 50
  };
}

/**
 * Fallback real multi-window trajectory derived mathematically from GeckoTerminal's
 * live price_change_percentage & volume_usd windows (used ONLY if upstream OHLCV hits 429).
 */
export function buildMultiWindowFallbackSeries(pool, nowMs = Date.now()) {
  const currentPrice = pool.priceUsd;
  if (!currentPrice || currentPrice <= 0) return [];

  const offsets = [
    { label: '-24h', msAgo: 24 * 3600_000, pct: pool.priceChangePct.h24, vol: pool.volumeUsd.h24 },
    { label: '-6h', msAgo: 6 * 3600_000, pct: pool.priceChangePct.h6, vol: pool.volumeUsd.h6 },
    { label: '-1h', msAgo: 1 * 3600_000, pct: pool.priceChangePct.h1, vol: pool.volumeUsd.h1 },
    { label: '-30m', msAgo: 30 * 60_000, pct: pool.priceChangePct.m30, vol: pool.volumeUsd.m30 },
    { label: '-15m', msAgo: 15 * 60_000, pct: pool.priceChangePct.m15, vol: pool.volumeUsd.m15 },
    { label: '-5m', msAgo: 5 * 60_000, pct: pool.priceChangePct.m5, vol: pool.volumeUsd.m5 }
  ];

  const points = [];
  for (const w of offsets) {
    if (w.pct === null || w.pct <= -99.9) continue;
    const pastPrice = currentPrice / (1 + (w.pct / 100));
    if (Number.isFinite(pastPrice) && pastPrice > 0) {
      points.push({
        timestamp: nowMs - w.msAgo,
        open: pastPrice,
        high: pastPrice,
        low: pastPrice,
        close: pastPrice,
        volumeUsd: w.vol || 0
      });
    }
  }
  points.push({
    timestamp: nowMs,
    open: currentPrice,
    high: currentPrice,
    low: currentPrice,
    close: currentPrice,
    volumeUsd: pool.volumeUsd.m5 || 0
  });
  return points;
}
