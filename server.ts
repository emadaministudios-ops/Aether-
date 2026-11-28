import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { AetherMemory } from './src/server/memory.js';
import { runStrategyCycle, DEFAULT_WATCHLIST } from './src/server/market.js';
import { ToolManager } from './src/server/tools.js';
import { AETHER_MODEL_ID, AetherBrain } from './src/server/brain.js';
import { createTasksRouter } from './src/server/tasks.js';

const PORT = Number(process.env.PORT ?? 3000);

function getFirebaseAdminAuth() {
  const raw = process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const serviceAccount = JSON.parse(raw);
    const app = getApps().find((item) => item.name === 'aether-admin') ??
      initializeApp({ credential: cert(serviceAccount) }, 'aether-admin');
    return getAuth(app);
  } catch (error) {
    console.error('Firebase Admin configuration is invalid:', error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function requireFirebaseAuth(req: Request, res: Response, next: NextFunction) {
  const auth = getFirebaseAdminAuth();
  if (!auth || !process.env.FIREBASE_ALLOWED_UID?.trim()) {
    res.status(503).json({ error: 'Server authentication is not configured. Set Firebase Admin credentials and FIREBASE_ALLOWED_UID.' });
    return;
  }
  const token = req.header('X-Firebase-ID-Token');
  if (!token) {
    res.status(401).json({ error: 'A valid Firebase sign-in is required.' });
    return;
  }
  try {
    const decoded = await auth.verifyIdToken(token);
    if (decoded.uid !== process.env.FIREBASE_ALLOWED_UID.trim()) {
      res.status(403).json({ error: 'This Aether instance is restricted to its configured owner.' });
      return;
    }
    next();
  } catch {
    res.status(401).json({ error: 'Firebase sign-in is invalid or expired. Please sign in again.' });
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('Authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

// Nginx intercepts 502/503/504 from upstream and serves HTTP 200 warmup.html.
// Map those status codes to 500 on /api routes so clients always receive JSON errors.
function safeApiStatus(rawStatus: unknown, fallback = 500): number {
  const code = typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 600 ? rawStatus : fallback;
  if (code === 502 || code === 503 || code === 504) {
    return 500;
  }
  return code;
}

export async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const memory = new AetherMemory(path.resolve(process.env.AETHER_DATA_DIR?.trim() || path.resolve(process.cwd(), 'data')));
  const tools = new ToolManager(memory);
  const brain = new AetherBrain(memory, tools);

  // Health & diagnostics
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'aether-executive-intelligence',
      model: AETHER_MODEL_ID,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      memoryStats: memory.getStats(),
      timestamp: new Date().toISOString(),
    });
  });

  // All private API routes require an authenticated, explicitly allow-listed owner.
  app.use('/api', requireFirebaseAuth);

  // Brain Think-Act-Observe endpoint
  app.post('/api/brain/think', async (req: Request, res: Response) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : '';
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : 'default';
    if (!prompt.trim()) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    const googleAccessToken = extractBearerToken(req);
    try {
      const packet = await brain.think(prompt, { googleAccessToken, sessionId });
      res.json(packet);
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err);
      const statusCode = safeApiStatus(err?.status, 500);
      res.status(statusCode).json({ error: msg, upstreamStatus: typeof err?.status === 'number' ? err.status : undefined });
    }
  });

  // Three-Tier Memory & Integration Hub routes
  app.get('/api/memory/state', (req: Request, res: Response) => {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : 'default';
    res.json({
      chatHistory: memory.getChatHistory(60, sessionId),
      longTermMemory: memory.listLongTerm(),
      workingMemory: memory.searchWorkingMemory('', 25),
      toolLogs: memory.getToolLogs(60),
      integrations: memory.getIntegrations(),
      strategyRuns: memory.getStrategyRuns(25),
      workspaceFiles: tools.listWorkspaceFiles(),
      stats: memory.getStats(),
    });
  });

  app.post('/api/memory/remember', (req: Request, res: Response) => {
    const { namespace, key, value } = req.body ?? {};
    if (
      typeof namespace !== 'string' ||
      typeof key !== 'string' ||
      typeof value !== 'string' ||
      !namespace.trim() ||
      !key.trim() ||
      !value.trim()
    ) {
      res.status(400).json({ error: 'namespace, key, and value are required.' });
      return;
    }
    const record = memory.remember(namespace, key, value);
    res.json({ entry: record });
  });

  app.delete('/api/memory/:namespace/:key', (req: Request, res: Response) => {
    const namespace = String(req.params.namespace ?? '');
    const key = String(req.params.key ?? '');
    const deleted = memory.forget(namespace, key);
    res.json({ deleted });
  });

  app.post('/api/memory/clear-chat', (req: Request, res: Response) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : 'default';
    memory.clearChat(sessionId);
    res.json({ cleared: true });
  });

  app.post('/api/integrations/status', (req: Request, res: Response) => {
    const { appName, status, metadata } = req.body ?? {};
    if (typeof appName !== 'string' || typeof status !== 'string' || !appName.trim()) {
      res.status(400).json({ error: 'appName and status are required.' });
      return;
    }
    const safeMeta = metadata && typeof metadata === 'object' ? metadata : {};
    const record = memory.upsertIntegration(appName, status, safeMeta);
    res.json({ integration: record });
  });

  app.delete('/api/integrations/:appName', (req: Request, res: Response) => {
    const appName = String(req.params.appName ?? '');
    const removed = memory.removeIntegration(appName);
    res.json({ removed });
  });

  // Live Market & MT5 Strategy Engine routes
  app.get('/api/market/overview', async (_req: Request, res: Response) => {
    try {
      const overview = await brain.getMarketOverview();
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/strategy/run', async (req: Request, res: Response) => {
    const symbols =
      Array.isArray(req.body?.symbols) && req.body.symbols.length
        ? req.body.symbols.map((s: unknown) => String(s))
        : [...DEFAULT_WATCHLIST];
    const timeframe = typeof req.body?.timeframe === 'string' ? req.body.timeframe : 'M5';
    const lotSize =
      typeof req.body?.lotSize === 'number' && req.body.lotSize > 0 ? req.body.lotSize : 0.01;
    const recordPaperRuns = req.body?.recordPaperRuns !== false;

    try {
      const result = await runStrategyCycle(memory, symbols, timeframe, lotSize, recordPaperRuns);
      res.json({
        ...result,
        history: memory.getStrategyRuns(25),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/strategy/history', (_req: Request, res: Response) => {
    res.json({ runs: memory.getStrategyRuns(40) });
  });

  // Google Tasks Workspace proxy routes
  app.use('/api/tasks', createTasksRouter());

  // Ensure unknown /api/* routes always return JSON instead of SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Express JSON error handler (prevents HTML error pages on malformed JSON or middleware errors)
  app.use((err: any, req: Request, res: Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status = safeApiStatus(err?.status, 500);
      res.status(status).json({ error: err?.message || 'Internal server error.' });
      return;
    }
    next(err);
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

if (process.env.AETHER_SKIP_LISTEN !== 'true') {
  createApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`Aether Executive Intelligence server listening on port ${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start Aether server:', err);
      process.exit(1);
    });
}
