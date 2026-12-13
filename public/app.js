/* LongTail Pulse — Live Bloomberg-Meets-Dune Telemetry Frontend */

const state = {
  overview: null,
  pools: [],
  briefing: null,
  cohort: 'all',
  dex: 'all',
  minLiq: 0,
  search: '',
  sort: 'vol24h',
  dir: 'desc',
  dexMetric: 'volume24hUsd',
  mediaTab: 'thread',
  expandedAddress: null,
  detailCache: new Map(),
  charts: {
    scatter: null,
    dex: null,
    survival: null
  }
};

const DEX_COLORS = {
  PumpSwap: '#8b5cf6',
  Raydium: '#06b6d4',
  Meteora: '#10b981',
  Orca: '#f59e0b',
  Other: '#64748b'
};

// Formatters
function fmtUsd(n, compact = true) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const val = Number(n);
  if (!compact) return `$${val.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  if (Math.abs(val) >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (Math.abs(val) >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (Math.abs(val) >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

function fmtPrice(p) {
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return '—';
  const v = Number(p);
  if (v === 0) return '$0';
  if (v >= 100) return `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  if (v >= 1) return `$${v.toFixed(3)}`;
  if (v >= 0.001) return `$${v.toFixed(5)}`;
  if (v >= 0.000001) return `$${v.toFixed(7)}`;
  return `$${v.toExponential(2)}`;
}

function fmtPct(n, signed = true) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(1)}%`;
}

function fmtAge(hours) {
  if (hours === null || hours === undefined || !Number.isFinite(Number(hours))) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${Math.round(hours / 24)}d`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2400);
}

