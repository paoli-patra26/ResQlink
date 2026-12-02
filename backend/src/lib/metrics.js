import { createHash, randomBytes } from 'node:crypto';

const SALT = randomBytes(16).toString('hex');
const WINDOW_MS = 15 * 60_000;
const ACTIVE_MS = 5 * 60_000;
const LATENCY_WINDOW_MS = 5 * 60_000;
const MAX_EVENTS = 150;
const MAX_ERRORS = 60;
export const METRICS_PATH = '/api/admin/metrics';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const ACTIONS = [
  ['GET', /^\/api\/me$/, 'session', 'Signed-in session started or resumed'],
  ['POST', /^\/api\/incidents$/, 'report_created', 'Animal rescue report created'],
  ['POST', /^\/api\/uploads$/, 'photo_uploaded', 'Photo uploaded'],
  ['GET', /^\/api\/incidents\/:id$/, 'incident_viewed', 'Incident viewed'],
  ['GET', /^\/api\/incidents$/, 'incidents_loaded', 'Rescue map / incident list loaded'],
  ['GET', /^\/api\/map\/layers$/, 'incidents_loaded', 'Rescue map layers loaded'],
  ['POST', /^\/api\/incidents\/:id\/accept$/, 'case_accepted', 'Rescue case accepted'],
  ['POST', /^\/api\/rescue-assignments\/:id\/accept$/, 'case_accepted', 'Rescue case accepted'],
  ['POST', /^\/api\/rescue-assignments\/:id\/decline$/, 'case_declined', 'Rescue offer declined'],
  ['PATCH', /^\/api\/incidents\/:id\/status$/, 'status_updated', 'Incident status updated'],
  ['POST', /^\/api\/incidents\/:id\/information$/, 'location_updated', 'Incident location / details updated'],
  ['POST', /^\/api\/incidents\/:id\/notify-rescuers$/, 'rescuers_notified', 'Rescuers notified'],
  ['GET', /^\/api\/facilities\/:id$/, 'facility_viewed', 'Facility details viewed'],
  ['POST', /^\/api\/facilities\/search$/, 'facility_search', 'Facility search'],
  ['POST', /^\/api\/rescuers\/apply$/, 'rescuer_applied', 'Rescuer application submitted'],
  ['PATCH', /^\/api\/rescuers\/me$/, 'rescuer_updated', 'Rescuer profile updated'],
  ['PATCH', /^\/api\/admin\/rescuers\/:id\/verification$/, 'rescuer_verified', 'Rescuer verification decided'],
  ['POST', /^\/api\/community\/posts$/, 'community_post', 'Community post created'],
  ['POST', /^\/api\/community\/posts\/:id\/replies$/, 'community_reply', 'Community reply posted'],
];

const startedAt = Date.now();
const totals = { requests: 0, failed: 0, success: 0, automatic: 0, byStatus: {} };
export const TRIGGER_HEADER = 'x-resqlink-trigger';
let observations = [];
const endpoints = new Map();
const users = new Map();
const devices = new Map();
let events = [];
let errors = [];

const hash = (s) => createHash('sha256').update(SALT + s).digest('hex').slice(0, 10);

export function normalizePath(url) {
  return String(url ?? '').split('?')[0].replace(UUID, ':id').replace(/\/demo-\d+/g, '/:id').replace(/\/+$/, '') || '/';
}

function percentile(values, p) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
}

function prune(now) {
  const cut = now - WINDOW_MS;
  if (observations.length && observations[0].t < cut) observations = observations.filter((o) => o.t >= cut);
  for (const [k, t] of users) if (t < now - ACTIVE_MS) users.delete(k);
  for (const [k, t] of devices) if (t < now - ACTIVE_MS) devices.delete(k);
}

