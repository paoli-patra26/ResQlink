// Multimodal assessment, fallback, safety rules, rescuer summary and lifecycle.
// Deterministic: fake fetch for OpenRouter, fake store/MCP for the workflow. No network, no real key, no DB.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { config } = await import('../src/config.js');
const { assessWithFreeVisionModels, validate } = await import('../src/agent/vision/assess.js');
const { finalizeAssessment, buildRescuerSummary, notificationMessage } = await import('../src/agent/vision/finalize.js');
const { buildVisionPrompt, reportForVision } = await import('../src/agent/vision/prompt.js');
const { photoConsentAllows, loadIncidentImages } = await import('../src/agent/vision/images.js');
const { presentAssessment } = await import('../src/agent/vision/view.js');
const { inputHash } = await import('../src/agent/vision/store.js');
const wf = await import('../src/agent/workflow.js');
const { resetCooldownsForTests } = await import('../src/agent/vision/cooldown.js');
// Cooldowns are process-wide; isolate tests from each other's 429s.
beforeEach(() => resetCooldownsForTests());

// Test-only settings (each test file runs in its own process).
Object.assign(config, {
  openrouterApiKey: 'test-openrouter-key', anthropicApiKey: '', aiProviderSetting: 'auto', openrouterModel: '',
  openrouterBaseUrl: 'https://openrouter.test/api/v1', visionMinIntervalMs: 0, visionMaxHttpCalls: 5,
  visionModels: ['google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'],
  agentAutoNotify: true, requireAdminMfa: true,
});
const [PRIMARY, FB1, FB2] = config.visionModels;

const IMG = (n = 1) => Array.from({ length: n }, (_, i) => ({ media_id: `m${i + 1}`, mime: 'image/jpeg', bytes: 10, dataUrl: `data:image/jpeg;base64,IMG${i + 1}` }));
const INC = (over = {}) => ({
  id: '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d', category: 'medical_attention', incident_subtype: null,
  description: 'Dog lying by the road near the bus stop, cannot get up.', species: 'Dog', animal_count: 1,
  medical_attention_required: 'Yes', injury_or_condition: 'Back leg looks injured', age_group: null,
  reported_symptoms: { difficulty_walking: 'yes', visible_bleeding: 'yes' }, someone_helping: 'no',
  area_locality: 'Begur', latitude: 12.87, longitude: 77.62, location_text: '12 Private Road, house 4',
  reporter_id: 'secret-reporter-uuid', rescue_status: 'Reported', verification_status: 'Unverified', ...over,
});
const NO_FLAGS = Object.fromEntries(['heavy_bleeding', 'visible_bleeding', 'open_wound', 'exposed_bone_or_open_fracture', 'abnormal_limb_position', 'entrapment', 'unresponsive_appearance', 'unable_to_stand', 'immediate_environmental_hazard'].map((k) => [k, 'not_visible']));
const OUT = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1,
  image_observations: [{ observation: 'A brown dog lying on its side on a roadside', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good',
  visual_red_flags: { ...NO_FLAGS },
  evidence_comparison: [
    { item: 'difficulty_walking', reporter_says: 'yes', image_shows: 'consistent', note: 'Lying down, not standing.' },
    { item: 'visible_bleeding', reporter_says: 'yes', image_shows: 'not_visible', note: 'No blood visible at this resolution.' },
  ],
  evidence_conflicts: [], unknown_information: ['whether the dog can bear weight'],
  incident_summary: 'A dog reported unable to stand.', severity: 'high', urgency_level: 'urgent',
  urgency_reason: 'Reported unable to stand with possible injury.', medical_attention: 'yes', confidence_score: 0.7,
  recommended_assistance: ['medical_rescuer', 'veterinary_clinic', 'transport'], missing_information: [], requires_human_review: false,
  ...over,
});