function showBanner(msg) {
  const el = document.getElementById('statusBanner');
  if (!msg) {
    el.classList.add('hidden');
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
}

async function fetchJson(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.details || body.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// --- Data Loaders ---
async function loadAllData() {
  try {
    showBanner('');
    const [overview, poolsRes, briefing] = await Promise.all([
      fetchJson('/api/overview'),
      fetchPoolsQuery(),
      fetchJson('/api/briefing')
    ]);

    state.overview = overview;
    state.pools = poolsRes.pools || [];
    state.briefing = briefing;

    renderTopbar(overview);
    renderKpis(overview);
    renderComparator(overview);
    renderScatterChart(overview.scatterPoints || []);
    renderDexChart(overview.dexBreakdown || []);
    renderSurvivalChart(overview.survivalCurve || []);
    renderHighlights(overview.highlights || {});
    renderPoolTable(poolsRes);
    renderMediaStudio(briefing);

    // If background per-DEX enrichment is still completing, refresh seamlessly in 14s
    if (!overview.dexEnriched && !loadAllData._enrichmentScheduled) {
      loadAllData._enrichmentScheduled = true;
      setTimeout(() => {
        loadAllData().catch(() => {});
      }, 14_000);
    }
  } catch (err) {
    showBanner(`Upstream sync notice: ${err.message}. Retrying automatically…`);
    console.error(err);
  }
}

async function fetchPoolsQuery() {
  const params = new URLSearchParams({
    cohort: state.cohort,
    dex: state.dex,
    minLiq: String(state.minLiq),
    sort: state.sort,
    dir: state.dir,
    q: state.search,
    limit: '100'
  });
  return fetchJson(`/api/pools?${params.toString()}`);
}

async function reloadTableOnly() {
  try {
    const poolsRes = await fetchPoolsQuery();
    state.pools = poolsRes.pools || [];
    renderPoolTable(poolsRes);
  } catch (err) {
    console.error(err);
  }
}

// --- Render Topbar ---
function renderTopbar(ov) {
  const macro = ov.macro || {};
  const rpc = ov.solanaRpc || {};

  document.getElementById('tickSolPrice').textContent = macro.solPriceUsd
    ? `$${Number(macro.solPriceUsd).toFixed(2)}`
    : '—';

  const chgEl = document.getElementById('tickSolChange');
  if (macro.solChange24hPct !== null && macro.solChange24hPct !== undefined) {
    chgEl.textContent = fmtPct(macro.solChange24hPct);
    chgEl.className = `ticker-delta mono ${macro.solChange24hPct >= 0 ? 'green' : 'red'}`;
  }

  document.getElementById('tickSlot').textContent = rpc.slot ? `#${Number(rpc.slot).toLocaleString()}` : '—';
  document.getElementById('tickTps').textContent = rpc.nonVoteTps ? `${Number(rpc.nonVoteTps).toLocaleString()} TPS` : '—';
  document.getElementById('tickEpoch').textContent = rpc.epoch
    ? `E${rpc.epoch} (${rpc.epochProgressPct ?? '—'}%)`
    : '—';
  document.getElementById('tickPoolCount').textContent = `${ov.summary?.poolCount ?? 0} live`;

  const t = new Date(ov.syncedAt || Date.now()).toISOString().slice(11, 19);
  document.getElementById('syncBadge').textContent = ov.dexEnriched
    ? `Multi-DEX Live · ${t}Z`
    : `Core Live · ${t}Z`;
}

// --- Render KPIs ---
function renderKpis(ov) {
  const s = ov.summary || {};
  const flow = s.aggregateOrderFlow || {};
  const topDex = ov.dexBreakdown?.[0];

  document.getElementById('kpiVol24h').textContent = fmtUsd(s.totalVolume24hUsd);
  document.getElementById('kpiVolSub').textContent = `Median pool vol: ${fmtUsd(s.medianVolume24hUsd)} · ${s.poolCount} pools`;

  document.getElementById('kpiLiquidity').textContent = fmtUsd(s.totalLiquidityUsd);
  document.getElementById('kpiLiqFdvSub').textContent = `Median Liq/FDV: ${s.medianLiqToFdvPct ?? '—'}% · Med Liq: ${fmtUsd(s.medianLiquidityUsd)}`;

  const h1Pct = flow.h1?.buyRatioPct ?? 50;
  const buyEl = document.getElementById('kpiBuyFlow');
  buyEl.textContent = `${h1Pct}% Buys (1h)`;
  buyEl.className = `kpi-value mono ${h1Pct >= 52 ? 'green' : h1Pct <= 46 ? 'red' : ''}`;

  for (const [key, barId, valId] of [
    ['m5', 'barFlow5m', 'valFlow5m'],
    ['h1', 'barFlow1h', 'valFlow1h'],
    ['h24', 'barFlow24h', 'valFlow24h']
  ]) {
    const pct = flow[key]?.buyRatioPct ?? 50;
    document.getElementById(barId).style.width = `${Math.max(4, Math.min(96, pct))}%`;
    document.getElementById(valId).textContent = `${pct}%`;
  }

  document.getElementById('kpiOrganicPct').textContent = `${s.organicPct ?? 0}% Organic`;
  document.getElementById('kpiTrapCountSub').textContent = `Wash Risk: ${s.washRiskPct ?? 0}% · Traps Flagged: ${s.riskTrapCount ?? 0}`;

  if (topDex) {
    document.getElementById('kpiTopDex').textContent = topDex.dexFamily;
    document.getElementById('kpiTopDexSub').textContent = `${topDex.volumeSharePct}% vol share (${fmtUsd(topDex.volume24hUsd)})`;
  }
}

// --- Render Trending vs New Pools Comparator ---
function renderComparator(ov) {
  const tr = ov.comparison?.trending || {};
  const nw = ov.comparison?.newPools || {};

  const items = [
    { title: 'Median Liquidity', a: fmtUsd(tr.medianLiquidityUsd), b: fmtUsd(nw.medianLiquidityUsd) },
    { title: 'Median Liq / FDV', a: tr.medianLiqToFdvPct != null ? `${tr.medianLiqToFdvPct}%` : '—', b: nw.medianLiqToFdvPct != null ? `${nw.medianLiqToFdvPct}%` : '—' },
    { title: 'Median 24h Turnover', a: tr.medianTurnover != null ? `${tr.medianTurnover}x` : '—', b: nw.medianTurnover != null ? `${nw.medianTurnover}x` : '—' },
    { title: 'Avg 1h Buy Pressure', a: tr.avgBuyPressure1hPct != null ? `${tr.avgBuyPressure1hPct}%` : '—', b: nw.avgBuyPressure1hPct != null ? `${nw.avgBuyPressure1hPct}%` : '—' },
    { title: 'Organic Flow Rate', a: `${tr.organicPct ?? 0}%`, b: `${nw.organicPct ?? 0}%` },
    { title: 'Avg Health Score', a: `${tr.avgHealthScore ?? '—'}/100`, b: `${nw.avgHealthScore ?? '—'}/100` }
  ];

  document.getElementById('comparatorGrid').innerHTML = items.map((it) => `
    <div class="comp-metric">
      <div class="comp-metric-title">${it.title}</div>
      <div class="comp-row">
        <span class="comp-tag-trend">TRENDING (${tr.poolCount ?? 0})</span>
        <span class="comp-val mono">${it.a}</span>
      </div>
      <div class="comp-row">
        <span class="comp-tag-new">NEW POOLS (${nw.poolCount ?? 0})</span>
        <span class="comp-val mono">${it.b}</span>
      </div>
    </div>
  `).join('');
}

// --- Chart 1: Capital Rotation & Wash-Trade Scatter Radar ---
function renderScatterChart(points) {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('scatterChart');
  if (state.charts.scatter) state.charts.scatter.destroy();

  const buckets = {
    organic: { label: 'Organic Surge', color: 'rgba(16, 185, 129, 0.78)', border: '#10b981', data: [] },
    speculation: { label: 'High-Velocity Speculation', color: 'rgba(245, 158, 11, 0.75)', border: '#f59e0b', data: [] },
    wash: { label: 'Wash / Bot Risk', color: 'rgba(244, 63, 94, 0.82)', border: '#f43f5e', data: [] },
    quiet: { label: 'Low Activity', color: 'rgba(100, 116, 139, 0.65)', border: '#94a3b8', data: [] }
  };

  for (const pt of points) {
    const bucket = buckets[pt.flowSignalCode] || buckets.speculation;
    const radius = Math.max(5, Math.min(18, Math.log10(Math.max(1000, pt.volume24hUsd || 1000)) * 2.5 - 3));
    bucket.data.push({
      x: Math.max(500, pt.x),
      y: Math.max(0.05, Math.min(2000, pt.y)),
      r: radius,
      meta: pt
    });
  }

  state.charts.scatter = new Chart(ctx, {
    type: 'bubble',
    data: {
      datasets: Object.values(buckets).map((b) => ({
        label: b.label,
        data: b.data,
        backgroundColor: b.color,
        borderColor: b.border,
        borderWidth: 1.4,
        hoverBorderWidth: 2.5
      }))
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onClick: (_evt, elements) => {
        if (!elements.length) return;
        const el = elements[0];
        const pt = state.charts.scatter.data.datasets[el.datasetIndex].data[el.index]?.meta;
        if (pt?.address) focusAndInspectPool(pt.address);
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0b111c',
          borderColor: '#334155',
          borderWidth: 1,
          titleColor: '#fff',
          bodyColor: '#cbd5e1',
          padding: 11,
          callbacks: {
            title: (items) => {
              const m = items[0]?.raw?.meta;
              return m ? `${m.name} (${m.dexName})` : '';
            },
            label: (item) => {
              const m = item.raw.meta;
              return [
                `Signal: ${m.flowSignal} · Health ${m.healthScore}/100`,
                `Liquidity: ${fmtUsd(m.x)} | 24h Vol: ${fmtUsd(m.volume24hUsd)}`,
                `Turnover (Vol/Liq): ${m.y}x | Liq/FDV: ${m.liqToFdvPct != null ? `${m.liqToFdvPct}%` : 'N/A'}`,
                `1h Buy Pressure: ${m.buyPressure1hPct != null ? `${m.buyPressure1hPct}%` : 'N/A'} (click to inspect)`
              ];
            }
          }
        }
      },
      scales: {
        x: {
          type: 'logarithmic',
          title: { display: true, text: 'Pool Liquidity Depth (USD, log scale)', color: '#94a3b8', font: { size: 11 } },
          grid: { color: 'rgba(30, 41, 59, 0.65)' },
          ticks: {
            color: '#94a3b8',
            callback: (v) => ([1000, 10000, 100000, 1000000, 10000000].includes(Number(v)) ? fmtUsd(v) : '')
          }
        },
        y: {
          type: 'logarithmic',
          title: { display: true, text: '24h Vol / Liquidity Turnover (x, log scale)', color: '#94a3b8', font: { size: 11 } },
          grid: { color: 'rgba(30, 41, 59, 0.65)' },
          ticks: {
            color: '#94a3b8',
            callback: (v) => ([0.1, 1, 10, 100, 1000].includes(Number(v)) ? `${v}x` : '')
          }
        }
      }
    }
  });
}

// --- Chart 2: DEX Market Share ---
function renderDexChart(dexList) {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('dexChart');
  if (state.charts.dex) state.charts.dex.destroy();

  const metric = state.dexMetric;
  const labels = dexList.map((d) => d.dexFamily);
  const values = dexList.map((d) => d[metric] || 0);
  const colors = dexList.map((d) => DEX_COLORS[d.dexFamily] || '#64748b');

  state.charts.dex = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: colors,
        borderColor: '#0d121d',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '64%',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0b111c',
          borderColor: '#334155',
          borderWidth: 1,
          callbacks: {
            label: (item) => {
              const d = dexList[item.dataIndex];
              if (metric === 'volume24hUsd') return ` ${d.dexFamily}: ${fmtUsd(d.volume24hUsd)} (${d.volumeSharePct}%)`;
              if (metric === 'liquidityUsd') return ` ${d.dexFamily}: ${fmtUsd(d.liquidityUsd)} (${d.liquiditySharePct}%)`;
              return ` ${d.dexFamily}: ${d.poolCount} pools`;
            }
          }
        }
      }
    }
  });

  document.getElementById('dexMiniTable').innerHTML = dexList.map((d) => {
    const primary = metric === 'volume24hUsd'
      ? `${fmtUsd(d.volume24hUsd)} (${d.volumeSharePct}%)`
      : metric === 'liquidityUsd'
        ? `${fmtUsd(d.liquidityUsd)} (${d.liquiditySharePct}%)`
        : `${d.poolCount} pools`;
    return `
      <div class="dex-row-card">
        <span class="dex-swatch" style="background:${DEX_COLORS[d.dexFamily] || '#64748b'}"></span>
        <div>
          <div class="dex-name">${escapeHtml(d.dexFamily)}</div>
          <div class="dex-sub">${d.poolCount} pools · Med turnover ${d.medianTurnover ?? '—'}x</div>
        </div>
        <div class="mono" style="color:#fff;font-weight:700">${primary}</div>
        <div class="mono" style="color:${(d.avgBuyPressure1hPct ?? 50) >= 50 ? 'var(--green)' : 'var(--red)'};font-size:11px">
          ${d.avgBuyPressure1hPct ?? '—'}% buy
        </div>
      </div>
    `;
  }).join('');
}