export function record({ method, url, status, ms, userId, role, userAgent, automatic = false, at = Date.now() }) {
  const path = normalizePath(url);
  if (path === METRICS_PATH) return;
  const failed = status >= 400;
  totals.requests += 1;
  totals[failed ? 'failed' : 'success'] += 1;
  if (automatic) totals.automatic += 1;
  totals.byStatus[status] = (totals.byStatus[status] ?? 0) + 1;
  observations.push({ t: at, ms, status, failed, automatic });
  const key = `${method} ${path}`;
  const ep = endpoints.get(key) ?? { method, path, count: 0, automatic: 0, failed: 0, totalMs: 0, last: 0 };
  ep.count += 1;
  if (automatic) ep.automatic += 1;
  if (failed) ep.failed += 1;
  ep.totalMs += ms;
  ep.last = at;
  endpoints.set(key, ep);
  if (userId) {
    users.set(hash(userId), at);
    devices.set(hash(`${userId}|${userAgent ?? ''}`), at);
  }
  const actorRole = userId ? role ?? 'user' : 'guest';
  if (failed) {
    errors.unshift({ at, method, path, status, ms: Math.round(ms), role: actorRole, automatic });
    if (errors.length > MAX_ERRORS) errors.length = MAX_ERRORS;
    events.unshift({ at, type: 'api_error', label: `Request failed (${status})`, method, path, status, ms: Math.round(ms), role: actorRole, automatic });
  } else if (!automatic) {
    const hit = ACTIONS.find(([m, re]) => m === method && re.test(path));
    if (hit) events.unshift({ at, type: hit[2], label: hit[3], method, path, status, ms: Math.round(ms), role: actorRole });
  }
  if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
  prune(at);
}

export function metricsMiddleware(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    record({ method: req.method, url: req.originalUrl, status: res.statusCode, ms, userId: req.actor?.userId ?? null, role: req.actor?.role, userAgent: req.get('user-agent'), automatic: req.get(TRIGGER_HEADER) === 'auto' || req.query?._trigger === 'auto' });
  });
  next();
}

export function snapshot(now = Date.now()) {
  prune(now);
  const last = (ms) => observations.filter((o) => o.t >= now - ms);
  const minute = last(60_000);
  const recent = last(LATENCY_WINDOW_MS);
  const lat = recent.map((o) => o.ms);
  const bucketMs = 20_000;
  const buckets = 30;
  const series = Array.from({ length: buckets }, (_, i) => {
    const from = now - (buckets - i) * bucketMs;
    const inB = observations.filter((o) => o.t >= from && o.t < from + bucketMs);
    const ms = inB.map((o) => o.ms);
    return {
      t: from + bucketMs,
      requests: inB.length,
      automatic: inB.filter((o) => o.automatic).length,
      errors: inB.filter((o) => o.failed).length,
      avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 0,
      p95Ms: Math.round(percentile(ms, 95)),
    };
  });
  return {
    monitoring: { active: true, startedAt: new Date(startedAt).toISOString(), uptimeSeconds: Math.round((now - startedAt) / 1000), storage: 'in-memory (resets when the API server restarts)', windowMinutes: WINDOW_MS / 60_000 },
    totals: { requests: totals.requests, user: totals.requests - totals.automatic, automatic: totals.automatic, success: totals.success, failed: totals.failed, errorRate: totals.requests ? +((totals.failed / totals.requests) * 100).toFixed(2) : 0 },
    window: {
      requestsPerMinute: minute.length,
      userRequestsPerMinute: minute.filter((o) => !o.automatic).length,
      automaticPerMinute: minute.filter((o) => o.automatic).length,
      failedLastMinute: minute.filter((o) => o.failed).length,
      errorRate5m: recent.length ? +((recent.filter((o) => o.failed).length / recent.length) * 100).toFixed(2) : 0,
      avgMs: lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0,
      p95Ms: Math.round(percentile(lat, 95)),
      samples: lat.length,
    },
    statusCodes: Object.entries(totals.byStatus).map(([code, count]) => ({ code: Number(code), count })).sort((a, b) => b.count - a.count),
    endpoints: [...endpoints.values()].sort((a, b) => b.count - a.count).slice(0, 15).map((e) => ({ method: e.method, path: e.path, count: e.count, automatic: e.automatic, failed: e.failed, avgMs: Math.round(e.totalMs / e.count), lastAt: new Date(e.last).toISOString() })),
    active: { users: users.size, devices: devices.size, windowMinutes: ACTIVE_MS / 60_000, lastActivityAt: observations.length ? new Date(observations[observations.length - 1].t).toISOString() : null },
    series: series.map((b) => ({ ...b, t: new Date(b.t).toISOString() })),
    activity: events.slice(0, 50).map((e) => ({ ...e, at: new Date(e.at).toISOString() })),
    recentErrors: errors.slice(0, 20).map((e) => ({ ...e, at: new Date(e.at).toISOString() })),
  };
}

export function resetForTests() {
  totals.requests = 0;
  totals.failed = 0;
  totals.success = 0;
  totals.automatic = 0;
  totals.byStatus = {};
  observations = [];
  endpoints.clear();
  users.clear();
  devices.clear();
  events = [];
  errors = [];
}