function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const r = responses.shift();
    if (!r) throw new Error('unexpected extra call');
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: () => null }, json: async () => r.body };
  };
  fn.calls = calls;
  return fn;
}
const ok = (content, model = PRIMARY) => ({ status: 200, body: { model, choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) }, finish_reason: 'stop' }], usage: { cost: 0 } } });
const err = (status, message = 'error') => ({ status, body: { error: { code: status, message } } });
const timeoutErr = () => Object.assign(new Error('timeout'), { name: 'TimeoutError' });
const run = (inc, images, f) => assessWithFreeVisionModels(inc, images, { fetchImpl: f, backoffMs: 0 });

// ---------------------------------------------------------------------------
// Request format (image actually sent)
// ---------------------------------------------------------------------------
test('8 + request: ONE user message, text first then every image as image_url data URL; free model; no reporter identity or address', async () => {
  const f = fakeFetch(ok(OUT()));
  const r = await run(INC(), IMG(2), f);
  assert.equal(r.ok, true);
  const { body, init, url } = f.calls[0];
  assert.equal(url, 'https://openrouter.test/api/v1/chat/completions');
  assert.equal(body.model, PRIMARY);
  assert.equal(body.messages.length, 1);
  assert.equal(body.messages[0].role, 'user');
  const parts = body.messages[0].content;
  assert.deepEqual(parts.map((p) => p.type), ['text', 'image_url', 'image_url']);
  assert.equal(parts[1].image_url.url, 'data:image/jpeg;base64,IMG1');
  assert.equal(parts[2].image_url.url, 'data:image/jpeg;base64,IMG2');
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.equal(body.provider.data_collection, 'allow');
  assert.ok(!init.body.includes('secret-reporter-uuid') && !init.body.includes('Private Road'), 'no reporter id or street address sent');
  assert.equal(init.headers.Authorization, 'Bearer test-openrouter-key');
});

test('nemotron (no response_format support) gets prompt-only JSON, without require_parameters', async () => {
  const f = fakeFetch(ok(OUT(), FB2));
  const r = await assessWithFreeVisionModels(INC(), IMG(), { fetchImpl: f, models: [FB2], backoffMs: 0 });
  assert.equal(r.ok, true);
  assert.equal(f.calls[0].body.response_format, undefined);
  assert.equal(f.calls[0].body.provider.require_parameters, false);
});

// ---------------------------------------------------------------------------
// Fallback policy
// ---------------------------------------------------------------------------
test('9/10: primary unavailable (503 twice) → fallback 1 succeeds; model actually used recorded', async () => {
  const f = fakeFetch(err(503), err(503), ok(OUT(), FB1));
  const r = await run(INC(), IMG(), f);
  assert.equal(r.ok, true);
  assert.equal(r.model, FB1);
  assert.deepEqual(f.calls.map((c) => c.body.model), [PRIMARY, PRIMARY, FB1]);
  assert.deepEqual(r.attempts.map((a) => [a.model, a.ok]), [[PRIMARY, false], [PRIMARY, false], [FB1, true]]);
});

test('12: rate limit (429) → no same-model retry, next model directly', async () => {
  const f = fakeFetch(err(429, 'Rate limit exceeded: free-models-per-min'), ok(OUT(), FB1));
  const r = await run(INC(), IMG(), f);
  assert.deepEqual([r.ok, r.model, f.calls.length], [true, FB1, 2]);
});

test('13: timeout → next model directly (a second 90 s wait on a slow model is wasted)', async () => {
  const f = fakeFetch(timeoutErr(), ok(OUT(), FB1));
  const r = await run(INC(), IMG(), f);
  assert.deepEqual([r.ok, r.model, f.calls.length], [true, FB1, 2]);
  assert.equal(r.attempts[0].kind, 'timeout');
});

test('11: all free models unavailable → failed, bounded calls, never a paid model', async () => {
  const f = fakeFetch(err(429), err(503), err(503), err(404, 'No endpoints found'));
  const r = await run(INC(), IMG(), f);
  assert.equal(r.ok, false);
  assert.ok(f.calls.length <= config.visionMaxHttpCalls);
  assert.ok(f.calls.every((c) => c.body.model.endsWith(':free')));
});

test('no fallback for invalid request / auth / payment / too large (would waste the free quota)', async () => {
  for (const status of [400, 401, 402, 413]) {
    const f = fakeFetch(err(status));
    const r = await run(INC(), IMG(), f);
    assert.equal(r.ok, false);
    assert.equal(f.calls.length, 1, `status ${status} must not fall back`);
  }
});