// --- Chart 3: Long-Tail Pool Survival Curve ---
function renderSurvivalChart(curve) {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('survivalChart');
  if (state.charts.survival) state.charts.survival.destroy();

  state.charts.survival = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: curve.map((b) => `${b.label} (n=${b.poolCount})`),
      datasets: [
        {
          type: 'bar',
          label: 'Median Retained Liquidity ($)',
          data: curve.map((b) => b.medianLiquidityUsd),
          backgroundColor: 'rgba(6, 182, 212, 0.55)',
          borderColor: '#06b6d4',
          borderWidth: 1.5,
          borderRadius: 5,
          yAxisID: 'y'
        },
        {
          type: 'line',
          label: 'Survival Rate (% ≥ $50K Liq)',
          data: curve.map((b) => b.survivalRatePct),
          borderColor: '#10b981',
          backgroundColor: '#10b981',
          tension: 0.3,
          pointRadius: 4,
          borderWidth: 2.2,
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: { color: '#cbd5e1', font: { size: 11 } }
        },
        tooltip: {
          backgroundColor: '#0b111c',
          borderColor: '#334155',
          borderWidth: 1,
          callbacks: {
            label: (item) => {
              if (item.datasetIndex === 0) return ` Median Liquidity: ${fmtUsd(item.raw)}`;
              return ` Survival Rate (≥$50K): ${item.raw}%`;
            }
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#94a3b8', font: { size: 10.5 } }
        },
        y: {
          position: 'left',
          grid: { color: 'rgba(30, 41, 59, 0.65)' },
          ticks: { color: '#06b6d4', callback: (v) => fmtUsd(v) }
        },
        y1: {
          position: 'right',
          min: 0,
          max: 100,
          grid: { drawOnChartArea: false },
          ticks: { color: '#10b981', callback: (v) => `${v}%` }
        }
      }
    }
  });
}

