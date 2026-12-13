# LongTail Pulse — Solana Long-Tail DEX Capital Rotation, Pool Survival & Micro-Cap Telemetry Terminal

**Built for:** *Long Tail: A CoinGecko API Hackathon on Solana* (Superteam Earn)  
**Track:** **Analytics, Data & Media** (*Dashboards, radar feeds, or intelligence tools surfacing long-tail token dynamics and metrics*)

**LongTail Pulse** is a Bloomberg-meets-Dune real-time telemetry terminal and automated media briefing engine that turns raw Solana DEX pool firehoses into institutional-grade microstructure analytics — **100% live data, zero mock numbers, zero API key required out of the box**.

---

## Core Capabilities

1. **Multi-DEX Long-Tail Analytics Engine (`Raydium`, `Meteora`, `Orca`, `PumpSwap`)**
   - **Trending vs. New Pools Regime Comparator**: Side-by-side structural telemetry comparing liquidity depth, Liq/FDV ratios, turnover velocity, order-flow conviction, and wash-risk concentration across established momentum leaders vs. brand-new launches.
   - **Liquidity-to-FDV Health Ratio**: Flags deep (`>=15%`), balanced (`5–15%`), thin (`1.5–5%`), and fragile (`<1.5%`) valuation overhangs.
   - **24h Volume-to-Liquidity Turnover & Wash-Trade vs. Organic Classifier**: Combines `Vol/Liq` turnover, `unique_traders`, and `txns/trader` concentration to separate **Organic Surges** from **High-Velocity Speculation** and **Wash/Bot Loops**.
   - **Multi-Window Buy/Sell Order-Flow Pressure (`5m / 1h / 24h`)**: Tracks net buyer dominance and real-time order-flow acceleration (`Accelerating`, `Accumulating`, `Distributing`).
   - **Capital Rotation Velocity (`1h Pace`)**: Compares live 1-hour volume against each pool's 24-hour hourly run-rate to detect capital rotating in *right now*.
   - **Solana DEX Market-Share Breakdown**: Live share by 24h Volume, Liquidity TVL, and Pool Count across PumpSwap, Raydium (AMM/CLMM), Meteora (DLMM/DBC), and Orca.
   - **Long-Tail Pool Survival Curve**: Cohorts live pools by age (`<1h`, `1–6h`, `6–24h`, `1–7d`, `7–30d`, `30d+`) against median retained liquidity and survival rate (`>= $50K TVL`).
2. **Live Pool Inspector (OHLCV + Direct Solana Mainnet RPC Audit)**
   - Click any pool row or radar bubble to load live **GeckoTerminal OHLCV sparklines** alongside an instant **Solana Mainnet-Beta RPC on-chain audit** (`getTokenSupply` + `getAccountInfo jsonParsed`): SPL vs Token-2022 standard, Mint Authority status, Freeze Authority status, verified on-chain supply, and an **RPC-computed FDV cross-check** against CoinGecko FDV.
3. **Automated Daily "Long-Tail Alpha Briefing" Media Studio**
   - Generates three ready-to-publish formats grounded 100% in live telemetry:
     - **𝕏 / Twitter Thread** (every tweet validated `<= 280` characters, 1-click copy full thread or single post)
     - **Markdown Research Newsletter** (1-click copy or `.md` download)
     - **JSON Syndication Feed (`JSON Feed v1.1`)** served live at `/api/briefing?format=feed`
   - Automatically surfaces the **Top 5 Surging Long-Tail Pools** and **Top 3 Liquidity-Risk Traps**.
4. **Rate-Limit-Resilient Caching Architecture**
   - Serialized upstream request queue + request coalescing + stale-while-revalidate TTL cache + optional `COINGECKO_API_KEY` (Demo/Pro) routing ensures zero `429` errors during live demos.

---

## Architecture

```mermaid
flowchart LR
    subgraph LiveData["100% Live Upstream Data Sources"]
        GT["GeckoTerminal / CoinGecko Onchain API v2\n(trending_pools, new_pools, pools, dexes/*/pools, ohlcv)"]
        CG["CoinGecko Market API v3\n(simple/price SOL, search/trending)"]
        RPC["Solana Mainnet-Beta JSON-RPC\n(getEpochInfo, getRecentPerformanceSamples,\ngetTokenSupply, getAccountInfo jsonParsed)"]
    end

    subgraph Backend["Node.js 20 + Express Backend (src/)"]
        RL["ResilientFetcher Queue\n(Rate Limiter · Coalescing · TTL Cache)"]
        ENG["Quantitative Analytics Engine\n(Liq/FDV · Vol/Liq · Buy Flow ·\nDEX Share · Survival Curve · Risk Traps)"]
        MED["Alpha Briefing Media Engine\n(X Thread · Markdown · JSON Feed v1.1)"]
    end

    subgraph Frontend["Bloomberg-Meets-Dune Terminal (public/)"]
        UI["Interactive Dashboard\n(Scatter Radar · DEX Donut · Survival Curve ·\nFilterable Leaderboard · OHLCV + RPC Audit ·\nMedia Studio · CSV/JSON Export)"]
    end

    GT --> RL
    CG --> RL
    RPC --> RL
    RL --> ENG
    ENG --> MED
    ENG --> UI
    MED --> UI
```