test('paid model ids are refused and never called', async () => {
  const f = fakeFetch(ok(OUT(), FB1));
  const r = await assessWithFreeVisionModels(INC(), IMG(), { fetchImpl: f, models: ['google/gemma-4-31b-it', FB1], backoffMs: 0 });
  assert.equal(r.ok, true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].body.model, FB1);
  assert.equal(r.attempts[0].kind, 'refused_paid_model');
});

// ---------------------------------------------------------------------------
// Output validation
// ---------------------------------------------------------------------------
test('14: invalid JSON → one repair request to the same model; repaired output accepted', async () => {
  const f = fakeFetch(ok('The dog looks hurt, urgent!'), ok(OUT()));
  const r = await run(INC(), IMG(), f);
  assert.equal(r.ok, true);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].body.model, PRIMARY);
  const repairMsgs = f.calls[1].body.messages;
  assert.deepEqual(repairMsgs.map((m) => m.role), ['user', 'assistant', 'user'], 'repair keeps the original text+images context');
  assert.equal(repairMsgs[0].content[1].type, 'image_url');
  assert.match(repairMsgs[2].content, /not valid/);
});

test('15: schema failure persists after repair → failed, no fallback, nothing completed', async () => {
  const bad = OUT({ severity: 'extreme', confidence_score: 4 });
  const f = fakeFetch(ok(bad), ok(bad));
  const r = await run(INC(), IMG(), f);
  assert.deepEqual([r.ok, r.code, f.calls.length], [false, 'invalid_output', 2]);
});

test('cut-off reply (finish_reason length) → repair says so, keeps context, and can succeed', async () => {
  const cut = { status: 200, body: { model: PRIMARY, choices: [{ message: { content: JSON.stringify(OUT()).slice(0, 300) }, finish_reason: 'length' }] } };
  const f = fakeFetch(cut, ok(OUT()));
  const r = await run(INC(), IMG(), f);
  assert.equal(r.ok, true);
  assert.match(f.calls[1].body.messages[2].content, /cut off/);
  assert.equal(f.calls[0].body.max_tokens, config.visionMaxTokens);
});

test('validator: tolerates code fences and leading text; rejects missing fields and wrong enums', () => {
  assert.equal(validate('```json\n' + JSON.stringify(OUT()) + '\n```').ok, true);
  assert.equal(validate('Here you go: ' + JSON.stringify(OUT())).ok, true);
  const { severity, ...missing } = OUT();
  assert.equal(validate(JSON.stringify(missing)).ok, false);
  assert.equal(validate(JSON.stringify(OUT({ medical_attention: 'maybe' }))).ok, false);
  assert.equal(validate('not json').ok, false);
});

// ---------------------------------------------------------------------------
// Evidence + safety rules + summary
// ---------------------------------------------------------------------------
test('1: clear photo, matching description → completed image_and_text assessment with summary', () => {
  const r = finalizeAssessment(OUT({ evidence_comparison: [{ item: 'difficulty_walking', reporter_says: 'yes', image_shows: 'consistent', note: '' }] }), INC({ reported_symptoms: { difficulty_walking: 'yes' } }), { images: IMG(), modelId: PRIMARY, responseModel: PRIMARY });
  assert.equal(r.assessment_mode, 'image_and_text');
  assert.equal(r.model_used, PRIMARY);
  assert.equal(r.assessment_status, 'completed');
  assert.match(r.incident_summary, /A dog has been reported in Begur\./);
  assert.match(r.incident_summary, /photo appears to show: a brown dog lying on its side/);
  assert.match(r.incident_summary, /not a veterinary diagnosis/);
});

