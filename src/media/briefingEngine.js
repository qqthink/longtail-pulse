/**
 * LongTail Pulse — Automated "Long-Tail Alpha Briefing" Media Engine
 * Generates 100% live, data-grounded X/Twitter threads, Markdown newsletters, and JSON syndication feeds.
 */

function fmtUsd(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function fmtPct(n, withSign = true) {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  const sign = withSign && n > 0 ? '+' : '';
  return `${sign}${n.toFixed(1)}%`;
}

function fmtRatio(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  return `${n.toFixed(1)}x`;
}

function fmtAge(hours) {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return 'N/A';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${Math.round(hours / 24)}d`;
}

function fitTweet(text, limit = 280) {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1).trimEnd()}…`;
}

export function generateAlphaBriefing(analytics) {
  const isoTime = new Date(analytics.syncedAt || Date.now()).toISOString();
  const dateLabel = isoTime.slice(0, 10);
  const utcClock = `${isoTime.slice(11, 16)} UTC`;

  const macro = analytics.macro || {};
  const rpc = analytics.solanaRpc || {};
  const summary = analytics.summary || {};
  const dexTop = analytics.dexBreakdown?.[0];
  const dexSecond = analytics.dexBreakdown?.[1];
  const trending = analytics.comparison?.trending || {};
  const newPools = analytics.comparison?.newPools || {};
  const topSurging = analytics.highlights?.topSurging || [];
  const topTraps = analytics.highlights?.topTraps || [];
  const survival = analytics.survivalCurve || [];

  const solPriceStr = macro.solPriceUsd ? `$${Number(macro.solPriceUsd).toFixed(2)}` : 'Live';
  const solChgStr = macro.solChange24hPct !== null && macro.solChange24hPct !== undefined
    ? fmtPct(macro.solChange24hPct)
    : '';
  const tpsStr = rpc.nonVoteTps ? `${rpc.nonVoteTps.toLocaleString()} non-vote TPS` : 'Live Mainnet';
  const slotStr = rpc.slot ? `Slot #${Number(rpc.slot).toLocaleString()}` : '';

  // --- 1. X / Twitter Thread (each tweet structured cleanly under 280 chars) ---
  const tweets = [];

  tweets.push(
    `1/ Solana Long-Tail Pulse — Live Alpha Briefing (${dateLabel} ${utcClock})\n\n` +
    `$SOL ${solPriceStr} (${solChgStr}) | ${tpsStr}\n` +
    `Tracked ${summary.poolCount} live Solana DEX pools:\n` +
    `• 24h Vol: ${fmtUsd(summary.totalVolume24hUsd)}\n` +
    `• Total Liq: ${fmtUsd(summary.totalLiquidityUsd)}\n` +
    `• 1h Buy Pressure: ${summary.aggregateOrderFlow?.h1?.buyRatioPct ?? 'N/A'}%\n\n` +
    `Thread: Top 5 surging micro-caps + 3 liquidity traps`
  );

  if (dexTop) {
    const dexLines = analytics.dexBreakdown
      .slice(0, 4)
      .map((d) => `• ${d.dexFamily}: ${d.volumeSharePct}% vol (${fmtUsd(d.volume24hUsd)}) | ${d.poolCount} pools`)
      .join('\n');
    tweets.push(
      `2/ Solana DEX Capital Rotation:\n${dexLines}\n\n` +
      `Trending vs New Pools:\n` +
      `• Median Liq: ${fmtUsd(trending.medianLiquidityUsd)} vs ${fmtUsd(newPools.medianLiquidityUsd)}\n` +
      `• Median Turnover: ${fmtRatio(trending.medianTurnover)} vs ${fmtRatio(newPools.medianTurnover)}`
    );
  }

  topSurging.forEach((p, idx) => {
    const numIdx = tweets.length + 1;
    const sym = String(p.baseSymbol || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 12);
    const tweetText =
      `${numIdx}/ SURGE #${idx + 1}: $${sym} (${p.dexName})\n` +
      `• 24h Vol: ${fmtUsd(p.volumeUsd.h24)} | Liq: ${fmtUsd(p.reserveUsd)}\n` +
      `• Turnover: ${fmtRatio(p.metrics.volToLiqRatio)} | Liq/FDV: ${p.metrics.liqToFdvPct !== null ? `${p.metrics.liqToFdvPct}%` : 'N/A'}\n` +
      `• Buy Flow (5m/1h/24h): ${p.transactions.m5.buyRatioPct ?? '-'}% / ${p.transactions.h1.buyRatioPct ?? '-'}% / ${p.transactions.h24.buyRatioPct ?? '-'}%\n` +
      `• Signal: ${p.metrics.flowSignal} | Health: ${p.metrics.healthScore}/100`;
    tweets.push(tweetText);
  });

  if (topTraps.length > 0) {
    const trapLines = topTraps.map((p, i) => {
      const flag = p.riskFlags[0] || `Trap Risk ${p.metrics.trapSeverity}/100`;
      return `${i + 1}. $${String(p.baseSymbol).slice(0, 10)} (${p.dexFamily}): Liq ${fmtUsd(p.reserveUsd)}, Vol ${fmtUsd(p.volumeUsd.h24)} — ${flag}`;
    }).join('\n');

    tweets.push(
      `${tweets.length + 1}/ LIQUIDITY-RISK TRAPS TO WATCH:\n${trapLines}\n\n` +
      `Always inspect Liq/FDV ratio, unique trader breadth & SPL mint/freeze authority before chasing vertical green candles.`
    );
  }

  const lt1h = survival.find((s) => s.bucketId === 'lt_1h');
  const d1to7 = survival.find((s) => s.bucketId === '1d_7d');
  const gt30d = survival.find((s) => s.bucketId === 'gt_30d');
  tweets.push(
    `${tweets.length + 1}/ Long-Tail Survival Curve Snapshot:\n` +
    `• <1h pools: ${lt1h?.poolCount ?? 0} tracked, med liq ${fmtUsd(lt1h?.medianLiquidityUsd)}\n` +
    `• 1d–7d pools: ${d1to7?.poolCount ?? 0} tracked, ${d1to7?.survivalRatePct ?? 0}% hold >=$50K liq\n` +
    `• 30d+ veterans: ${gt30d?.poolCount ?? 0} tracked, med liq ${fmtUsd(gt30d?.medianLiquidityUsd)}\n\n` +
    `Powered by CoinGecko / GeckoTerminal API + Solana RPC (${slotStr}) #Solana #DeFi`
  );

  const normalizedTweets = tweets.map((t) => fitTweet(t, 280));
  const thread = normalizedTweets.map((text, index) => ({
    index: index + 1,
    total: normalizedTweets.length,
    charCount: text.length,
    withinLimit: text.length <= 280,
    text
  }));

  // --- 2. Markdown Research Newsletter ---
  const dexTableRows = (analytics.dexBreakdown || [])
    .map((d) => `| **${d.dexFamily}** | ${d.poolCount} | ${fmtUsd(d.volume24hUsd)} (${d.volumeSharePct}%) | ${fmtUsd(d.liquidityUsd)} (${d.liquiditySharePct}%) | ${fmtRatio(d.medianTurnover)} | ${d.avgBuyPressure1hPct ?? 'N/A'}% |`)
    .join('\n');

  const surgingMd = topSurging.map((p, idx) => (
    `### ${idx + 1}. ${p.name} — \`${p.dexName}\` *(Health ${p.metrics.healthScore}/100 · ${p.metrics.flowSignal})*\n` +
    `- **24h Volume / Liquidity**: ${fmtUsd(p.volumeUsd.h24)} vol vs ${fmtUsd(p.reserveUsd)} depth (**${fmtRatio(p.metrics.volToLiqRatio)}** turnover)\n` +
    `- **Valuation Depth**: FDV ${fmtUsd(p.fdvUsd)} | **Liq/FDV Ratio: ${p.metrics.liqToFdvPct !== null ? `${p.metrics.liqToFdvPct}%` : 'N/A'}** (${p.metrics.liqHealthTier})\n` +
    `- **Order Flow Pressure (Buy %)**: 5m \`${p.transactions.m5.buyRatioPct ?? 'N/A'}%\` · 1h \`${p.transactions.h1.buyRatioPct ?? 'N/A'}%\` · 24h \`${p.transactions.h24.buyRatioPct ?? 'N/A'}%\` (${p.transactions.h24.uniqueTraders.toLocaleString()} unique traders)\n` +
    `- **Pool Age / Rotation**: ${fmtAge(p.ageHours)} old · Hourly Run-Rate ${fmtRatio(p.metrics.rotationPace)} · 24h Price ${fmtPct(p.priceChangePct.h24)}\n` +
    `- **Links**: [GeckoTerminal](${p.links.geckoTerminal}) · [Solscan Pool](${p.links.solscanPool})`
  )).join('\n\n');

  const trapsMd = topTraps.map((p, idx) => (
    `### Risk Alert #${idx + 1}: ${p.name} — \`${p.dexName}\` *(Trap Severity ${p.metrics.trapSeverity}/100)*\n` +
    `- **Liquidity vs Volume Mismatch**: Only **${fmtUsd(p.reserveUsd)}** liquidity supporting **${fmtUsd(p.volumeUsd.h24)}** 24h volume (Turnover: ${fmtRatio(p.metrics.volToLiqRatio)}, Liq/FDV: ${p.metrics.liqToFdvPct !== null ? `${p.metrics.liqToFdvPct}%` : 'N/A'})\n` +
    `- **Active Risk Triggers**: ${p.riskFlags.join(' · ') || 'Elevated structural fragility'}\n` +
    `- **Inspect**: [GeckoTerminal](${p.links.geckoTerminal})`
  )).join('\n\n');

  const survivalMdRows = survival
    .map((b) => `| ${b.label} | ${b.poolCount} | ${fmtUsd(b.medianLiquidityUsd)} | ${fmtUsd(b.medianVolume24hUsd)} | ${b.survivalRatePct}% |`)
    .join('\n');

  const markdown = `# LongTail Pulse — Daily Solana Micro-Cap Intelligence Briefing
**Published:** ${dateLabel} at ${utcClock} | **Data Sources:** CoinGecko / GeckoTerminal Solana API + Solana Mainnet RPC

## Executive Tape
- **SOL Macro:** ${solPriceStr} (${solChgStr} 24h) | 24h Spot Vol: ${fmtUsd(macro.solVol24hUsd)}
- **Solana Network Telemetry:** ${slotStr || 'Live'} | **${tpsStr}** | Epoch ${rpc.epoch ?? 'N/A'} (${rpc.epochProgressPct ?? 'N/A'}% complete)
- **Active Long-Tail Universe:** **${summary.poolCount} live pools** aggregating **${fmtUsd(summary.totalVolume24hUsd)}** in 24h volume across **${fmtUsd(summary.totalLiquidityUsd)}** TVL
- **Regime Split (Trending vs. New Pools):** Trending pools hold a median liquidity of **${fmtUsd(trending.medianLiquidityUsd)}** (${trending.organicPct}% organic flow), while newly deployed pools average **${fmtUsd(newPools.medianLiquidityUsd)}** median depth with **${newPools.washRiskPct}%** wash/bot risk flags.

## Solana DEX Market-Share Breakdown
| DEX Venue | Tracked Pools | 24h Volume (Share) | Liquidity TVL (Share) | Median Turnover | Avg 1h Buy % |
|---|---:|---:|---:|---:|---:|
${dexTableRows}

## Top 5 Surging Solana Long-Tail Pools
${surgingMd}

## Top 3 Liquidity-Risk Traps
${trapsMd}

## Long-Tail Pool Survival Curve (Age vs. Retained Liquidity)
| Pool Age Cohort | Pools | Median Liquidity | Median 24h Volume | Survival Rate (>= $50K Liq) |
|---|---:|---:|---:|---:|
${survivalMdRows}

---
*Generated live from CoinGecko / GeckoTerminal Solana API & Solana Mainnet RPC by **LongTail Pulse**.*
`;

  // --- 3. Structured Syndication JSON Feed (JSON Feed v1.1 inspired) ---
  const feed = {
    version: 'https://jsonfeed.org/version/1.1',
    title: 'LongTail Pulse — Solana Long-Tail Alpha Feed',
    description: 'Live Solana multi-DEX capital rotation, organic surge detection, and liquidity-risk trap alerts powered by CoinGecko / GeckoTerminal API and Solana Mainnet RPC.',
    generated_at: isoTime,
    market_context: {
      sol_price_usd: macro.solPriceUsd ?? null,
      sol_change_24h_pct: macro.solChange24hPct ?? null,
      solana_slot: rpc.slot ?? null,
      solana_non_vote_tps: rpc.nonVoteTps ?? null,
      tracked_pools: summary.poolCount,
      aggregate_volume_24h_usd: summary.totalVolume24hUsd,
      aggregate_liquidity_usd: summary.totalLiquidityUsd,
      leading_dex: dexTop ? { name: dexTop.dexFamily, volume_share_pct: dexTop.volumeSharePct } : null,
      runner_up_dex: dexSecond ? { name: dexSecond.dexFamily, volume_share_pct: dexSecond.volumeSharePct } : null
    },
    items: [
      ...topSurging.map((p, i) => ({
        id: `surge:${p.address}:${dateLabel}`,
        category: 'SURGING_LONG_TAIL',
        rank: i + 1,
        title: `${p.name} (${p.dexName}) — ${p.metrics.flowSignal}`,
        url: p.links.geckoTerminal,
        pool_address: p.address,
        base_mint: p.baseMint,
        metrics: {
          price_usd: p.priceUsd,
          volume_24h_usd: p.volumeUsd.h24,
          liquidity_usd: p.reserveUsd,
          liq_to_fdv_pct: p.metrics.liqToFdvPct,
          vol_to_liq_turnover: p.metrics.volToLiqRatio,
          buy_pressure_5m_pct: p.transactions.m5.buyRatioPct,
          buy_pressure_1h_pct: p.transactions.h1.buyRatioPct,
          buy_pressure_24h_pct: p.transactions.h24.buyRatioPct,
          health_score: p.metrics.healthScore
        }
      })),
      ...topTraps.map((p, i) => ({
        id: `trap:${p.address}:${dateLabel}`,
        category: 'LIQUIDITY_RISK_TRAP',
        rank: i + 1,
        title: `Risk Alert: ${p.name} (${p.dexName}) — Trap Severity ${p.metrics.trapSeverity}/100`,
        url: p.links.geckoTerminal,
        pool_address: p.address,
        base_mint: p.baseMint,
        risk_flags: p.riskFlags,
        metrics: {
          volume_24h_usd: p.volumeUsd.h24,
          liquidity_usd: p.reserveUsd,
          liq_to_fdv_pct: p.metrics.liqToFdvPct,
          vol_to_liq_turnover: p.metrics.volToLiqRatio,
          trap_severity: p.metrics.trapSeverity
        }
      }))
    ]
  };

  return {
    generatedAt: isoTime,
    headline: `Solana Long-Tail Pulse Briefing (${dateLabel} ${utcClock})`,
    thread,
    threadText: normalizedTweets.join('\n\n---\n\n'),
    markdown,
    feed
  };
}
