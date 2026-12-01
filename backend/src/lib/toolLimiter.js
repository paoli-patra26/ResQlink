import { AppError } from './errors.js';

/** Bounded fixed-window limiter for non-HTTP callers (MCP tools, agent). */
const buckets = new Map();
const MAX_BUCKETS = 10_000;

export function checkLimit(key, limit, windowMs) {
  const now = Date.now();
  if (buckets.size >= MAX_BUCKETS) {
    for (const [k, v] of buckets) {
      if (now - v.start > windowMs) buckets.delete(k);
    }
    if (buckets.size >= MAX_BUCKETS) buckets.clear();
  }
  const b = buckets.get(key);
  if (!b || now - b.start > windowMs) {
    buckets.set(key, { start: now, n: 1 });
    return;
  }
  if (++b.n > limit) throw new AppError(429, 'RATE_LIMITED', 'Rate limit exceeded for this tool; try again later');
}
