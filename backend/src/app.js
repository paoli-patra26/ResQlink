import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import { authenticate } from './middleware/auth.js';
import { concurrencyGuard, globalLimiter, mcpLimiter } from './middleware/rateLimit.js';
import { apiRouter } from './routes/index.js';
import { mcpRouter } from './mcp/http.js';
import { AppError } from './lib/errors.js';
import { metricsMiddleware } from './lib/metrics.js';

function requestTimeout(ms) {
  return (req, res, next) => {
    res.setTimeout(ms, () => {
      if (!res.headersSent) {
        res.status(504).json({ error: { code: 'REQUEST_TIMEOUT', message: 'Request timed out' } });
      }
    });
    next();
  };
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (config.corsOrigins.some((allowed) => {
    if (allowed === origin) return true;
    if (allowed.includes('*')) {
      const pattern = new RegExp(`^${allowed.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')}$`);
      return pattern.test(origin);
    }
    return false;
  })) return true;
  if (config.nodeEnv === 'production' && /^https:\/\/([a-z0-9-]+\.)?(resqlink\.xyz|vercel\.app)$/i.test(origin)) {
    return true;
  }
  return false;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind one proxy (Render/Railway/Vercel)
  app.use(helmet());
  app.use(express.json({ limit: '200kb' }));

  // MCP endpoint: server-to-server (Claude, MCP Inspector). Own key auth; no browser CORS.
  app.use('/mcp', concurrencyGuard(25), mcpLimiter, requestTimeout(45_000), mcpRouter());

  app.use('/api', cors({
    origin: (origin, cb) => cb(null, isAllowedOrigin(origin)),
    credentials: false,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-ResQLink-Trigger'],
    maxAge: 600,
  }));
  app.use('/api', metricsMiddleware);
  app.use('/api', concurrencyGuard(100), authenticate, globalLimiter, requestTimeout(30_000), apiRouter());

  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Malformed JSON body' } });
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: `File too large (max ${config.maxUploadBytes} bytes)` } });
    }
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    console.error('[unhandled]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
  });
  return app;
}
