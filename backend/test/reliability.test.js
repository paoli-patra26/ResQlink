// Restart recovery, per-model 429 cooldown, usage tracking, mandatory human review and visual-field validation.
// Deterministic: fake fetch / fake store / injected clock. No network, no real key, no database.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { config } = await import('../src/config.js');
const { assessWithFreeVisionModels } = await import('../src/agent/vision/assess.js');
const { finalizeAssessment } = await import('../src/agent/vision/finalize.js');
const cooldown = await import('../src/agent/vision/cooldown.js');
const { usageFromAttempts, summariseUsage, usageLogLine } = await import('../src/agent/vision/usage.js');
const { presentAssessment } = await import('../src/agent/vision/view.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const wf = await import('../src/agent/workflow.js');

Object.assign(config, {
  openrouterApiKey: 'test-openrouter-key', anthropicApiKey: '', aiProviderSetting: 'auto', openrouterModel: '',
  openrouterBaseUrl: 'https://openrouter.test/api/v1', visionMinIntervalMs: 0, visionMaxHttpCalls: 5,
  visionModels: ['google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'],
  modelCooldownMs: 600_000, modelCooldownMinMs: 30_000, modelCooldownMaxMs: 3_600_000, visionMaxDeferrals: 2,
  staleProcessingMinutes: 15, recoveryMaxAutoRetries: 1, agentAutoNotify: true,
});
const [G26, G31, NEMO] = config.visionModels;
const T0 = Date.parse('2026-12-01T12:00:00Z');
const MIN = 60_000;
beforeEach(() => cooldown.resetCooldownsForTests());

const NO_FLAGS = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
const OUT = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1,
  image_observations: [{ observation: 'A dog on a pavement', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good', visual_red_flags: { ...NO_FLAGS },
  evidence_comparison: [], evidence_conflicts: [], unknown_information: [],
  incident_summary: 'A dog.', severity: 'medium', urgency_level: 'urgent', urgency_reason: 'Needs checking.',
  medical_attention: 'unsure', confidence_score: 0.8, recommended_assistance: ['animal_rescuer'], missing_information: [],
  requires_human_review: false, ...over,
});
const INC = (over = {}) => ({
  id: 'inc-1', category: 'medical_attention', description: 'Dog near the road.', species: 'Dog', animal_count: 1,
  medical_attention_required: 'Unsure', reported_symptoms: {}, area_locality: 'Begur', latitude: null, longitude: null,
  rescue_status: 'Reported', verification_status: 'Unverified', ...over,
});
const IMG = [{ media_id: 'm1', mime: 'image/jpeg', bytes: 10, dataUrl: 'data:image/jpeg;base64,SECRETIMAGEBYTES' }];

function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.model);
    const r = responses.shift();
    if (!r) throw new Error(`unexpected request to ${body.model}`);
    return { ok: r.status === 200, status: r.status, headers: { get: (h) => (h === 'retry-after' ? r.retryAfter ?? null : null) }, json: async () => r.body };
  };
  fn.calls = calls;
  return fn;
}
const ok = (out = OUT(), model = NEMO) => ({ status: 200, body: { model, choices: [{ message: { content: JSON.stringify(out) }, finish_reason: 'stop' }] } });
const r429 = (retryAfter) => ({ status: 429, retryAfter, body: { error: { code: 429, message: 'Provider returned error' } } });
const assess = (f, now = () => T0) => assessWithFreeVisionModels(INC(), IMG, { fetchImpl: f, backoffMs: 0, now });

// ===========================================================================
// Per-model cooldown after 429
// ===========================================================================
test('429 puts the model in cooldown; the NEXT assessment skips it without sending a request', async () => {
  const first = fakeFetch(r429(), r429(), ok());
  const a = await assess(first);
  assert.deepEqual(first.calls, [G26, G31, NEMO]);
  assert.equal(a.ok, true);
  const second = fakeFetch(ok());
  const b = await assess(second, () => T0 + MIN);
  assert.deepEqual(second.calls, [NEMO], 'both Gemma models skipped: 1 request instead of 3');
  assert.deepEqual(b.attempts.filter((x) => x.kind === 'skipped_cooldown').map((x) => x.model), [G26, G31]);
  assert.equal(b.model, NEMO);
});