test('2: reporter says bleeding, photo does not confirm → NOT downgraded, summary says "does not mean it is absent"', () => {
  const r = finalizeAssessment(OUT({ severity: 'low', urgency_level: 'routine', confidence_score: 0.8 }), INC(), { images: IMG(), modelId: PRIMARY });
  // Answers (bleeding, difficulty walking) → medium; the report text "cannot get up" (text-claims-v1) → high.
  assert.equal(r.severity, 'high');
  assert.equal(r.urgency_level, 'urgent');
  assert.ok(r.safety_adjustments.some((s) => /Raised to at least medium\/urgent: reporter: bleeding/.test(s)));
  assert.ok(r.safety_adjustments.some((s) => /Raised to at least high\/urgent: reporter text \(not visually confirmed\): cannot stand or walk "cannot get up"/.test(s)));
  assert.equal(r.requires_human_review, true, 'a safety adjustment always requires human review');
  assert.match(r.incident_summary, /[Hh]uman review required/);
  assert.match(r.incident_summary, /does not clearly confirm visible bleeding; this does not mean it is absent/);
  assert.match(r.incident_summary, /The reporter indicates visible bleeding and difficulty walking or standing/);
});

test('3: poor-quality photo → unclear/uncertain stays cautious, human review', () => {
  // No reporter evidence at all (no answers, and report text without a described concern).
  const r = finalizeAssessment(OUT({ severity: 'low', urgency_level: 'routine', confidence_score: 0.2, image_quality: 'poor', image_observations: [{ observation: 'Image too dark to see the animal', basis: 'unclear', image_index: 1 }] }), INC({ reported_symptoms: {}, description: 'Dog near the bus stop.', injury_or_condition: null }), { images: IMG(), modelId: PRIMARY });
  assert.equal(r.severity, 'unclear');
  assert.equal(r.urgency_level, 'uncertain');
  assert.equal(r.requires_human_review, true);
  assert.match(r.incident_summary, /does not clearly show the animal's condition/);
});

test('4: no image → text_only, image observations stripped, human review, labelled in summary', () => {
  const r = finalizeAssessment(OUT(), INC(), { images: [], modelId: PRIMARY });
  assert.equal(r.assessment_mode, 'text_only');
  assert.deepEqual(r.image_observations, []);
  assert.ok(r.evidence_comparison.every((c) => c.image_shows === 'no_image'));
  assert.equal(r.requires_human_review, true);
  assert.match(r.incident_summary, /text-only assessment/);
});

test('4b: prompt for text-only says so; prompt never includes street address or reporter id', () => {
  const p = buildVisionPrompt(INC(), 0);
  assert.match(p, /TEXT-ONLY assessment/);
  assert.ok(!p.includes('Private Road') && !p.includes('secret-reporter-uuid'));
});

test('5: missing description → passed as null, not invented', () => {
  const rep = reportForVision(INC({ description: '  ' }));
  assert.equal(rep.description, null);
  assert.equal(rep.reported_symptoms.trapped, 'not_provided');
});

test('6: missing location → summary has no locality, missing info lists exact location', () => {
  const r = finalizeAssessment(OUT(), INC({ area_locality: null, latitude: null, longitude: null }), { images: IMG(), modelId: PRIMARY });
  assert.match(r.incident_summary, /^A dog has been reported\./);
  assert.ok(r.missing_information.includes('exact location (map pin)'));
});

test('7: contradictory inputs → conflicts kept, human review; reporter answers come from the report, not the model', () => {
  const r = finalizeAssessment(OUT({
    requires_human_review: false,
    evidence_comparison: [{ item: 'unresponsive', reporter_says: 'no', image_shows: 'possibly_conflicting', note: 'Eyes closed, not moving.' }],
    evidence_conflicts: ['Report says responsive; photo shows the dog motionless.'],
  }), INC({ reported_symptoms: { unresponsive: 'yes' } }), { images: IMG(), modelId: PRIMARY });
  assert.equal(r.evidence_comparison[0].reporter_says, 'yes', 'reporter answer overrides model claim');
  assert.equal(r.requires_human_review, true);
  assert.ok(['high', 'critical'].includes(r.severity)); // unresponsive = critical red flag floor
  assert.match(r.incident_summary, /Possible discrepancies/);
});

test('reporter says medical attention required → AI "no" becomes "unsure" with a noted conflict', () => {
  const r = finalizeAssessment(OUT({ medical_attention: 'no' }), INC(), { images: IMG(), modelId: PRIMARY });
  assert.equal(r.medical_attention, 'unsure');
  assert.ok(r.evidence_conflicts.some((c) => /medical attention/.test(c)));
});

test('notification message stays under the 500-char limit and is labelled AI-generated', () => {
  const m = notificationMessage(finalizeAssessment(OUT({ urgency_reason: 'x'.repeat(590) }), INC(), { images: IMG(), modelId: PRIMARY }));
  assert.ok(m.length <= 500);
  assert.match(m, /AI-generated, not a diagnosis/);
});

test('summary is generated from validated fields only (model free text is not copied in)', () => {
  const r = finalizeAssessment(OUT({ incident_summary: 'THE DOG IS DEFINITELY DYING OF RABIES' }), INC(), { images: IMG(), modelId: PRIMARY });
  assert.ok(!r.incident_summary.includes('RABIES'));
  assert.equal(r.model_incident_summary, 'THE DOG IS DEFINITELY DYING OF RABIES'); // kept separately for audit only
  assert.equal(buildRescuerSummary(r, INC()), r.incident_summary);
});

// ---------------------------------------------------------------------------
// Images + consent
// ---------------------------------------------------------------------------
test('consent: declined → no photos; opt_in requires explicit yes', () => {
  assert.equal(photoConsentAllows({ ai_photo_consent: false }, 'opt_out'), false);
  assert.equal(photoConsentAllows({ ai_photo_consent: null }, 'opt_out'), true);
  assert.equal(photoConsentAllows({ ai_photo_consent: null }, 'opt_in'), false);
  assert.equal(photoConsentAllows({ ai_photo_consent: true }, 'opt_in'), true);
});

test('image loader: private download → data URL; skips personal-data photos, videos, fake images, and caps count', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, ...Array(40).fill(0)]);
  const rows = [
    { id: 'a', storage_bucket: 'b', storage_path: 'p/a.jpg', media_type: 'image', mime_type: 'image/jpeg', contains_pii: false },
    { id: 'b', storage_bucket: 'b', storage_path: 'p/b.jpg', media_type: 'image', mime_type: 'image/jpeg', contains_pii: true },
    { id: 'c', storage_bucket: 'b', storage_path: 'p/c.mp4', media_type: 'video', mime_type: 'video/mp4', contains_pii: false },
    { id: 'd', storage_bucket: 'b', storage_path: 'p/d.jpg', media_type: 'image', mime_type: 'image/jpeg', contains_pii: false },
  ];
  const files = { 'p/a.jpg': jpeg, 'p/d.jpg': Buffer.from('this is not really a jpeg at all') };
  const fakeDb = {
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: rows, error: null }) }) }) }) }),
    storage: { from: () => ({ download: async (p) => ({ data: { arrayBuffer: async () => files[p] }, error: null }) }) },
  };
  const { images, skipped } = await loadIncidentImages({ id: 'i', ai_photo_consent: null }, { dbClient: fakeDb, max: 3 });
  assert.deepEqual(images.map((i) => i.media_id), ['a']);
  assert.match(images[0].dataUrl, /^data:image\/jpeg;base64,/);
  assert.deepEqual(skipped.map((s) => [s.media_id, s.reason.split(' ')[0]]), [['b', 'flagged_personal_data'], ['c', 'not_an_image'], ['d', 'content_not_a_supported_image']]);
});