// --- Highlights (Top 5 Surging + Top 3 Traps) ---
function renderHighlights(hl) {
  const surging = hl.topSurging || [];
  const traps = hl.topTraps || [];

  document.getElementById('topSurgingList').innerHTML = surging.map((p, idx) => `
    <div class="hl-card" data-inspect="${escapeHtml(p.address)}">
      <div class="hl-left">
        <div class="hl-rank mono">#${idx + 1}</div>
        <div>
          <div class="hl-title">${escapeHtml(p.name)} <span class="pill pill-dex">${escapeHtml(p.dexName)}</span></div>
          <div class="hl-meta mono">
            Liq ${fmtUsd(p.reserveUsd)} · Liq/FDV ${p.metrics.liqToFdvPct != null ? `${p.metrics.liqToFdvPct}%` : '—'} · 1h Buy ${p.transactions.h1.buyRatioPct ?? '—'}%
          </div>
        </div>
      </div>
      <div class="hl-right mono">
        <div style="font-weight:700;color:#fff">${fmtUsd(p.volumeUsd.h24)} vol</div>
        <div style="font-size:11px;color:var(--green)">Health ${p.metrics.healthScore}/100 · ${p.metrics.volToLiqRatio ?? '—'}x</div>
      </div>
    </div>
  `).join('');

  document.getElementById('topTrapsList').innerHTML = traps.map((p, idx) => `
    <div class="hl-card trap" data-inspect="${escapeHtml(p.address)}">
      <div class="hl-left">
        <div class="hl-rank mono">!${idx + 1}</div>
        <div>
          <div class="hl-title">${escapeHtml(p.name)} <span class="pill pill-dex">${escapeHtml(p.dexName)}</span></div>
          <div class="hl-meta" style="color:#fda4af">
            ${escapeHtml(p.riskFlags.slice(0, 2).join(' · ') || 'High structural liquidity fragility')}
          </div>
        </div>
      </div>
      <div class="hl-right mono">
        <div style="font-weight:700;color:var(--red)">Trap ${p.metrics.trapSeverity}/100</div>
        <div style="font-size:11px;color:var(--text-muted)">Liq ${fmtUsd(p.reserveUsd)} · Vol ${fmtUsd(p.volumeUsd.h24)}</div>
      </div>
    </div>
  `).join('');

  document.querySelectorAll('[data-inspect]').forEach((card) => {
    card.addEventListener('click', () => focusAndInspectPool(card.dataset.inspect));
  });
}

// --- Leaderboard Table ---
function signalPillHtml(code, label) {
  const cls = code === 'organic' ? 'pill-organic'
    : code === 'wash' ? 'pill-wash'
    : code === 'quiet' ? 'pill-quiet'
    : 'pill-spec';
  return `<span class="pill ${cls}">${escapeHtml(label)}</span>`;
}

