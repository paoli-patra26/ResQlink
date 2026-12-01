import { config } from '../../config.js';

/**
 * Per-model cooldown ("circuit breaker") for rate-limited free models.
 *
 * - A 429 puts the model in cooldown: for the provider's Retry-After (bounded) or AI_MODEL_COOLDOWN_MS.
 * - While cooling down the model is SKIPPED (no request sent); the fallback order is otherwise unchanged.
 * - After expiry the model is tried again. Nothing is ever disabled permanently.
 * - In-memory: lost on restart, then rebuilt from recent 429s recorded in ai_assessments.attempts
 *   (see seedCooldownsFromAttempts), so no extra table is needed.
 */
const state = new Map(); // model → { since, until, status, kind }

const iso = (ms) => new Date(ms).toISOString();

export function cooldownFor(model, now = Date.now()) {
  const s = state.get(model);
  if (!s) return null;
  if (s.until <= now) { state.delete(model); return null; }
  return s;
}

/** Duration: provider Retry-After clamped to [min, max], else the configured default. */
export function cooldownMs(retryAfterMs) {
  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(config.modelCooldownMaxMs, Math.max(config.modelCooldownMinMs, retryAfterMs));
  }
  return config.modelCooldownMs;
}

export function markRateLimited(model, { retryAfterMs = null, now = Date.now(), status = 429 } = {}) {
  const until = now + cooldownMs(retryAfterMs);
  const prev = state.get(model);
  if (prev && prev.until >= until) return prev; // never shorten an existing cooldown
  const s = { since: now, until, status, kind: 'rate_limited' };
  state.set(model, s);
  console.warn(`[ai-cooldown] model=${model} error=rate_limited status=${status} at=${iso(now)} cooldown_until=${iso(until)}`);
  return s;
}

/** Rebuild cooldowns after a restart from 429s recorded in assessment attempt logs (each attempt has `at`). */
export function seedCooldownsFromAttempts(rows, now = Date.now()) {
  let seeded = 0;
  for (const row of rows) {
    for (const a of row.attempts ?? []) {
      if (a.status !== 429 || a.repair) continue;
      const at = Date.parse(a.at ?? row.updated_at ?? '');
      if (!Number.isFinite(at)) continue;
      const until = at + cooldownMs(a.retry_after_ms);
      if (until <= now) continue;
      const prev = state.get(a.model);
      if (!prev || prev.until < until) { state.set(a.model, { since: at, until, status: 429, kind: 'rate_limited', seeded: true }); seeded += 1; }
    }
  }
  if (seeded) console.warn(`[ai-cooldown] rebuilt ${seeded} cooldown(s) from recent 429s after restart: ${cooldownSnapshot(now).map((c) => `${c.model} until ${c.until}`).join(', ')}`);
  return seeded;
}

export function cooldownSnapshot(now = Date.now()) {
  return [...state.entries()].filter(([, s]) => s.until > now)
    .map(([model, s]) => ({ model, since: iso(s.since), until: iso(s.until), status: s.status, reason: s.kind }));
}

export function resetCooldownsForTests() { state.clear(); }