// ---------------------------------------------------------------------------
// Lifecycle (fake store + MCP)
// ---------------------------------------------------------------------------
function fakeStore() {
  const rows = new Map();
  let n = 0;
  return {
    rows,
    failUpdateWhen: null,
    async insertPending(incidentId, { requestedBy, hash }) {
      if ([...rows.values()].some((r) => r.incident_id === incidentId && ['pending', 'processing'].includes(r.status))) return { conflict: true };
      const row = { id: `a${++n}`, incident_id: incidentId, status: 'pending', requested_by: requestedBy, input_hash: hash };
      rows.set(row.id, row);
      return { row };
    },
    async claim(id) { const r = rows.get(id); if (!r || r.status !== 'pending') return null; r.status = 'processing'; return { ...r }; },
    async update(id, patch) {
      if (this.failUpdateWhen?.(patch)) throw new Error('db down');
      Object.assign(rows.get(id), patch);
      return { id };
    },
    async latest(incidentId) { return [...rows.values()].filter((r) => r.incident_id === incidentId).at(-1) ?? null; },
    async mediaIds() { return ['m1']; },
    async recover() { return []; },
  };
}
function fakeMcp() {
  const called = [];
  return {
    called,
    connect: async () => ({
      mcp: {
        listTools: async () => ({ tools: [] }),
        callTool: async ({ name, arguments: args }) => {
          called.push({ name, args });
          if (name === 'find_nearby_rescuers') return { structuredContent: { results: [{ rescuer_id: 'r1', name: 'R', distance_km: 1.1 }], radius_km: 5 } };
          if (name === 'notify_eligible_rescuers') return { structuredContent: { notified: 1 } };
          return { structuredContent: { results: [] } };
        },
      },
      close: async () => {},
    }),
  };
}
const incidentsDeleted = [];
function setup({ assess, store = fakeStore(), mcp = fakeMcp(), inc = INC() } = {}) {
  wf.setAgentDepsForTests({
    store,
    getIncident: async () => inc,
    loadImages: async () => ({ images: IMG(), skipped: [] }),
    assessVision: assess,
    connectMcp: mcp.connect,
    coordinate: (i, a, m, log) => wf.coordinateFromAssessment(i, a, m, log),
    audit: async () => {},
    afterAssessment: async () => {},
  });
  return { store, mcp };
}

