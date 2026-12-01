import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { checkLimit } from '../src/lib/toolLimiter.js';
import { concurrencyGuard } from '../src/middleware/rateLimit.js';
import { cleanText } from '../src/lib/validate.js';
import { createMcpKey, setUserRole } from '../src/services/admin.js';
import { verifyIncident } from '../src/services/incidents.js';
import { acceptAssignment, acceptIncident } from '../src/services/assignments.js';
import { uploadImage } from '../src/services/uploads.js';

const NORMAL_USER = { userId: '11111111-1111-4111-8111-111111111111', role: 'user', channel: 'api', aal: 'aal1', isVerifiedRescuer: false, rescuer: null };
const UNVERIFIED_RESCUER = { userId: '22222222-2222-4222-8222-222222222222', role: 'rescuer', channel: 'api', aal: 'aal1', isVerifiedRescuer: false, rescuer: { id: 'aaaa1111-1111-4111-8111-111111111111', verification_status: 'Pending', is_active: true } };
const ADMIN_NO_MFA = { userId: '33333333-3333-4333-8333-333333333333', role: 'admin', channel: 'api', aal: 'aal1', isVerifiedRescuer: false, rescuer: null };

test('1 & 3: normal user cannot call admin role change (403)', async () => {
  await assert.rejects(
    () => setUserRole(NORMAL_USER, NORMAL_USER.userId, { role: 'admin' }),
    (e) => e.status === 403 && e.code === 'FORBIDDEN',
  );
});

test('2: normal user cannot verify an incident (403)', async () => {
  await assert.rejects(
    () => verifyIncident(NORMAL_USER, '44444444-4444-4444-8444-444444444444', { verification_status: 'Verified' }),
    (e) => e.status === 403 && e.code === 'FORBIDDEN',
  );
});

test('5: unverified rescuer cannot accept an assignment (403)', async () => {
  await assert.rejects(
    () => acceptAssignment(UNVERIFIED_RESCUER, '55555555-5555-4555-8555-555555555555'),
    (e) => e.status === 403 && e.code === 'FORBIDDEN',
  );
});

test('admin without MFA (aal1) cannot create an MCP API key when REQUIRE_ADMIN_MFA=true', async () => {
  const prev = config.requireAdminMfa;
  config.requireAdminMfa = true;
  try {
    await assert.rejects(
      () => createMcpKey(ADMIN_NO_MFA, { label: 'test-key' }),
      (e) => e.status === 403 && e.code === 'FORBIDDEN',
    );
  } finally {
    config.requireAdminMfa = prev;
  }
});

test('7: unauthenticated /mcp request is rejected with 401 JSON-RPC error', async () => {
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
    });
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, -32001);
  } finally {
    server.close();
  }
});

test('9: malicious file upload (HTML/SVG disguised as image) is rejected by magic-byte check', async () => {
  const fakeImg = { buffer: Buffer.from('<html><script>alert(1)</script></html>', 'utf8'), originalname: 'evil.jpg', mimetype: 'image/jpeg' };
  await assert.rejects(
    () => uploadImage(NORMAL_USER, fakeImg, { purpose: 'incident' }),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR',
  );
});

test('10: oversized file upload is rejected', async () => {
  const bigBuf = Buffer.alloc(config.maxUploadBytes + 1024, 0xff);
  await assert.rejects(
    () => uploadImage(NORMAL_USER, { buffer: bigBuf }, { purpose: 'incident' }),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR',
  );
});

test('upload rejects invalid purpose (path traversal / unexpected folder)', async () => {
  const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  await assert.rejects(
    () => uploadImage(NORMAL_USER, { buffer: buf }, { purpose: '../../etc' }),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR',
  );
});

test('12: cleanText strips XSS angle brackets and control characters', () => {
  const cleaned = cleanText('Help!\u0000 <script>alert(1)</script> injured dog');
  assert.equal(cleaned.includes('<'), false);
  assert.equal(cleaned.includes('>'), false);
  assert.equal(cleaned.includes('\u0000'), false);
});

test('17: MCP tool limiter enforces quota and returns 429', () => {
  const key = `test-limit-${Date.now()}`;
  checkLimit(key, 2, 60_000);
  checkLimit(key, 2, 60_000);
  assert.throws(
    () => checkLimit(key, 2, 60_000),
    (e) => e.status === 429 && e.code === 'RATE_LIMITED',
  );
});

test('16 & DDoS: concurrencyGuard rejects excess simultaneous requests with 503', async () => {
  const guard = concurrencyGuard(1);
  let releaseFirst;
  const firstDone = new Promise((r) => { releaseFirst = r; });

  const mkRes = () => {
    const listeners = {};
    return {
      statusCode: 200,
      body: null,
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
      on(ev, fn) { listeners[ev] = fn; },
      emit(ev) { listeners[ev]?.(); },
    };
  };

  const res1 = mkRes();
  let next1Called = false;
  guard({}, res1, () => { next1Called = true; });
  assert.equal(next1Called, true);

  const res2 = mkRes();
  let next2Called = false;
  guard({}, res2, () => { next2Called = true; });
  assert.equal(next2Called, false);
  assert.equal(res2.statusCode, 503);
  assert.equal(res2.body.error.code, 'SERVICE_BUSY');

  res1.emit('finish');
  releaseFirst();
  await firstDone;

  const res3 = mkRes();
  let next3Called = false;
  guard({}, res3, () => { next3Called = true; });
  assert.equal(next3Called, true);
});

test('HTTP malformed JSON body returns structured 400 without stack trace', async () => {
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.equal(JSON.stringify(body).includes('node_modules'), false);
  } finally {
    server.close();
  }
});

test('HTTP /api/health returns security headers (helmet, no x-powered-by)', async () => {
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  } finally {
    server.close();
  }
});

test('acceptIncident rejects unverified rescuer and normal user (403)', async () => {
  await assert.rejects(
    () => acceptIncident(UNVERIFIED_RESCUER, '55555555-5555-4555-8555-555555555555'),
    (e) => e.status === 403 && e.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => acceptIncident(NORMAL_USER, '55555555-5555-4555-8555-555555555555'),
    (e) => e.status === 403 && e.code === 'FORBIDDEN',
  );
});
