import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

// In-memory store: correct for a single backend instance (the recommended hosting).
// Behind multiple instances, swap for a shared store.
const key = (req) => req.actor?.userId ?? ipKeyGenerator(req.ip ?? '');

const make = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    keyGenerator: key,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: 'RATE_LIMITED', message } }),
  });

export const globalLimiter = make(60_000, 300, 'Too many requests, slow down');
export const mcpLimiter = make(60_000, 60, 'MCP rate limit exceeded, slow down');
export const reportLimiter = make(60 * 60_000, 10, 'Report limit reached (10 per hour). Contact a rescuer directly if this is an emergency.');
export const notifyLimiter = make(10 * 60_000, 10, 'Notification limit reached, try again shortly');
export const uploadLimiter = make(60 * 60_000, 30, 'Upload limit reached');
export const writeLimiter = make(60_000, 30, 'Too many write requests');
export const agentLimiter = make(60 * 60_000, 20, 'AI assessment limit reached');

/** Bounds simultaneous in-flight requests to protect DB/CPU under burst load. */
export function concurrencyGuard(maxInFlight) {
  let inFlight = 0;
  return (_req, res, next) => {
    if (inFlight >= maxInFlight) {
      return res.status(503).json({ error: { code: 'SERVICE_BUSY', message: 'Server is busy, please retry shortly' } });
    }
    inFlight += 1;
    let decremented = false;
    const done = () => {
      if (!decremented) {
        decremented = true;
        inFlight = Math.max(0, inFlight - 1);
      }
    };
    res.on('finish', done);
    res.on('close', done);
    next();
  };
}
