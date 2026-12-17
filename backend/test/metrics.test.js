import test from 'node:test';
import assert from 'node:assert/strict';
import { record, snapshot, resetForTests, normalizePath } from '../src/lib/metrics.js';
import { requireAdminRoute } from '../src/middleware/auth.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { setDbForTests } from '../src/supabase.js';

test('metrics: totals, error rate, average and p95 come from recorded observations', () => {
  resetForTests();
  const now = Date.now();
  for (let i = 1; i <= 20; i++) record({ method: 'GET', url: '/api/incidents', status: i <= 2 ? 500 : 200, ms: i, at: now - 1000 });
  const s = snapshot(now);
  assert.equal(s.totals.requests, 20);
  assert.equal(s.totals.failed, 2);
  assert.equal(s.totals.success, 18);
  assert.equal(s.totals.errorRate, 10);
  assert.equal(s.window.avgMs, 11);
  assert.equal(s.window.p95Ms, 19);
  assert.equal(s.window.requestsPerMinute, 20);
  assert.deepEqual(s.statusCodes.find((c) => c.code === 500), { code: 500, count: 2 });
});

test('metrics: requests per minute only counts the last 60 seconds', () => {
  resetForTests();
  const now = Date.now();
  record({ method: 'GET', url: '/api/facilities', status: 200, ms: 5, at: now - 120_000 });
  record({ method: 'GET', url: '/api/facilities', status: 200, ms: 5, at: now - 10_000 });
  const s = snapshot(now);
  assert.equal(s.totals.requests, 2);
  assert.equal(s.window.requestsPerMinute, 1);
});

test('metrics: dashboard polling is not counted as application traffic', () => {
  resetForTests();
  record({ method: 'GET', url: '/api/admin/metrics?x=1', status: 200, ms: 3 });
  assert.equal(snapshot().totals.requests, 0);
});

test('metrics: active users are unique, hashed and expire after five minutes', () => {
  resetForTests();
  const now = Date.now();
  const uid = '11111111-1111-4111-8111-111111111111';
  record({ method: 'GET', url: '/api/me', status: 200, ms: 4, userId: uid, role: 'user', userAgent: 'A', at: now - 1000 });
  record({ method: 'GET', url: '/api/me', status: 200, ms: 4, userId: uid, role: 'user', userAgent: 'B', at: now - 900 });
  record({ method: 'GET', url: '/api/me', status: 200, ms: 4, userId: '22222222-2222-4222-8222-222222222222', role: 'rescuer', userAgent: 'A', at: now - 6 * 60_000 });
  const s = snapshot(now);
  assert.equal(s.active.users, 1);
  assert.equal(s.active.devices, 2);
  assert.ok(!JSON.stringify(s).includes(uid));
});

test('metrics: real actions become activity events and ids are normalised', () => {
  resetForTests();
  record({ method: 'POST', url: '/api/incidents', status: 201, ms: 40, userId: 'u', role: 'user' });
  record({ method: 'POST', url: '/api/incidents/4dcc8c56-03c3-4399-a0d5-8eb64259a856/accept', status: 200, ms: 30, userId: 'r', role: 'rescuer' });
  record({ method: 'GET', url: '/api/incidents/4dcc8c56-03c3-4399-a0d5-8eb64259a856', status: 404, ms: 9 });
  const types = snapshot().activity.map((e) => e.type);
  assert.deepEqual(types, ['api_error', 'case_accepted', 'report_created']);
  assert.equal(normalizePath('/api/incidents/4dcc8c56-03c3-4399-a0d5-8eb64259a856?x=1'), '/api/incidents/:id');
});

test('metrics: automatic refreshes stay in totals, failures and latency but are split from user traffic', () => {
  resetForTests();
  const now = Date.now();
  record({ method: 'GET', url: '/api/incidents/4dcc8c56-03c3-4399-a0d5-8eb64259a856', status: 200, ms: 10, userId: 'u', at: now - 1000 });
  record({ method: 'GET', url: '/api/incidents/4dcc8c56-03c3-4399-a0d5-8eb64259a856', status: 200, ms: 30, userId: 'u', automatic: true, at: now - 900 });
  record({ method: 'GET', url: '/api/me/notifications', status: 503, ms: 50, userId: 'u', automatic: true, at: now - 800 });
  const s = snapshot(now);
  assert.equal(s.totals.requests, 3);
  assert.equal(s.totals.user, 1);
  assert.equal(s.totals.automatic, 2);
  assert.equal(s.totals.failed, 1);
  assert.equal(s.window.requestsPerMinute, 3);
  assert.equal(s.window.userRequestsPerMinute, 1);
  assert.equal(s.window.automaticPerMinute, 2);
  assert.equal(s.window.avgMs, 30);
  assert.equal(s.series.reduce((a, b) => a + b.automatic, 0), 2);
  assert.deepEqual(s.endpoints.find((e) => e.path === '/api/incidents/:id'), { ...s.endpoints.find((e) => e.path === '/api/incidents/:id'), count: 2, automatic: 1 });
  assert.deepEqual(s.activity.map((e) => e.type), ['api_error', 'incident_viewed']);
  assert.equal(s.recentErrors[0].automatic, true);
});

function runGuard(actor) {
  return new Promise((resolve) => requireAdminRoute({ actor, originalUrl: '/api/admin/metrics' }, {}, (err) => resolve(err ?? null)));
}

test('metrics endpoint guard: only an admin with an aal2 session passes', async () => {
  assert.equal((await runGuard({ userId: null, role: 'anonymous' })).status, 401);
  assert.equal((await runGuard({ userId: 'a', role: 'user', aal: 'aal1' })).status, 403);
  assert.equal((await runGuard({ userId: 'b', role: 'rescuer', aal: 'aal2', isVerifiedRescuer: true })).status, 403);
  const mfaRequired = await runGuard({ userId: 'c', role: 'admin', aal: 'aal1' });
  if (config.requireAdminMfa) assert.equal(mfaRequired.status, 403);
  assert.equal(await runGuard({ userId: 'd', role: 'admin', aal: 'aal2' }), null);
});

test('metrics: real HTTP requests through the app are measured; the metrics endpoint is protected', async () => {
  resetForTests();
  // Fake Supabase: the bad token is rejected by getUser (no network, no real project needed).
  setDbForTests({
    auth: { getUser: async () => ({ data: { user: null }, error: { message: 'invalid token' } }) },
    from: () => ({ insert: async () => ({ error: null }), select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  });
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
    assert.equal((await fetch(`${base}/api/no-such-route`)).status, 404);
    assert.equal((await fetch(`${base}/api/health`, { headers: { 'X-ResQLink-Trigger': 'auto' } })).status, 200);
    assert.equal((await fetch(`${base}/api/health?_trigger=auto`)).status, 200);
    assert.equal((await fetch(`${base}/api/admin/metrics`)).status, 401);
    assert.equal((await fetch(`${base}/api/admin/metrics`, { headers: { Authorization: 'Bearer not-a-real-token' } })).status, 401);
    await new Promise((r) => setTimeout(r, 50));
    const s = snapshot();
    assert.equal(s.totals.requests, 4);
    assert.equal(s.totals.automatic, 2);
    assert.equal(s.totals.failed, 1);
    assert.ok(s.window.avgMs >= 0 && s.window.samples === 4);
    assert.ok(s.endpoints.some((e) => e.path === '/api/health' && e.count === 3 && e.automatic === 2));
  } finally {
    server.close();
  }
});
