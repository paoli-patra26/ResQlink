import { AppError } from './errors.js';

/** Tiny fixed-window limiter for non-HTTP callers (MCP tools, agent). */
const buckets = new Map();

export function checkLimit(key, limit, windowMs) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now - b.start > windowMs) {
    buckets.set(key, { start: now, n: 1 });
    return;
  }
  if (++b.n > limit) throw new AppError(429, 'RATE_LIMITED', 'Rate limit exceeded for this tool; try again later');
}
