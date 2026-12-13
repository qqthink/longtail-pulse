import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pulseService } from './services/pulseService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../public');

export function createApp() {
  const app = express();

  app.use(express.json());
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  });

  // Static Dashboard UI
  app.use(express.static(publicDir, { maxAge: '5m' }));

  // 1. Health & Cache/Rate-Limit Telemetry
  app.get('/api/health', (req, res) => {
    res.json(pulseService.getHealth());
  });

  // 2. Full Live Telemetry Overview (Macro + Solana RPC + Comparison + DEX Share + Survival + Scatter)
  app.get('/api/overview', async (req, res, next) => {
    try {
      const { analytics } = await pulseService.getSnapshot();
      res.json(analytics);
    } catch (err) {
      next(err);
    }
  });

  // 3. Filterable, Sortable Live Pool Leaderboard
  app.get('/api/pools', async (req, res, next) => {
    try {
      const result = await pulseService.queryPools(req.query);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // 4. Deep Pool Inspector: Real OHLCV + Live Solana RPC Token Mint Audit + FDV Cross-Check
  app.get('/api/pools/:address/detail', async (req, res, next) => {
    try {
      const detail = await pulseService.getPoolDetail(req.params.address);
      if (!detail) {
        return res.status(404).json({ error: 'Pool not found in current live universe' });
      }
      return res.json(detail);
    } catch (err) {
      return next(err);
    }
  });

  // 5. Automated Daily "Long-Tail Alpha Briefing" Media Engine
  app.get('/api/briefing', async (req, res, next) => {
    try {
      const briefing = await pulseService.getAlphaBriefing();
      const format = String(req.query.format || 'all').toLowerCase();

      if (format === 'markdown' || format === 'md') {
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        return res.send(briefing.markdown);
      }
      if (format === 'thread' || format === 'txt') {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        return res.send(briefing.threadText);
      }
      if (format === 'feed') {
        res.setHeader('Content-Type', 'application/feed+json; charset=utf-8');
        return res.json(briefing.feed);
      }
      return res.json(briefing);
    } catch (err) {
      return next(err);
    }
  });

  // 6. Export Live CSV
  app.get('/api/export/csv', async (req, res, next) => {
    try {
      const csv = await pulseService.exportCsv();
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="longtail-pulse-solana-${stamp}.csv"`);
      return res.send(csv);
    } catch (err) {
      return next(err);
    }
  });

  // 7. Export Full JSON Telemetry Snapshot
  app.get('/api/export/json', async (req, res, next) => {
    try {
      const [{ analytics, pools }, briefing] = await Promise.all([
        pulseService.getSnapshot(),
        pulseService.getAlphaBriefing()
      ]);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="longtail-pulse-solana-${stamp}.json"`);
      return res.json({
        exportedAt: new Date().toISOString(),
        analytics,
        pools,
        briefingFeed: briefing.feed
      });
    } catch (err) {
      return next(err);
    }
  });

  // 8. Rate-Limit-Safe Manual Live Refresh
  app.post('/api/refresh', async (req, res, next) => {
    try {
      const result = await pulseService.triggerRefresh();
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Error Handler
  app.use((err, req, res, _next) => {
    console.error(`[API Error] ${req.method} ${req.url}:`, err.message);
    res.status(502).json({
      error: 'Live upstream telemetry temporarily unavailable',
      details: err.message
    });
  });

  return app;
}

// Start server when run directly
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`\n╔══════════════════════════════════════════════════════════════╗`);
    console.log(`║  LongTail Pulse — Solana Long-Tail DEX Telemetry Terminal   ║`);
    console.log(`║  Live Dashboard : http://localhost:${String(config.port).padEnd(25)} ║`);
    console.log(`║  API Mode       : ${(config.coingeckoApiKey ? `CoinGecko ${config.coingeckoApiTier.toUpperCase()} Key` : 'Public Zero-Key Live API').padEnd(42)} ║`);
    console.log(`╚══════════════════════════════════════════════════════════════╝\n`);

    // Pre-warm live data immediately on boot so first dashboard open is instant
    pulseService.getSnapshot()
      .then(({ pools }) => {
        console.log(`[Boot] Warmed ${pools.length} live Solana DEX pools from CoinGecko/GeckoTerminal + Solana RPC`);
      })
      .catch((err) => {
        console.warn(`[Boot] Initial pre-warm deferred: ${err.message}`);
      });
  });

  process.on('SIGINT', () => {
    pulseService.shutdown();
    server.close(() => process.exit(0));
  });
}