test('17/20: success → completed row for the SAME incident id, summary saved, THEN MCP coordination with validated data', async () => {
  const { store, mcp } = setup({ assess: async () => ({ ok: true, output: OUT(), model: FB1, responseModel: FB1, attempts: [{ model: PRIMARY, ok: false }, { model: FB1, ok: true }] }) });
  const q = await wf.queueAssessment(INC().id, { userId: 'u1' });
  assert.equal(q.status, 'pending');
  await wf.drainAgentQueue();
  const row = store.rows.get(q.assessment_id);
  assert.equal(row.incident_id, INC().id);
  assert.equal(row.status, 'completed');
  assert.equal(row.model, FB1);
  assert.equal(row.severity, 'high');
  assert.equal(row.urgency, 'urgent');
  assert.equal(row.urgency_level, 'high'); // legacy column kept meaningful
  assert.match(row.rescuer_summary, /AI-generated triage summary/);
  assert.equal(row.coordination_status, 'completed');
  assert.deepEqual(mcp.called.map((c) => c.name), ['find_nearby_rescuers', 'find_nearby_vets', 'find_available_volunteers', 'notify_eligible_rescuers']);
  const notify = mcp.called.find((c) => c.name === 'notify_eligible_rescuers').args;
  assert.match(notify.message, /^Priority: HIGH \/ urgent/);
  assert.ok(!notify.help_types.includes('veterinary_clinic'));
});

test('11/19/20: permanent model failure → assessment failed, incident untouched, NO MCP coordination', async () => {
  const { store, mcp } = setup({ assess: async () => ({ ok: false, code: 'auth', reason: 'request rejected', attempts: [] }) });
  const q = await wf.queueAssessment(INC().id);
  await wf.drainAgentQueue();
  const row = store.rows.get(q.assessment_id);
  assert.equal(row.status, 'failed');
  assert.equal(row.coordination_status, 'skipped');
  assert.equal(mcp.called.length, 0);
  assert.equal(incidentsDeleted.length, 0);
});

test('16: database failure while saving the result → marked failed, no coordination on unsaved data', async () => {
  const store = fakeStore();
  store.failUpdateWhen = (p) => p.status === 'completed';
  const { mcp } = setup({ store, assess: async () => ({ ok: true, output: OUT(), model: PRIMARY, attempts: [] }) });
  const q = await wf.queueAssessment(INC().id);
  await wf.drainAgentQueue();
  assert.equal(store.rows.get(q.assessment_id).status, 'failed');
  assert.equal(mcp.called.length, 0);
});