---

## Exact CoinGecko, GeckoTerminal & Solana RPC Endpoints Used

### CoinGecko / GeckoTerminal Solana API (Zero-Key Default, Optional `COINGECKO_API_KEY`)
| Purpose | Endpoint |
|---|---|
| Trending Solana Pools | `GET /networks/solana/trending_pools?include=base_token,quote_token,dex&page=1` |
| Newly Launched Solana Pools | `GET /networks/solana/new_pools?include=base_token,quote_token,dex&page=1` |
| Top Active Solana Pools | `GET /networks/solana/pools?include=base_token,quote_token,dex&page=1` |
| Per-DEX Pools (`raydium`, `meteora`, `orca`, `pumpswap`) | `GET /networks/solana/dexes/{dex}/pools?include=base_token,quote_token,dex&page=1` |
| Live Pool OHLCV Candles | `GET /networks/solana/pools/{pool_address}/ohlcv/{hour\|minute}?aggregate=1&limit=24` |
| SOL Macro Price, 24h Vol & Market Cap | `GET https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_market_cap=true` |
| CoinGecko Trending Coins Context | `GET https://api.coingecko.com/api/v3/search/trending` |

> **Authenticated CoinGecko Key Support**: Set `COINGECKO_API_KEY` and `COINGECKO_API_TIER=demo|pro` in `.env` to automatically route onchain endpoints to `api.coingecko.com/api/v3/onchain` (`x-cg-demo-api-key`) or `pro-api.coingecko.com/api/v3/onchain` (`x-cg-pro-api-key`) with faster upstream cadence.

### Solana Mainnet-Beta JSON-RPC (`https://api.mainnet-beta.solana.com`)
| RPC Method | Telemetry / Verification Use |
|---|---|
| `getEpochInfo` | Live Mainnet absolute slot, block height, epoch number, and epoch progress % |
| `getRecentPerformanceSamples` | Live Mainnet total TPS, non-vote TPS, and average slot time (ms) |
| `getTokenSupply` | Live verified on-chain total token supply & decimals |
| `getAccountInfo` (`encoding: "jsonParsed"`) | Live SPL vs Token-2022 program detection, Mint Authority & Freeze Authority revocation audit, and RPC-verified FDV cross-check |

---

## REST API Surface

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/health` | Service status, uptime, tracked pool count, cache & rate-limiter telemetry |
| `GET` | `/api/overview` | Full live analytics snapshot (SOL macro, Solana RPC TPS/slot, KPIs, New vs Trending, DEX share, Survival curve, Scatter data, Top 5 Surging & Top 3 Traps) |
| `GET` | `/api/pools` | Filterable & sortable pool leaderboard (`cohort`, `dex`, `signal`, `minLiq`, `sort`, `dir`, `q`, `limit`) |
| `GET` | `/api/pools/:address/detail` | Live OHLCV candle series + live Solana Mainnet RPC mint audit & FDV cross-check |
| `GET` | `/api/briefing` | Live Alpha Briefing (`?format=all\|thread\|markdown\|feed`) |
| `GET` | `/api/export/csv` | RFC-4180 CSV download of all computed pool metrics |
| `GET` | `/api/export/json` | Full JSON telemetry + syndication feed export |
| `POST` | `/api/refresh` | Rate-limit-guarded live upstream refresh |

---

## Quickstart

**Prerequisites:** Node.js `>= 18` (tested on Node `v20.19.4`).

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Configure CoinGecko API key or custom Solana RPC
cp .env.example .env

# 3. Start the live terminal (opens on http://localhost:3090)
npm start
```

### Run Automated Live Verification & Unit Tests
```bash
npm test
```
Executes deterministic quantitative unit tests **plus** end-to-end live integration tests verifying real CoinGecko/GeckoTerminal API ingestion, live Solana Mainnet RPC telemetry & mint auditing, briefing tweet-length checks, and CSV/JSON exports.