test('after the cooldown expires the model is tried again (never disabled permanently); fallback order unchanged', async () => {
  await assess(fakeFetch(r429(), ok(OUT(), G31)));
  const later = fakeFetch(ok(OUT(), G26));
  const r = await assess(later, () => T0 + config.modelCooldownMs + 1);
  assert.deepEqual(later.calls, [G26]);
  assert.equal(r.model, G26);
});

test('Retry-After is used (bounded to min/max); an existing longer cooldown is never shortened', () => {
  cooldown.markRateLimited(G26, { retryAfterMs: 5_000, now: T0 });
  assert.equal(cooldown.cooldownFor(G26, T0 + 29_000) !== null, true, 'clamped up to the 30 s minimum');
  assert.equal(cooldown.cooldownFor(G26, T0 + 31_000), null);
  cooldown.markRateLimited(G31, { now: T0 });
  cooldown.markRateLimited(G31, { retryAfterMs: 40_000, now: T0 + 1000 });
  assert.equal(cooldown.cooldownFor(G31, T0 + 5 * MIN) !== null, true);
});

test('cooldown is logged with model, error type, time and expiry (no key)', () => {
  const lines = [];
  const orig = console.warn;
  console.warn = (l) => lines.push(String(l));
  try { cooldown.markRateLimited(G26, { now: T0 }); } finally { console.warn = orig; }
  assert.match(lines[0], /\[ai-cooldown\] model=google\/gemma-4-26b-a4b-it:free error=rate_limited status=429 at=2026-12-01T12:00:00.000Z cooldown_until=2026-12-01T12:10:00.000Z/);
  assert.ok(!lines[0].includes('test-openrouter-key'));
});

test('all models cooling down → NO request at all, code all_models_cooling_down with earliest retry time', async () => {
  for (const m of config.visionModels) cooldown.markRateLimited(m, { now: T0 });
  const f = fakeFetch();
  const r = await assess(f, () => T0 + MIN);
  assert.equal(f.calls.length, 0);
  assert.equal(r.code, 'all_models_cooling_down');
  assert.equal(r.retry_at, new Date(T0 + config.modelCooldownMs).toISOString());
});

test('cooldown never introduces a paid model and the per-assessment call cap still holds', async () => {
  cooldown.markRateLimited(G26, { now: T0 });
  const f = fakeFetch(r429(), { status: 503, body: { error: { code: 503, message: 'down' } } }, { status: 503, body: { error: { code: 503, message: 'down' } } });
  const saved = config.visionMaxHttpCalls;
  config.visionMaxHttpCalls = 2;
  const r = await assessWithFreeVisionModels(INC(), IMG, { fetchImpl: f, backoffMs: 0, now: () => T0, models: [G26, G31, NEMO] });
  config.visionMaxHttpCalls = saved;
  assert.ok(f.calls.length <= 2);
  assert.ok(f.calls.every((m) => m.endsWith(':free')));
  assert.equal(r.ok, false);
});

test('after a restart, cooldowns are rebuilt from 429s recorded in recent attempt logs', () => {
  const rows = [{ attempts: [
    { model: G26, ok: false, status: 429, at: new Date(T0 - 2 * MIN).toISOString() },
    { model: G31, ok: false, status: 429, at: new Date(T0 - 20 * MIN).toISOString() }, // expired
    { model: NEMO, ok: true, at: new Date(T0 - MIN).toISOString() },
  ] }];
  assert.equal(cooldown.seedCooldownsFromAttempts(rows, T0), 1);
  assert.ok(cooldown.cooldownFor(G26, T0));
  assert.equal(cooldown.cooldownFor(G31, T0), null);
  assert.equal(cooldown.cooldownFor(NEMO, T0), null);
});

