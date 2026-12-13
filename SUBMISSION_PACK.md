# Superteam Earn Submission Pack — LongTail Pulse

**Hackathon:** Long Tail: A CoinGecko API Hackathon on Solana (`https://superteam.fun/earn/hackathon/long-tail`)  
**Target Track:** **Analytics, Data & Media** (*Dashboards, radar feeds, or intelligence tools surfacing long-tail token dynamics and metrics*)

---

## 1. Ready-to-Paste Submission Form Answers

### Project Name
**LongTail Pulse**

### One-Line Tagline (<= 100 chars)
*Solana long-tail DEX capital rotation, pool survival & automated alpha briefing terminal powered by CoinGecko API.*

### Track
**Analytics, Data & Media**

### Short Description / Pitch
**LongTail Pulse** is a real-time Bloomberg-meets-Dune telemetry terminal and automated media briefing engine built exclusively for Solana's long-tail DEX markets (`Raydium`, `Meteora`, `Orca`, and `PumpSwap`).

Micro-cap Solana traders, researchers, and DeFi media desks face two structural blind spots: raw DEX screeners drown users in noisy volume without distinguishing organic capital rotation from wash-trading bots, and turning on-chain telemetry into publishable market intelligence still takes hours of manual work.

Powered by **100% live data** from the **CoinGecko / GeckoTerminal Solana API** and **Solana Mainnet-Beta JSON-RPC** (zero mock data, zero API key required to run, optional `COINGECKO_API_KEY` support), LongTail Pulse delivers:

1. **Multi-DEX Capital Rotation & Microstructure Engine**: Compares **Trending Pools vs. New Pools** live across Raydium, Meteora, Orca, and PumpSwap, computing **Liquidity-to-FDV Health Ratio**, **24h Volume-to-Liquidity Turnover** with **Organic vs. Wash-Trade/Bot classification**, **5m / 1h / 24h Buy/Sell Order-Flow Pressure**, **1h Capital Rotation Pace**, **Solana DEX Market Share**, and a live **Long-Tail Pool Survival Curve** (pool age cohort vs. retained liquidity & `$50K+` survival rate).
2. **Interactive Terminal + On-Chain RPC Audit**: Features an interactive log-log Capital Rotation & Wash-Trade Scatter Radar, DEX share donut, survival curve combo chart, sortable/filterable leaderboard, and click-to-expand pool inspector combining live **GeckoTerminal OHLCV sparklines** with direct **Solana Mainnet RPC mint audits** (SPL vs Token-2022, Mint/Freeze Authority revocation, verified supply, and RPC-computed FDV cross-check).
3. **Automated Daily "Long-Tail Alpha Briefing" Media Studio**: One-click generates a data-grounded **X/Twitter Thread** (every tweet validated `<= 280` chars), a **Markdown Research Newsletter**, and a live **JSON Feed v1.1** syndication endpoint (`/api/briefing?format=feed`) highlighting the **Top 5 Surging Long-Tail Pools** and **Top 3 Liquidity-Risk Traps**, alongside 1-click CSV & JSON dataset exports.

### How CoinGecko API Is Used
LongTail Pulse uses CoinGecko / GeckoTerminal's Solana API as its core market intelligence backbone across 7 live endpoints:
- `GET /networks/solana/trending_pools?include=base_token,quote_token,dex` — live momentum leaders & transaction windows (`5m/15m/30m/1h/6h/24h`)
- `GET /networks/solana/new_pools?include=base_token,quote_token,dex` — freshly deployed Solana micro-cap pools for New vs. Trending comparison and `<1h` survival analytics
- `GET /networks/solana/pools?include=base_token,quote_token,dex` — broad top active Solana pool universe
- `GET /networks/solana/dexes/{raydium|meteora|orca|pumpswap}/pools` — staggered multi-DEX enrichment for accurate venue market-share telemetry
- `GET /networks/solana/pools/{address}/ohlcv/{hour|minute}` — real OHLCV candles for expandable sparklines
- CoinGecko v3 `/simple/price` (`solana`) & `/search/trending` — live SOL macro context and broader market sentiment
- Supports optional `COINGECKO_API_KEY` (`demo` or `pro`) for seamless routing to CoinGecko's authenticated Onchain API (`api.coingecko.com/api/v3/onchain` / `pro-api.coingecko.com/api/v3/onchain`), backed by a serialized rate-limit queue and TTL cache to eliminate 429s.

### How Solana Is Integrated
- Direct **Solana Mainnet-Beta JSON-RPC** integration (`getEpochInfo` + `getRecentPerformanceSamples`) streams live Mainnet slot, block height, epoch progress, and real-time non-vote TPS into the terminal ticker and generated media briefings.
- Direct on-chain token verification (`getTokenSupply` + `getAccountInfo` with `jsonParsed`) audits every inspected pool's SPL or **Token-2022** mint on demand — checking `mintAuthority`, `freezeAuthority`, verified total supply, and cross-checking RPC-computed FDV against CoinGecko market FDV.
- Full multi-DEX venue telemetry tailored to Solana's native AMM/CLMM/bonding-curve stack (`PumpSwap`, `Raydium` / `Raydium CLMM`, `Meteora` / `Meteora DBC`, and `Orca`).