function renderPoolTable(res) {
  const pools = res.pools || [];
  document.getElementById('matchCount').textContent = `${res.totalMatched} of ${res.totalUniverse} live pools`;

  const tbody = document.getElementById('poolTableBody');
  if (pools.length === 0) {
    tbody.innerHTML = '<tr><td colspan="10" class="loading-cell">No pools match current filters.</td></tr>';
    return;
  }

  tbody.innerHTML = pools.map((p) => {
    const chg24 = p.priceChangePct.h24;
    const chgCls = chg24 == null ? '' : chg24 >= 0 ? 'green' : 'red';
    const healthCls = p.metrics.healthScore >= 70 ? 'health-hi' : p.metrics.healthScore >= 45 ? 'health-mid' : 'health-lo';
    const isExpanded = state.expandedAddress === p.address;

    const iconHtml = p.baseImage
      ? `<img class="token-icon" src="${escapeHtml(p.baseImage)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
      : `<div class="token-fallback">${escapeHtml(String(p.baseSymbol).slice(0, 3))}</div>`;

    const cohortChips = p.cohorts.includes('trending') ? '<span class="cohort-chip chip-trending">Trend</span>' : '';
    const newChip = p.cohorts.includes('new') ? '<span class="cohort-chip chip-new">New</span>' : '';

    const bp5 = p.transactions.m5.buyRatioPct ?? 50;
    const bp1 = p.transactions.h1.buyRatioPct ?? 50;
    const bp24 = p.transactions.h24.buyRatioPct ?? 50;

    return `
      <tr class="pool-row ${isExpanded ? 'expanded' : ''}" data-addr="${escapeHtml(p.address)}">
        <td>
          <div class="pool-cell">
            ${iconHtml}
            <div>
              <div class="pair-name">${escapeHtml(p.name)}</div>
              <div class="pair-sub">
                <span class="pill pill-dex">${escapeHtml(p.dexName)}</span>
                ${cohortChips}${newChip}
                <span class="mono">${fmtAge(p.ageHours)}</span>
              </div>
            </div>
          </div>
        </td>
        <td class="num mono">
          <div>${fmtPrice(p.priceUsd)}</div>
          <div class="${chgCls}" style="font-size:11px">${fmtPct(chg24)}</div>
        </td>
        <td class="num mono">
          <div style="font-weight:600">${fmtUsd(p.reserveUsd)}</div>
          <div style="font-size:10.5px;color:var(--text-dim)">FDV ${fmtUsd(p.fdvUsd)}</div>
        </td>
        <td class="num mono">
          <div style="font-weight:600">${p.metrics.liqToFdvPct != null ? `${p.metrics.liqToFdvPct}%` : '—'}</div>
          <div style="font-size:10.5px;color:var(--text-dim)">${escapeHtml(p.metrics.liqHealthTier)}</div>
        </td>
        <td class="num mono">
          <div style="font-weight:700;color:#fff">${fmtUsd(p.volumeUsd.h24)}</div>
          <div style="font-size:10.5px;color:var(--text-dim)">1h ${fmtUsd(p.volumeUsd.h1)}</div>
        </td>
        <td class="num mono">
          <div style="font-weight:600;color:${(p.metrics.volToLiqRatio ?? 0) > 100 ? 'var(--red)' : '#fff'}">
            ${p.metrics.volToLiqRatio != null ? `${p.metrics.volToLiqRatio}x` : '—'}
          </div>
          <div style="font-size:10.5px;color:var(--text-dim)">${p.transactions.h24.uniqueTraders.toLocaleString()} trd</div>
        </td>
        <td>
          <div class="bp-cell">
            <div class="bp-row"><span>5m</span><div class="bp-track"><div class="bp-fill" style="width:${bp5}%"></div></div><span class="mono">${p.transactions.m5.buyRatioPct ?? '—'}%</span></div>
            <div class="bp-row"><span>1h</span><div class="bp-track"><div class="bp-fill" style="width:${bp1}%"></div></div><span class="mono">${p.transactions.h1.buyRatioPct ?? '—'}%</span></div>
            <div class="bp-row"><span>24h</span><div class="bp-track"><div class="bp-fill" style="width:${bp24}%"></div></div><span class="mono">${p.transactions.h24.buyRatioPct ?? '—'}%</span></div>
          </div>
        </td>
        <td class="num mono">
          <div class="${(p.metrics.rotationPace ?? 1) >= 2 ? 'cyan' : ''}" style="font-weight:700">
            ${p.metrics.rotationPace != null ? `${p.metrics.rotationPace}x` : '—'}
          </div>
          <div style="font-size:10.5px;color:var(--text-dim)">${escapeHtml(p.metrics.momentumState)}</div>
        </td>
        <td>${signalPillHtml(p.metrics.flowSignalCode, p.metrics.flowSignal)}</td>
        <td class="num"><span class="health-badge mono ${healthCls}">${p.metrics.healthScore}</span></td>
      </tr>
      ${isExpanded ? `<tr class="detail-row" id="detail-${escapeHtml(p.address)}"><td colspan="10">Loading live OHLCV &amp; Solana RPC mint audit…</td></tr>` : ''}
    `;
  }).join('');

  tbody.querySelectorAll('tr.pool-row').forEach((row) => {
    row.addEventListener('click', () => toggleExpandPool(row.dataset.addr));
  });

  if (state.expandedAddress) {
    loadPoolDetailIntoRow(state.expandedAddress);
  }
}

async function focusAndInspectPool(address) {
  // Ensure pool is visible (reset filters if hidden)
  const visible = state.pools.some((p) => p.address === address);
  if (!visible) {
    state.cohort = 'all';
    state.dex = 'all';
    state.minLiq = 0;
    state.search = '';
    document.getElementById('searchInput').value = '';
    document.getElementById('minLiqSelect').value = '0';
    syncButtonGroup('#cohortTabs', 'cohort', 'all');
    syncButtonGroup('#dexPills', 'dex', 'all');
    await reloadTableOnly();
  }
  state.expandedAddress = address;
  await reloadTableOnly();
  const rowEl = document.querySelector(`tr.pool-row[data-addr="${CSS.escape(address)}"]`);
  if (rowEl) rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function toggleExpandPool(address) {
  state.expandedAddress = state.expandedAddress === address ? null : address;
  renderPoolTable({
    pools: state.pools,
    totalMatched: state.pools.length,
    totalUniverse: state.overview?.summary?.poolCount || state.pools.length
  });
}

async function loadPoolDetailIntoRow(address) {
  const target = document.getElementById(`detail-${address}`)?.firstElementChild;
  if (!target) return;

  try {
    let detail = state.detailCache.get(address);
    if (!detail) {
      detail = await fetchJson(`/api/pools/${encodeURIComponent(address)}/detail`);
      state.detailCache.set(address, detail);
    }
    target.innerHTML = buildInspectorHtml(detail);
  } catch (err) {
    target.innerHTML = `<div class="red mono">Failed to load live detail: ${escapeHtml(err.message)}</div>`;
  }
}

function buildOhlcvSvg(candles) {
  if (!candles || candles.length < 2) {
    return '<div style="display:grid;place-items:center;height:100%;color:var(--text-dim);font-size:12px">Insufficient OHLCV history for this pool</div>';
  }
  const W = 480;
  const H = 148;
  const padX = 10;
  const padTop = 14;
  const priceH = 92;
  const volTop = 112;
  const volH = 28;

  const prices = candles.flatMap((c) => [c.high || c.close, c.low || c.close]);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const spanP = Math.max(maxP - minP, minP * 0.001, 1e-12);
  const maxVol = Math.max(...candles.map((c) => c.volumeUsd || 0), 1);

  const stepX = (W - padX * 2) / Math.max(1, candles.length - 1);
  const yPrice = (v) => padTop + priceH - ((v - minP) / spanP) * priceH;

  const isUp = candles[candles.length - 1].close >= candles[0].open;
  const stroke = isUp ? '#10b981' : '#f43f5e';
  const fillGrad = isUp ? 'rgba(16,185,129,0.22)' : 'rgba(244,63,94,0.22)';

  const linePts = candles.map((c, i) => `${(padX + i * stepX).toFixed(1)},${yPrice(c.close).toFixed(1)}`).join(' ');
  const areaPts = `${padX},${padTop + priceH} ${linePts} ${(padX + (candles.length - 1) * stepX).toFixed(1)},${padTop + priceH}`;

  const barW = Math.max(3, Math.min(12, stepX * 0.55));
  const bars = candles.map((c, i) => {
    const cx = padX + i * stepX;
    const h = Math.max(2, ((c.volumeUsd || 0) / maxVol) * volH);
    const upBar = c.close >= c.open;
    return `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(volTop + volH - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${upBar ? 'rgba(16,185,129,0.55)' : 'rgba(244,63,94,0.55)'}" />`;
  }).join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="none">
      <line x1="0" y1="${padTop + priceH}" x2="${W}" y2="${padTop + priceH}" stroke="#1e293b" stroke-dasharray="3 3" />
      <polygon points="${areaPts}" fill="${fillGrad}" />
      <polyline points="${linePts}" fill="none" stroke="${stroke}" stroke-width="2" />
      ${bars}
      <text x="8" y="11" fill="#94a3b8" font-size="9.5" font-family="JetBrains Mono, monospace">High ${fmtPrice(maxP)}</text>
      <text x="8" y="${padTop + priceH - 3}" fill="#64748b" font-size="9.5" font-family="JetBrains Mono, monospace">Low ${fmtPrice(minP)}</text>
    </svg>
  `;
}

function buildInspectorHtml(detail) {
  const { pool, ohlcv, onChainAudit, fdvCrossCheck } = detail;
  const srcLabel = ohlcv?.source === 'geckoterminal_ohlcv'
    ? `GeckoTerminal ${ohlcv.timeframe} OHLCV (${ohlcv.candles.length} bars)`
    : `GeckoTerminal Multi-Window Curve (${ohlcv?.candles?.length || 0} pts)`;

  const audit = onChainAudit || {};
  const mintBadge = audit.verified
    ? (audit.mintAuthorityRevoked ? '<span class="pill pill-organic">REVOKED</span>' : '<span class="pill pill-wash">ACTIVE</span>')
    : '<span class="pill pill-quiet">UNAVAILABLE</span>';
  const freezeBadge = audit.verified
    ? (audit.freezeAuthorityRevoked ? '<span class="pill pill-organic">REVOKED</span>' : '<span class="pill pill-wash">ACTIVE</span>')
    : '<span class="pill pill-quiet">UNAVAILABLE</span>';

  const flagsHtml = pool.riskFlags.length > 0
    ? pool.riskFlags.map((f) => `<span class="pill pill-wash">${escapeHtml(f)}</span>`).join('')
    : '<span class="pill pill-organic">No Critical Structural Traps Detected</span>';

  return `
    <div class="inspector-grid">
      <div class="insp-card">
        <div class="insp-title">
          <span>Live Price &amp; Volume Trajectory</span>
          <span class="mono" style="color:var(--text-muted);font-size:10px">${escapeHtml(srcLabel)}</span>
        </div>
        <div class="svg-chart-box">${buildOhlcvSvg(ohlcv?.candles || [])}</div>
        <div style="display:flex;justify-content:space-between;margin-top:8px;font-size:11px" class="mono">
          <span>5m: <strong class="${(pool.priceChangePct.m5 ?? 0) >= 0 ? 'green' : 'red'}">${fmtPct(pool.priceChangePct.m5)}</strong></span>
          <span>1h: <strong class="${(pool.priceChangePct.h1 ?? 0) >= 0 ? 'green' : 'red'}">${fmtPct(pool.priceChangePct.h1)}</strong></span>
          <span>6h: <strong class="${(pool.priceChangePct.h6 ?? 0) >= 0 ? 'green' : 'red'}">${fmtPct(pool.priceChangePct.h6)}</strong></span>
          <span>24h: <strong class="${(pool.priceChangePct.h24 ?? 0) >= 0 ? 'green' : 'red'}">${fmtPct(pool.priceChangePct.h24)}</strong></span>
        </div>
      </div>

      <div class="insp-card">
        <div class="insp-title">
          <span>Solana Mainnet RPC Mint Audit</span>
          <span class="mono" style="color:var(--green);font-size:10px">${audit.rpcSlot ? `Slot #${audit.rpcSlot.toLocaleString()}` : 'ON-CHAIN'}</span>
        </div>
        <div class="audit-kv"><span class="audit-k">Token Standard</span><span class="mono">${escapeHtml(audit.program || '—')}</span></div>
        <div class="audit-kv"><span class="audit-k">Mint Authority</span>${mintBadge}</div>
        <div class="audit-kv"><span class="audit-k">Freeze Authority</span>${freezeBadge}</div>
        <div class="audit-kv"><span class="audit-k">On-Chain Supply</span><span class="mono">${audit.uiSupply ? Number(audit.uiSupply).toLocaleString(undefined, { maximumFractionDigits: 0 }) : '—'}</span></div>
        <div class="audit-kv">
          <span class="audit-k">RPC FDV Cross-Check</span>
          <span class="mono">${fdvCrossCheck ? `${fmtUsd(fdvCrossCheck.rpcComputedFdvUsd)} (${fdvCrossCheck.variancePct != null ? `${fdvCrossCheck.variancePct > 0 ? '+' : ''}${fdvCrossCheck.variancePct}%` : 'verified'})` : '—'}</span>
        </div>
        <div style="margin-top:9px;display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn btn-ghost" style="font-size:11px;padding:4px 8px" href="${escapeHtml(pool.links.geckoTerminal)}" target="_blank" rel="noopener">GeckoTerminal ↗</a>
          <a class="btn btn-ghost" style="font-size:11px;padding:4px 8px" href="${escapeHtml(pool.links.solscanPool)}" target="_blank" rel="noopener">Solscan Pool ↗</a>
          ${pool.links.solscanToken ? `<a class="btn btn-ghost" style="font-size:11px;padding:4px 8px" href="${escapeHtml(pool.links.solscanToken)}" target="_blank" rel="noopener">Solscan Token ↗</a>` : ''}
        </div>
      </div>

      <div class="insp-card">
        <div class="insp-title">
          <span>Microstructure &amp; Risk Flags</span>
          <span class="mono" style="color:var(--text-muted);font-size:10px">Trap ${pool.metrics.trapSeverity}/100</span>
        </div>
        <div class="audit-kv"><span class="audit-k">24h Buys / Sells</span><span class="mono"><span class="green">${pool.transactions.h24.buys.toLocaleString()}</span> / <span class="red">${pool.transactions.h24.sells.toLocaleString()}</span></span></div>
        <div class="audit-kv"><span class="audit-k">Unique Traders (24h)</span><span class="mono">${pool.transactions.h24.uniqueTraders.toLocaleString()}</span></div>
        <div class="audit-kv"><span class="audit-k">Trades / Trader</span><span class="mono">${pool.metrics.tradesPerTrader24h ?? '—'}x</span></div>
        <div class="audit-kv"><span class="audit-k">Avg Trade Size</span><span class="mono">${fmtUsd(pool.metrics.avgTradeSizeUsd)}</span></div>
        <div class="flag-list">${flagsHtml}</div>
      </div>
    </div>
  `;
}

// --- Automated Media Studio ---
function renderMediaStudio(briefing) {
  if (!briefing) return;

  const tweetGrid = document.getElementById('tweetGrid');
  tweetGrid.innerHTML = (briefing.thread || []).map((t) => `
    <div class="tweet-card">
      <div>
        <div class="tweet-head mono">
          <span>POST ${t.index} / ${t.total}</span>
          <span class="${t.withinLimit ? 'green' : 'red'}">${t.charCount} / 280 chars</span>
        </div>
        <div class="tweet-body" style="margin-top:8px">${escapeHtml(t.text)}</div>
      </div>
      <div class="tweet-foot">
        <span class="mono" style="color:var(--text-dim)">Live Telemetry Grounded</span>
        <button class="btn btn-ghost" style="font-size:11px;padding:3px 8px" data-copy-tweet="${t.index - 1}">Copy Post</button>
      </div>
    </div>
  `).join('');

  tweetGrid.querySelectorAll('[data-copy-tweet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.copyTweet);
      copyText(briefing.thread[idx]?.text || '', `Post #${idx + 1} copied!`);
    });
  });

  document.getElementById('markdownBox').textContent = briefing.markdown || '';
  document.getElementById('feedBox').textContent = JSON.stringify(briefing.feed || {}, null, 2);
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(successMsg);
  }
}