// ===========================================================================
// Usage tracking
// ===========================================================================
const ATTEMPTS = [
  { model: G26, ok: false, status: 429, kind: 'rate_limited', at: '2026-12-01T12:00:00.000Z', ms: 500 },
  { model: G31, ok: false, status: 429, kind: 'rate_limited', at: '2026-12-01T12:00:01.000Z', ms: 400 },
  { model: NEMO, ok: true, at: '2026-12-01T12:00:02.000Z', ms: 30_000, finish_reason: 'length' },
  { model: NEMO, ok: true, repair: true, at: '2026-12-01T12:00:32.000Z', ms: 4000 },
];

test('usage per assessment: total calls, per model, 429s, repairs, duration; cooldown skips are not requests', () => {
  const u = usageFromAttempts([{ model: G26, ok: false, kind: 'skipped_cooldown' }, ...ATTEMPTS], { startedAt: '2026-12-01T12:00:00.000Z', completedAt: '2026-12-01T12:00:40.000Z' });
  assert.equal(u.total_calls, 4);
  assert.equal(u.rate_limited_429, 2);
  assert.equal(u.repair_requests, 1);
  assert.equal(u.successful_calls, 2);
  assert.deepEqual(u.calls_per_model[NEMO], { calls: 2, successful: 2, failed: 0, rate_limited_429: 0, repairs: 1 });
  assert.deepEqual(u.skipped_for_cooldown, [G26]);
  assert.equal(u.duration_ms, 40_000);
});

test('usage summary across assessments: completed/failed counts, totals per model, explicit quota caveat', () => {
  const s = summariseUsage([
    { id: 'a1', incident_id: 'i1', status: 'completed', model: NEMO, attempts: ATTEMPTS, started_at: '2026-12-01T12:00:00Z', completed_at: '2026-12-01T12:00:40Z' },
    { id: 'a2', incident_id: 'i2', status: 'failed', model: G31, attempts: ATTEMPTS.slice(0, 2) },
    { id: 'a3', incident_id: 'i3', status: 'succeeded', model: NEMO, attempts: [ATTEMPTS[2]] },
  ]);
  assert.deepEqual([s.assessments, s.completed, s.failed], [3, 2, 1]);
  assert.equal(s.total_calls, 4 + 2 + 1);
  assert.equal(s.rate_limited_429, 4);
  assert.equal(s.calls_per_model[NEMO].calls, 3);
  assert.equal(s.average_calls_per_completed, 2.5);
  assert.match(s.note, /not confirmed/);
  assert.equal(s.per_assessment[1].model_used, null, 'a failed run has no "model used"');
});

test('usage log line: ids, result, calls per model, 429s — never the key or image data', () => {
  const line = usageLogLine({ incidentId: 'inc-1', assessmentId: 'as-1', status: 'completed', model: NEMO, usage: usageFromAttempts(ATTEMPTS) });
  assert.match(line, /incident=inc-1 assessment=as-1 result=completed .* calls=4 .*429=2 repairs=1/);
  assert.ok(!/sk-or|test-openrouter-key|base64|data:image/.test(line));
});

test('operators see usage + attempt log; the public/reporter view does not', () => {
  const row = { id: 'x', status: 'completed', model: NEMO, attempts: ATTEMPTS, output: finalizeAssessment(OUT(), INC(), { images: IMG, modelId: NEMO }), started_at: '2026-12-01T12:00:00Z', completed_at: '2026-12-01T12:00:40Z', created_at: 't' };
  const op = presentAssessment(row, INC(), { operatorView: true });
  assert.equal(op.usage.total_calls, 4);
  assert.equal(op.attempts.length, 4);
  assert.equal(op.attempts[0].status, 429);
  const pub = presentAssessment(row, INC());
  assert.equal(pub.usage, undefined);
  assert.equal(pub.attempts, undefined);
});

test('usage endpoint is admin-only', async () => {
  await assert.rejects(wf.getAiUsage({ userId: 'u', role: 'user' }, {}), /admin/i);
  await assert.rejects(wf.getAiUsage({ userId: 'r', role: 'rescuer', isVerifiedRescuer: true }, {}), /admin/i);
});