### Tech Stack
- **Backend**: Node.js 20 (ES Modules), Express 4, custom rate-limited queue & TTL cache (`ResilientFetcher`), deterministic quantitative analytics engine, automated multi-format media generator.
- **Frontend**: Zero-build dark institutional terminal (HTML5, CSS3, Vanilla JS, Chart.js 4, custom inline SVG OHLCV/volume sparklines).
- **Testing**: Node.js native `node:test` suite covering unit analytics tests + end-to-end live CoinGecko/GeckoTerminal + Solana Mainnet RPC smoke tests.

---

## 2. 2.5-Minute Demo Video Script (150 Seconds)

### [0:00 – 0:20] Hook & Live Terminal Overview
- **Screen**: Open `http://localhost:3090`. Point to the live top ticker bar (`SOL/USD`, live `Solana Slot`, `Non-Vote TPS`, `Epoch`, `Multi-DEX Live` badge).
- **Voiceover**: *"This is LongTail Pulse — a real-time Solana long-tail DEX telemetry terminal and automated media engine built for the Analytics, Data & Media track using 100% live CoinGecko / GeckoTerminal API data and Solana Mainnet RPC. Every number you see is pulled live right now — zero mocks, zero API key needed to start."*

### [0:20 – 0:55] Regime Comparator & Visual Radar Suite
- **Screen**: Scroll slightly to show the **Executive KPI Strip**, **Trending vs. New Pools Comparator**, and the **3-chart telemetry grid**.
- **Action**:
  1. Hover over 2 bubbles in the **Capital Rotation & Wash-Trade Radar** (one green **Organic Surge**, one red **Wash/Bot Risk** bubble).
  2. Click the **Solana DEX Market Share** toggle (`24h Vol` -> `TVL` -> `Pools`) showing live shares across PumpSwap, Raydium, Meteora, and Orca.
  3. Hover over bars on the **Long-Tail Pool Survival Curve** (`<1h` through `30d+`).
- **Voiceover**: *"At a glance, analysts see how freshly launched pools diverge from trending leaders in liquidity depth, Liq/FDV health, and turnover. Our log-log Capital Rotation Radar separates organic surges in green from wash-traded traps in red using unique trader breadth and trades-per-trader heuristics. Below, you can toggle Solana DEX market share across PumpSwap, Raydium, Meteora, and Orca, and track how pool liquidity survives from under one hour to 30+ days."*

### [0:55 – 1:40] Leaderboard Filtering + Click-to-Inspect Live OHLCV & Solana RPC Audit
- **Screen**: Scroll to the **Micro-Cap DEX Telemetry Leaderboard**.
- **Action**:
  1. Click `Organic Surges`, then `Risk Traps`, then back to `All Pools` and sort by `Vol / Liq`.
  2. Click a top surging pool row (or click a bubble on the scatter plot) to expand the **Live Pool Inspector Drawer**.
  3. Highlight the **live GeckoTerminal OHLCV sparkline**, the **Solana Mainnet RPC Mint Audit** (`spl-token` / `spl-token-2022`, Mint/Freeze authority revoked status, on-chain supply, and RPC FDV cross-check), and the risk flags.
- **Voiceover**: *"Clicking any pool runs a live dual-source inspection: pulling real OHLCV candles from GeckoTerminal while simultaneously querying Solana Mainnet RPC for the token's on-chain mint account — verifying SPL or Token-2022 status, checking if mint and freeze authorities are revoked, and cross-checking on-chain supply FDV against CoinGecko."*

### [1:40 – 2:15] Automated "Long-Tail Alpha Briefing" Media Studio + Exports
- **Screen**: Scroll to **Media Studio** (`#media-studio`).
- **Action**:
  1. Show the generated **𝕏 / Twitter Thread** cards — point out live data + `<= 280` character badges — and click **Copy Active Format** (toast confirms copied).
  2. Switch to **Markdown Newsletter** tab (show formatted Top 5 Surging + Top 3 Traps + DEX table), then **JSON Feed** tab (click `Live JSON Endpoint` `/api/briefing?format=feed`).
  3. Click `↓ CSV` in the top bar to show instant dataset export.
- **Voiceover**: *"To nail the Media pillar of this track, our Alpha Briefing Studio automatically turns live analytics into a publish-ready X thread under 280 characters per post, a Markdown research newsletter, and a live JSON Feed v1.1 syndication endpoint summarizing the Top 5 surging micro-caps and Top 3 liquidity traps — plus 1-click CSV and JSON exports."*

### [2:15 – 2:30] Verification & Closing
- **Screen**: Flash terminal running `npm test` showing all unit + live API/RPC tests passing 100%, then return to the live dashboard.
- **Voiceover**: *"Backed by rate-limit-resilient caching and a full automated live test suite (`npm test`), LongTail Pulse runs with a single `npm start` command and turns Solana's long-tail DEX firehose into instant institutional data and media intelligence. Thanks for watching!"*