function syncButtonGroup(selector, dataAttr, activeVal) {
  document.querySelectorAll(`${selector} .seg-btn`).forEach((b) => {
    b.classList.toggle('active', b.dataset[dataAttr] === activeVal);
  });
}

// --- Event Bindings ---
function bindEvents() {
  // DEX chart metric toggle
  document.querySelectorAll('#dexMetricToggle .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dexMetric = btn.dataset.metric;
      syncButtonGroup('#dexMetricToggle', 'metric', state.dexMetric);
      if (state.overview) renderDexChart(state.overview.dexBreakdown || []);
    });
  });

  // Cohort tabs
  document.querySelectorAll('#cohortTabs .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cohort = btn.dataset.cohort;
      syncButtonGroup('#cohortTabs', 'cohort', state.cohort);
      reloadTableOnly();
    });
  });

  // DEX pills
  document.querySelectorAll('#dexPills .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dex = btn.dataset.dex;
      syncButtonGroup('#dexPills', 'dex', state.dex);
      reloadTableOnly();
    });
  });

  // Search & Min Liquidity
  let searchTimer;
  document.getElementById('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value;
      reloadTableOnly();
    }, 180);
  });

  document.getElementById('minLiqSelect').addEventListener('change', (e) => {
    state.minLiq = Number(e.target.value) || 0;
    reloadTableOnly();
  });

  // Sortable table headers
  document.querySelectorAll('th.sortable').forEach((th) => {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      if (state.sort === col) {
        state.dir = state.dir === 'desc' ? 'asc' : 'desc';
      } else {
        state.sort = col;
        state.dir = 'desc';
      }
      document.querySelectorAll('th.sortable').forEach((h) => {
        h.classList.remove('active-sort');
        h.textContent = h.textContent.replace(/ [↓↑]$/, '');
      });
      th.classList.add('active-sort');
      th.textContent = `${th.textContent} ${state.dir === 'desc' ? '↓' : '↑'}`;
      reloadTableOnly();
    });
  });

  // Media Studio Tabs
  document.querySelectorAll('#mediaTabs .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mediaTab = btn.dataset.tab;
      syncButtonGroup('#mediaTabs', 'tab', state.mediaTab);
      document.getElementById('paneThread').classList.toggle('hidden', state.mediaTab !== 'thread');
      document.getElementById('paneMarkdown').classList.toggle('hidden', state.mediaTab !== 'markdown');
      document.getElementById('paneFeed').classList.toggle('hidden', state.mediaTab !== 'feed');
    });
  });

  document.getElementById('btnCopyBriefing').addEventListener('click', () => {
    if (!state.briefing) return;
    if (state.mediaTab === 'thread') copyText(state.briefing.threadText, 'Full X/Twitter thread copied!');
    else if (state.mediaTab === 'markdown') copyText(state.briefing.markdown, 'Markdown newsletter copied!');
    else copyText(JSON.stringify(state.briefing.feed, null, 2), 'JSON syndication feed copied!');
  });

  document.getElementById('btnDownloadMd').addEventListener('click', () => {
    if (!state.briefing) return;
    const blob = new Blob([state.briefing.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `longtail-pulse-briefing-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // Live Refresh Button
  document.getElementById('btnRefresh').addEventListener('click', async () => {
    const btn = document.getElementById('btnRefresh');
    btn.disabled = true;
    btn.textContent = '↻ Syncing…';
    try {
      const r = await fetchJson('/api/refresh', { method: 'POST' });
      if (r.cooldown) {
        showToast(`Rate-limit guard active — fresh data ready (retry in ${r.retryInSec}s)`);
      } else {
        state.detailCache.clear();
        await loadAllData();
        showToast(`Synced ${r.poolCount} live Solana DEX pools!`);
      }
    } catch (err) {
      showToast(`Refresh notice: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '↻ Refresh';
    }
  });
}

// Init
bindEvents();
loadAllData();