// ===========================================================================
// Human review: high / critical / uncertain always reviewed; severity never lowered
// ===========================================================================
test('HIGH severity with no visual signs and confidence 0.9 → human review required, still high', () => {
  const r = finalizeAssessment(OUT({ severity: 'high', urgency_level: 'urgent', confidence_score: 0.9 }), INC(), { images: IMG, modelId: NEMO });
  assert.deepEqual([r.severity, r.urgency_level, r.requires_human_review], ['high', 'urgent', true]);
});

test('CRITICAL and uncertain urgency → human review; medium/urgent with good evidence may skip it', () => {
  assert.equal(finalizeAssessment(OUT({ severity: 'critical', urgency_level: 'immediate', confidence_score: 0.95 }), INC(), { images: IMG, modelId: NEMO }).requires_human_review, true);
  assert.equal(finalizeAssessment(OUT({ severity: 'medium', urgency_level: 'uncertain', confidence_score: 0.95 }), INC(), { images: IMG, modelId: NEMO }).requires_human_review, true);
  // Pilot policy: medium cases go to the ROUTINE review queue (not urgent).
  const med = finalizeAssessment(OUT({ severity: 'medium', urgency_level: 'urgent', confidence_score: 0.9 }), INC(), { images: IMG, modelId: NEMO });
  assert.deepEqual([med.requires_human_review, med.review_queue], [true, 'routine']);
});

test('the assessment never carries verification / rescue decisions (those stay admin-confirmed only)', () => {
  const r = finalizeAssessment(OUT({ severity: 'critical', urgency_level: 'immediate' }), INC(), { images: IMG, modelId: NEMO });
  for (const k of ['verification_status', 'rescue_status', 'verified', 'rescued', 'assigned_rescuer_id']) assert.equal(k in r, false, k);
  const view = presentAssessment({ id: 'x', status: 'completed', output: r, created_at: 't' }, INC());
  assert.deepEqual(view.admin_confirmed, { verification_status: 'Unverified', verified_at: null, rescue_status: 'Reported' });
  assert.match(view.label, /not a veterinary diagnosis and not admin-verified/);
});

// ===========================================================================
// Structured visual fields from a real-model-like response
// ===========================================================================
const withoutFlag = (k) => { const f = { ...NO_FLAGS }; delete f[k]; return f; };