test('18: duplicate trigger while queued → no second row, no second model call', async () => {
  let calls = 0;
  const { store } = setup({ assess: async () => { calls += 1; return { ok: true, output: OUT(), model: PRIMARY, attempts: [] }; } });
  const a = await wf.queueAssessment(INC().id);
  const b = await wf.queueAssessment(INC().id);
  assert.deepEqual([a.status, b.status], ['pending', 'already_queued']);
  await wf.drainAgentQueue();
  assert.equal(calls, 1);
  assert.equal(store.rows.size, 1);
});

test('retry: admin only (with MFA); cached when inputs are unchanged; allowed after a failure', async () => {
  const store = fakeStore();
  let calls = 0;
  setup({ store, assess: async () => { calls += 1; return { ok: true, output: OUT(), model: PRIMARY, attempts: [] }; } });
  const admin = { userId: 'adm', role: 'admin', aal: 'aal2' };
  await assert.rejects(wf.requestAgentRun({ userId: 'u', role: 'user' }, INC().id), /administrators/);
  await assert.rejects(wf.requestAgentRun({ userId: 'r', role: 'rescuer', isVerifiedRescuer: true }, INC().id), /administrators/);
  await assert.rejects(wf.requestAgentRun({ ...admin, aal: 'aal1' }, INC().id), /MFA/);
  const first = await wf.requestAgentRun(admin, INC().id);
  await wf.drainAgentQueue();
  assert.equal(first.status, 'pending');
  assert.equal(calls, 1);
  await assert.rejects(wf.requestAgentRun(admin, INC().id), /already assessed/);
  assert.equal(calls, 1, 'cached: no new model call');
  store.rows.get(first.assessment_id).status = 'failed';
  const again = await wf.requestAgentRun(admin, INC().id);
  await wf.drainAgentQueue();
  assert.equal(again.status, 'pending');
  assert.equal(calls, 2);
});

test('no provider configured → skipped (no model call, no coordination)', async () => {
  const saved = config.openrouterApiKey;
  config.openrouterApiKey = '';
  const { store, mcp } = setup({ assess: async () => { throw new Error('must not be called'); } });
  const q = await wf.queueAssessment(INC().id);
  await wf.drainAgentQueue();
  assert.equal(store.rows.get(q.assessment_id).status, 'skipped');
  assert.equal(mcp.called.length, 0);
  config.openrouterApiKey = saved;
});

test('low/routine validated assessment → searches but no automatic notification', async () => {
  // A genuinely low report: no answers and no concern in the report text.
  const { mcp } = setup({ inc: INC({ reported_symptoms: {}, medical_attention_required: 'No', description: 'Friendly dog resting near the bus stop.', injury_or_condition: null }), assess: async () => ({ ok: true, output: OUT({ severity: 'low', urgency_level: 'routine', medical_attention: 'no', confidence_score: 0.9, recommended_assistance: ['community_support'], evidence_comparison: [] }), model: PRIMARY, attempts: [] }) });
  await wf.queueAssessment(INC().id);
  await wf.drainAgentQueue();
  assert.ok(!mcp.called.some((c) => c.name === 'notify_eligible_rescuers'));
});

test('no coordinates → no proximity search even with a validated assessment', async () => {
  const { mcp, store } = setup({ inc: INC({ latitude: null, longitude: null }), assess: async () => ({ ok: true, output: OUT(), model: PRIMARY, attempts: [] }) });
  const q = await wf.queueAssessment(INC().id);
  await wf.drainAgentQueue();
  assert.equal(mcp.called.length, 0);
  assert.match(store.rows.get(q.assessment_id).coordination_summary, /no coordinates/);
});

test('cache key changes when the report or photos change', () => {
  const a = inputHash(INC(), ['m1']);
  assert.equal(a, inputHash(INC(), ['m1']));
  assert.notEqual(a, inputHash(INC({ description: 'changed' }), ['m1']));
  assert.notEqual(a, inputHash(INC(), ['m1', 'm2']));
});