test('missing visual flag → repair request WITH the original text + image; still missing → failed (never defaulted)', async () => {
  const bad = OUT({ visual_red_flags: withoutFlag('entrapment') });
  const f = fakeFetch(ok(bad), ok(bad));
  const bodies = [];
  const wrapped = async (url, init) => { bodies.push(JSON.parse(init.body)); return f(url, init); };
  const r = await assessWithFreeVisionModels(INC(), IMG, { fetchImpl: wrapped, backoffMs: 0, now: () => T0, models: [NEMO] });
  assert.deepEqual([r.ok, r.code], [false, 'invalid_output']);
  assert.match(r.reason, /visual_red_flags\.entrapment/);
  const repair = bodies[1].messages;
  assert.deepEqual(repair.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(repair[0].content.at(-1).type, 'image_url', 'image re-sent with the repair');
  assert.match(repair[0].content[0].text, /<report>/, 'report re-sent with the repair');
});

test('invalid flag value or image_quality → invalid; a repaired valid reply is accepted', async () => {
  const f = fakeFetch(ok(OUT({ visual_red_flags: { ...NO_FLAGS, entrapment: 'maybe' } })), ok(OUT()));
  const r = await assessWithFreeVisionModels(INC(), IMG, { fetchImpl: f, backoffMs: 0, now: () => T0, models: [NEMO] });
  assert.equal(r.ok, true);
  assert.equal(r.attempts.filter((a) => a.repair).length, 1);
});

test('an invalid response can never become a (low-severity) assessment: workflow marks it failed, no severity saved', async () => {
  const store = fakeStore();
  wf.setAgentDepsForTests({
    store, getIncident: async () => INC(), loadImages: async () => ({ images: IMG, skipped: [] }),
    assessVision: async () => ({ ok: false, code: 'invalid_output', reason: 'Model output failed validation', attempts: [{ model: NEMO, ok: true }, { model: NEMO, ok: true, repair: true }] }),
    connectMcp: async () => { throw new Error('coordination must not run'); }, audit: async () => {}, log: () => {}, now: () => T0, afterAssessment: async () => {},
  });
  const q = await wf.queueAssessment('inc-1');
  await wf.drainAgentQueue();
  const row = store.rows.get(q.assessment_id);
  assert.equal(row.status, 'failed');
  assert.equal(row.severity, undefined);
  assert.equal(row.coordination_status, 'skipped');
});

test('cannot_determine never raises severity but blocks a LOW result', () => {
  const r = finalizeAssessment(OUT({ severity: 'low', urgency_level: 'routine', medical_attention: 'no', confidence_score: 0.9, visual_red_flags: { ...NO_FLAGS, unable_to_stand: 'cannot_determine' } }), INC({ medical_attention_required: 'No' }), { images: IMG, modelId: NEMO });
  assert.deepEqual([r.severity, r.urgency_level], ['unclear', 'uncertain']);
  assert.ok(r.safety_adjustments.some((s) => /could not be determined \(unable to stand\)/.test(s)));
});

test('contradictory flags (heavy bleeding without bleeding; exposed bone without open wound) → conflict + review, floor kept', () => {
  const r = finalizeAssessment(OUT({ visual_red_flags: { ...NO_FLAGS, heavy_bleeding: 'present', exposed_bone_or_open_fracture: 'present', open_wound: 'cannot_determine' } }), INC(), { images: IMG, modelId: NEMO });
  assert.equal(r.severity, 'critical');
  assert.equal(r.requires_human_review, true);
  assert.equal(r.evidence_conflicts.filter((c) => /AI visual flags are inconsistent/.test(c)).length, 2);
});

// ===========================================================================
// Restart recovery
// ===========================================================================
function fakeStore() {
  const rows = new Map();
  let n = 0;
  const active = (inc) => [...rows.values()].some((r) => r.incident_id === inc && ['pending', 'processing'].includes(r.status));
  return {
    rows,
    add(row) { rows.set(row.id, row); return row; },
    async insertPending(incidentId, { requestedBy = null } = {}) {
      if (active(incidentId)) return { conflict: true };
      const row = { id: `new${++n}`, incident_id: incidentId, status: 'pending', requested_by: requestedBy };
      rows.set(row.id, row);
      return { row };
    },
    async claim(id) { const r = rows.get(id); if (!r || r.status !== 'pending') return null; r.status = 'processing'; r.started_at = new Date(T0).toISOString(); return { ...r }; },
    async update(id, patch) { Object.assign(rows.get(id), patch); return { id }; },
    async latest(i) { return [...rows.values()].filter((r) => r.incident_id === i).at(-1) ?? null; },
    async mediaIds() { return []; },
    async pendingRows() { return [...rows.values()].filter((r) => r.status === 'pending').map(({ id, incident_id }) => ({ id, incident_id })); },
    async findStaleProcessing(cutoffIso) {
      return [...rows.values()].filter((r) => r.status === 'processing' && Date.parse(r.started_at ?? r.updated_at) < Date.parse(cutoffIso));
    },
    async markInterrupted(id, error) { const r = rows.get(id); if (!r || r.status !== 'processing') return null; Object.assign(r, { status: 'failed', error, coordination_status: 'skipped' }); return r; },
    async countInterrupted(i) { return [...rows.values()].filter((r) => r.incident_id === i && r.status === 'failed' && /^Interrupted/.test(r.error ?? '')).length; },
    async usageRows() { return [...rows.values()]; },
  };
}
function setupRecovery({ store, getIncident = async (id) => INC({ id }), assessResult } = {}) {
  let modelCalls = 0;
  wf.setAgentDepsForTests({
    store, getIncident, loadImages: async () => ({ images: IMG, skipped: [] }),
    assessVision: async () => { modelCalls += 1; return assessResult ?? { ok: true, output: OUT(), model: NEMO, attempts: [{ model: NEMO, ok: true }] }; },
    connectMcp: async () => ({ mcp: { listTools: async () => ({ tools: [] }), callTool: async () => ({ structuredContent: {} }) }, close: async () => {} }),
    coordinate: async () => ({ summary: 'ok', complete: true }), audit: async () => {}, log: () => {}, now: () => T0,
    afterAssessment: async () => {},
  });
  return { calls: () => modelCalls };
}
const ago = (m) => new Date(T0 - m * MIN).toISOString();

test('RESTART: a row stuck in processing for 40 min → failed "Interrupted", history kept, ONE automatic retry through the queue', async () => {
  const store = fakeStore();
  store.add({ id: 'old-done', incident_id: 'inc-1', status: 'completed' });
  store.add({ id: 'stuck', incident_id: 'inc-1', status: 'processing', started_at: ago(40) });
  const h = setupRecovery({ store });
  const r = await wf.recoverAssessments({ seedCooldowns: false });
  await wf.drainAgentQueue();
  assert.deepEqual([r.interrupted, r.retried], [1, 1]);
  assert.equal(store.rows.get('stuck').status, 'failed');
  assert.match(store.rows.get('stuck').error, /^Interrupted: still "processing" after 15 minutes/);
  assert.equal(store.rows.get('old-done').status, 'completed', 'history preserved');
  const retry = [...store.rows.values()].find((x) => x.id.startsWith('new'));
  assert.equal(retry.status, 'completed');
  assert.equal(h.calls(), 1);
});

test('RESTART: a row processing for only 5 min is NOT recovered (it may still be running)', async () => {
  const store = fakeStore();
  store.add({ id: 'recent', incident_id: 'inc-2', status: 'processing', started_at: ago(5) });
  const h = setupRecovery({ store });
  const r = await wf.recoverAssessments({ seedCooldowns: false });
  await wf.drainAgentQueue();
  assert.equal(r.interrupted, 0);
  assert.equal(store.rows.get('recent').status, 'processing');
  assert.equal(h.calls(), 0);
});

test('RESTART: a row with no start time but untouched for 30 min is also recovered', async () => {
  const store = fakeStore();
  store.add({ id: 'nostart', incident_id: 'inc-3', status: 'processing', started_at: null, updated_at: ago(30) });
  setupRecovery({ store });
  const r = await wf.recoverAssessments({ seedCooldowns: false });
  await wf.drainAgentQueue();
  assert.equal(r.interrupted, 1);
});

test('RECOVERY duplicate prevention: running recovery twice (startup + sweep) interrupts once and retries once', async () => {
  const store = fakeStore();
  store.add({ id: 'stuck', incident_id: 'inc-4', status: 'processing', started_at: ago(60) });
  const h = setupRecovery({ store, assessResult: { ok: false, code: 'unavailable', reason: 'down', attempts: [] } });
  const [a, b] = await Promise.all([wf.recoverAssessments({ seedCooldowns: false }), wf.recoverAssessments({ seedCooldowns: false })]);
  await wf.drainAgentQueue();
  assert.equal(a.interrupted + b.interrupted, 1);
  assert.equal(a.retried + b.retried, 1);
  assert.equal([...store.rows.values()].filter((r) => r.incident_id === 'inc-4').length, 2, 'stuck row + exactly one retry');
  assert.equal(h.calls(), 1);
});

test('RECOVERY: never a second active row — if the incident already has an active assessment, no retry is queued', async () => {
  const store = fakeStore();
  store.add({ id: 'stuck', incident_id: 'inc-5', status: 'processing', started_at: ago(60) });
  store.insertPending = async () => ({ conflict: true }); // DB unique index says: already active
  setupRecovery({ store });
  const r = await wf.recoverAssessments({ requeuePending: false, seedCooldowns: false });
  assert.equal(r.retried, 0);
  assert.equal(r.not_retried[0].reason, 'another assessment is already active');
});

test('RECOVERY: retries are bounded — an incident already interrupted before gets no further automatic retry', async () => {
  const store = fakeStore();
  store.add({ id: 'earlier', incident_id: 'inc-6', status: 'failed', error: 'Interrupted: earlier' });
  store.add({ id: 'stuck', incident_id: 'inc-6', status: 'processing', started_at: ago(60) });
  const h = setupRecovery({ store });
  const r = await wf.recoverAssessments({ seedCooldowns: false });
  await wf.drainAgentQueue();
  assert.equal(r.retried, 0);
  assert.equal(r.not_retried[0].reason, 'automatic retry limit reached');
  assert.equal(h.calls(), 0);
});

test('RECOVERY: incident unavailable → stuck row failed, no retry, no model call', async () => {
  const store = fakeStore();
  store.add({ id: 'stuck', incident_id: 'gone', status: 'processing', started_at: ago(60) });
  const h = setupRecovery({ store, getIncident: async () => { throw new Error('Incident not found'); } });
  const r = await wf.recoverAssessments({ seedCooldowns: false });
  await wf.drainAgentQueue();
  assert.equal(store.rows.get('stuck').status, 'failed');
  assert.equal(r.not_retried[0].reason, 'incident unavailable');
  assert.equal(h.calls(), 0);
});

test('RECOVERY: media unavailable on the retry → text-only assessment, incident preserved', async () => {
  const store = fakeStore();
  store.add({ id: 'stuck', incident_id: 'inc-7', status: 'processing', started_at: ago(60) });
  setupRecovery({ store });
  wf.setAgentDepsForTests({ loadImages: async () => { throw new Error('storage down'); } });
  await wf.recoverAssessments({ seedCooldowns: false });
  await wf.drainAgentQueue();
  const retry = [...store.rows.values()].find((x) => x.incident_id === 'inc-7' && x.id !== 'stuck');
  assert.equal(retry.status, 'completed');
  assert.equal(retry.assessment_mode, 'text_only');
});

test('RESTART: pending rows are re-queued and processed exactly once even if recovery runs twice', async () => {
  const store = fakeStore();
  store.add({ id: 'p1', incident_id: 'inc-8', status: 'pending' });
  const h = setupRecovery({ store });
  await wf.recoverAssessments({ seedCooldowns: false });
  await wf.recoverAssessments({ seedCooldowns: false });
  await wf.drainAgentQueue();
  assert.equal(store.rows.get('p1').status, 'completed');
  assert.equal(h.calls(), 1);
});

test('ALL MODELS COOLING DOWN: assessment is deferred (back to pending, re-queued later), bounded, then failed', async () => {
  const store = fakeStore();
  const scheduled = [];
  const cooling = { ok: false, code: 'all_models_cooling_down', reason: 'All free models are cooling down', retry_at: new Date(T0 + 5 * MIN).toISOString(), attempts: [{ model: NEMO, ok: false, kind: 'skipped_cooldown' }] };
  setupRecovery({ store, assessResult: cooling });
  wf.setAgentDepsForTests({ schedule: (fn, ms) => scheduled.push({ fn, ms }) });
  const q = await wf.queueAssessment('inc-9');
  await wf.drainAgentQueue();
  assert.equal(store.rows.get(q.assessment_id).status, 'pending');
  assert.match(store.rows.get(q.assessment_id).error, /^Deferred 1\/2/);
  assert.equal(scheduled[0].ms, 5 * MIN);
  scheduled.shift().fn(); await wf.drainAgentQueue();   // deferral 2
  scheduled.shift().fn(); await wf.drainAgentQueue();   // over the limit → failed
  assert.equal(store.rows.get(q.assessment_id).status, 'failed');
  assert.equal(scheduled.length, 0, 'no endless retries');
});

test('ALL MODELS BUSY OR SLOW (seen live 2026-12-28): retried a minute later instead of failing for good', async () => {
  const store = fakeStore(); // shared, so every assessment has its own id
  for (const code of ['timeout', 'rate_limited', 'unavailable', 'network']) {
    const scheduled = [];
    setupRecovery({ store, assessResult: { ok: false, code, reason: code, attempts: [{ model: NEMO, ok: false, kind: code }] } });
    wf.setAgentDepsForTests({ schedule: (fn, ms) => scheduled.push({ fn, ms }) });
    const q = await wf.queueAssessment(`inc-${code}`);
    await wf.drainAgentQueue();
    assert.equal(store.rows.get(q.assessment_id).status, 'pending', code);
    assert.equal(scheduled[0].ms, 60_000);
  }
});