// ---------------------------------------------------------------------------
// API view: provenance sections
// ---------------------------------------------------------------------------
test('API view separates reporter data, AI observations, AI conclusions and admin-confirmed data', () => {
  const final = finalizeAssessment(OUT(), INC(), { images: IMG(), modelId: PRIMARY });
  const row = { id: 'x', status: 'completed', model: PRIMARY, provider: 'openrouter', severity: final.severity, urgency: final.urgency_level, confidence: '0.7', requires_human_review: true, rescuer_summary: final.incident_summary, output: final, coordination_status: 'completed', coordination_summary: 'ok', tool_calls: [], created_at: 't', completed_at: 't2' };
  const pub = presentAssessment(row, INC({ verification_status: 'Unverified' }));
  assert.equal(pub.reporter_provided.reported_symptoms.visible_bleeding, 'yes');
  assert.equal(pub.ai_image_observations.length, 1);
  assert.equal(pub.ai_conclusions.recommended_assistance.length, 3);
  assert.deepEqual(pub.admin_confirmed, { verification_status: 'Unverified', verified_at: null, rescue_status: 'Reported' });
  assert.equal(pub.confidence, 0.7);
  assert.equal(pub.coordination, undefined, 'coordination details are operator-only');
  assert.ok(presentAssessment(row, INC(), { operatorView: true }).coordination);
  assert.match(pub.label, /not admin-verified/);
});

test('API view returns AI Insight, provenance, observed conditions, description evidence, missing info, and recommended attention', () => {
  const final = finalizeAssessment(OUT(), INC(), { images: IMG(), modelId: PRIMARY });
  const row = { id: 'x1', status: 'completed', model: PRIMARY, provider: 'openrouter', severity: final.severity, urgency: final.urgency_level, medical_attention: final.medical_attention, urgency_reason: final.urgency_reason, recommended_help_types: final.recommended_assistance, missing_information: final.missing_information, images_analysed: 1, assessment_mode: 'multimodal', output: final, created_at: 't', completed_at: 't2' };
  const pub = presentAssessment(row, INC());
  assert.equal(pub.severity_category, final.severity);
  assert.ok(pub.ai_insight?.text && pub.ai_insight.text.length > 20);
  assert.equal(pub.observed_conditions.length, 1);
  assert.equal(pub.description_evidence.description, INC().description);
  assert.ok(Array.isArray(pub.missing_information));
  assert.equal(pub.recommended_attention.urgency, final.urgency_level);
  assert.equal(pub.evidence_provenance.provider, 'openrouter');
  assert.equal(pub.evidence_provenance.images_analysed, 1);
});

test('API view with insufficient visual evidence (poor image quality) reflects uncertainty in AI Insight', () => {
  const poorOut = OUT({ image_quality: 'poor', image_observations: [{ observation: 'Blurry silhouette', basis: 'unclear', image_index: 1 }], missing_information: ['Clearer close-up photo'] });
  const final = finalizeAssessment(poorOut, INC({ reported_symptoms: {} }), { images: IMG(), modelId: PRIMARY });
  const row = { id: 'x2', status: 'completed', model: PRIMARY, provider: 'openrouter', severity: final.severity, urgency: final.urgency_level, missing_information: final.missing_information, images_analysed: 1, assessment_mode: 'multimodal', output: final, created_at: 't', completed_at: 't2' };
  const pub = presentAssessment(row, INC({ reported_symptoms: {} }));
  assert.match(pub.ai_insight.text, /poor quality/i);
  assert.ok(pub.missing_information.includes('Clearer close-up photo'));
});

test('API view on AI provider failure exposes explicit failure status and never fabricates AI Insight', () => {
  const row = { id: 'x3', status: 'failed', provider: 'openrouter', model: PRIMARY, error: 'All free models rate limited', output: null, recommended_help_types: ['medical_rescuer'], missing_information: ['Clear photo'], created_at: 't', completed_at: 't2' };
  const pub = presentAssessment(row, INC());
  assert.equal(pub.assessment_status, 'failed');
  assert.equal(pub.ai_insight, null);
  assert.deepEqual(pub.observed_conditions, []);
  assert.equal(pub.failure_reason, 'All free models rate limited');
});
