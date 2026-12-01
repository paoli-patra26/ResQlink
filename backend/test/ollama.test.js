// Ollama (local qwen3.5:4b) provider, 12 evidence parameters, AI INSIGHT and late-finishing assessments.
// All Ollama responses are MOCKED: no network, no model, no database.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { config, resolveAiProvider, resolveCoordinationProvider, isPrivateUrl } = await import('../src/config.js');
const { assessWithOllama, ollamaChat } = await import('../src/agent/vision/ollama.js');
const { finalizeAssessment, reviewFieldViolations, EVIDENCE_STATES } = await import('../src/agent/vision/finalize.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const { presentAssessment } = await import('../src/agent/vision/view.js');
const wf = await import('../src/agent/workflow.js');
const rq = await import('../src/services/reporterQuestions.js');

const SAVED = { ...config };
afterEach(() => Object.assign(config, SAVED));
const useOllama = () => Object.assign(config, { aiProviderSetting: 'ollama', ollamaModel: 'qwen3.5:4b', ollamaBaseUrl: 'http://127.0.0.1:11434', ollamaAllowRemote: false, ollamaThink: false, visionMinIntervalMs: 0 });

const NO_FLAGS = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
const OUT = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1, image_observations: [{ observation: 'A brown dog lying on a pavement', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good', visual_red_flags: { ...NO_FLAGS }, evidence_comparison: [], evidence_conflicts: [], unknown_information: [],
  incident_summary: 'model text', severity: 'low', urgency_level: 'routine', urgency_reason: 'r', medical_attention: 'no',
  confidence_score: 0.9, recommended_assistance: [], missing_information: [], requires_human_review: false, ...over,
});
const HEALTHY = {
  eating_normally: 'yes', drinking_normally: 'yes', can_stand_independently: 'yes', walks_normally_once_standing: 'yes',
  weak_or_lethargic: 'no', vomiting_or_diarrhoea: 'no', coughing_or_breathing_difficulty: 'no', wounds_bleeding_swelling_discharge: 'no',
  seizures: 'no', seen_consuming_poison: 'no', poisoning_suspected: 'no',
};
const INC = (answers = {}, over = {}) => ({ id: 'inc-1', category: 'medical_attention', species: 'Dog', animal_count: 1, description: 'Dog near the market, lying still.', medical_attention_required: 'Unsure', reported_symptoms: answers, area_locality: 'Begur', latitude: 12.9, longitude: 77.6, rescue_status: 'Reported', reporter_id: 'u1', ...over });
const IMG = [{ media_id: 'm1', mime: 'image/jpeg', bytes: 4, dataUrl: 'data:image/jpeg;base64,QUJDRA==' }];
const run = (answers, over = {}, images = IMG) => finalizeAssessment(OUT(over), INC(answers), { images, modelId: 'qwen3.5:4b' });

// --- mocked Ollama HTTP ---
const reply = (obj, extra = {}) => ({ ok: true, status: 200, text: async () => JSON.stringify({ model: 'qwen3.5:4b', message: { role: 'assistant', content: typeof obj === 'string' ? obj : JSON.stringify(obj) }, done: true, done_reason: 'stop', ...extra }) });
const httpErr = (status, error) => ({ ok: false, status, text: async () => JSON.stringify({ error }) });
function mockFetch(...responses) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return r;
  };
  f.calls = calls;
  return f;
}
const abortErr = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

// ===========================================================================
// Connection, request shape, image input
// ===========================================================================
test('Ollama request: POST {OLLAMA_BASE_URL}/api/chat, configured model, JSON, no streaming, large context, think flag, photo as base64', async () => {
  useOllama();
  const f = mockFetch(reply(OUT()));
  const r = await assessWithOllama(INC(), IMG, { fetchImpl: f, backoffMs: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.model, 'qwen3.5:4b');
  const { url, init, body } = f.calls[0];
  assert.equal(url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(init.method, 'POST');
  assert.deepEqual([body.model, body.stream, body.think], ['qwen3.5:4b', false, false]);
  // Structured outputs: the response schema itself constrains decoding (only the allowed enum values are possible).
  assert.equal(body.format.type, 'object');
  assert.deepEqual(body.format.properties.visual_red_flags.properties.unresponsive_appearance.enum, ['present', 'not_visible', 'cannot_determine', 'no_image']);
  assert.deepEqual(Object.keys(body.format.properties.visual_red_flags.properties).sort(), [...VISUAL_FLAG_KEYS].sort());
  assert.equal(body.format.additionalProperties, false);
  assert.equal('$schema' in body.format, false);
  assert.ok(body.options.num_ctx >= 8192, 'context large enough for prompt + JSON (Ollama default 4096 truncated it live)');
  assert.deepEqual(body.messages[0].images, ['QUJDRA=='], 'raw base64, no data: prefix');
  assert.match(body.messages[0].content, /<report>/);
  const sent = JSON.stringify(init).toLowerCase();
  for (const leak of ['supabase', 'storage/v1', 'token=', 'bearer', 'authorization']) assert.ok(!sent.includes(leak), `must not send ${leak}`);
});

test('OLLAMA_THINK unset → no "think" field (model default); the model name comes only from OLLAMA_MODEL', async () => {
  useOllama();
  Object.assign(config, { ollamaThink: null, ollamaModel: 'some-other-vlm:7b' });
  const f = mockFetch(reply(OUT()));
  await assessWithOllama(INC(), IMG, { fetchImpl: f, backoffMs: 0 });
  assert.equal('think' in f.calls[0].body, false);
  assert.equal(f.calls[0].body.model, 'some-other-vlm:7b');
  config.ollamaModel = '';
  const r = await assessWithOllama(INC(), IMG, { fetchImpl: mockFetch() });
  assert.deepEqual([r.ok, r.code], [false, 'not_configured']);
});

test('OLLAMA_STRUCTURED_OUTPUT=false → plain JSON mode; the reply is validated server-side either way', async () => {
  useOllama();
  config.ollamaStructuredOutput = false;
  const f = mockFetch(reply(OUT({ visual_red_flags: { ...NO_FLAGS, unresponsive_appearance: 'unclear' } })), reply(OUT()));
  const r = await assessWithOllama(INC(), IMG, { fetchImpl: f, backoffMs: 0 });
  assert.equal(f.calls[0].body.format, 'json');
  assert.equal(r.ok, true);
  assert.equal(f.calls.length, 2, 'the invalid enum seen live ("unclear") was rejected and repaired');
});

test('text-only report: no images field is sent', async () => {
  useOllama();
  const f = mockFetch(reply(OUT({ image_quality: 'no_image', visual_red_flags: Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'no_image'])), image_observations: [] })));
  const r = await assessWithOllama(INC(), [], { fetchImpl: f });
  assert.equal(r.ok, true);
  assert.equal('images' in f.calls[0].body.messages[0], false);
});

test('a public OLLAMA_BASE_URL is refused before any request (photos never leave the private network)', async () => {
  useOllama();
  const f = mockFetch(reply(OUT()));
  await assert.rejects(ollamaChat({}, { fetchImpl: f, baseUrl: 'https://ollama.example.com' }), (e) => e.kind === 'invalid_request');
  assert.equal(f.calls.length, 0);
  assert.deepEqual(['http://127.0.0.1:11434', 'http://localhost:11434', 'http://192.168.1.5:11434', 'http://ollama:11434'].map(isPrivateUrl), [true, true, true, true]);
  assert.deepEqual(['https://ollama.example.com', 'http://8.8.8.8:11434', 'ftp://127.0.0.1'].map(isPrivateUrl), [false, false, false]);
});

// ===========================================================================
// JSON parsing, invalid responses, timeout and retry
// ===========================================================================
test('JSON wrapped in a code fence is parsed and schema-validated', async () => {
  useOllama();
  const r = await assessWithOllama(INC(), IMG, { fetchImpl: mockFetch(reply(`\`\`\`json\n${JSON.stringify(OUT())}\n\`\`\``)), backoffMs: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.output.image_quality, 'good');
});

test('malformed / cut-off JSON → one repair request (same photo + previous reply) → accepted; raw replies kept', async () => {
  useOllama();
  const f = mockFetch(reply('{"severity": "high", oops', { done_reason: 'length' }), reply(OUT()));
  const r = await assessWithOllama(INC(), IMG, { fetchImpl: f, backoffMs: 0 });
  assert.equal(r.ok, true);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[1].body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.deepEqual(f.calls[1].body.messages[0].images, ['QUJDRA==']);
  assert.match(f.calls[1].body.messages[2].content, /cut off/);
  assert.equal(r.raw.length, 2);
});

test('invalid schema twice (missing warning sign / invalid value) → failed, never a default assessment', async () => {
  useOllama();
  const { entrapment, ...missing } = NO_FLAGS;
  const f = mockFetch(reply(OUT({ visual_red_flags: missing })), reply(OUT({ visual_red_flags: { ...NO_FLAGS, entrapment: 'maybe' } })));
  const r = await assessWithOllama(INC(), IMG, { fetchImpl: f, backoffMs: 0 });
  assert.deepEqual([r.ok, r.code, f.calls.length], [false, 'invalid_output', 2]);
});

test('an extra (invented) warning sign never reaches the assessment: only the nine signs are kept', async () => {
  useOllama();
  const r = await assessWithOllama(INC(), IMG, { fetchImpl: mockFetch(reply(OUT({ visual_red_flags: { ...NO_FLAGS, dehydration: 'present' } }))), backoffMs: 0 });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.output.visual_red_flags).sort(), [...VISUAL_FLAG_KEYS].sort());
  const final = finalizeAssessment(r.output, INC(HEALTHY), { images: IMG, modelId: 'qwen3.5:4b' });
  assert.equal(final.severity, 'low');
  assert.ok(!JSON.stringify(final.ai_insight).includes('dehydration'));
});

test('timeout → one retry → success; two timeouts → failed with code "timeout"', async () => {
  useOllama();
  const ok = await assessWithOllama(INC(), IMG, { fetchImpl: mockFetch(abortErr(), reply(OUT())), backoffMs: 0 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.attempts.map((a) => a.kind ?? 'ok'), ['timeout', 'ok']);
  const bad = await assessWithOllama(INC(), IMG, { fetchImpl: mockFetch(abortErr(), abortErr()), backoffMs: 0 });
  assert.deepEqual([bad.ok, bad.code, bad.attempts.length], [false, 'timeout', 2]);
});

test('Ollama not running (connection refused) → network error after one retry; 500 → retried', async () => {
  useOllama();
  const down = await assessWithOllama(INC(), IMG, { fetchImpl: mockFetch(new TypeError('fetch failed'), new TypeError('fetch failed')), backoffMs: 0 });
  assert.deepEqual([down.ok, down.code], [false, 'network']);
  assert.match(down.reason, /not reachable/);
  const flaky = await assessWithOllama(INC(), IMG, { fetchImpl: mockFetch(httpErr(500, 'runner crashed'), reply(OUT())), backoffMs: 0 });
  assert.equal(flaky.ok, true);
});

test('model not pulled (404) → no retry, clear error', async () => {
  useOllama();
  const f = mockFetch(httpErr(404, "model 'qwen3.5:4b' not found, try pulling it first"));
  const r = await assessWithOllama(INC(), IMG, { fetchImpl: f, backoffMs: 0 });
  assert.deepEqual([r.ok, r.code, f.calls.length], [false, 'model_not_found', 1]);
});

// ===========================================================================
// Provider selection: no silent fallback, OpenRouter still works separately
// ===========================================================================
test('AI_PROVIDER=ollama selects Ollama only; never OpenRouter even when an OpenRouter key exists', () => {
  const c = { ...SAVED, aiProviderSetting: 'ollama', ollamaModel: 'qwen3.5:4b', openrouterApiKey: 'x', openrouterModel: 'm:free', anthropicApiKey: 'y' };
  assert.equal(resolveAiProvider(c), 'ollama');
  assert.equal(resolveCoordinationProvider(c), null, 'coordination stays deterministic, no cloud LLM');
  assert.equal(resolveAiProvider({ ...c, ollamaModel: '' }), null, 'missing model → no provider (not OpenRouter)');
  assert.equal(resolveAiProvider({ ...c, aiProviderSetting: 'openrouter' }), 'openrouter');
  assert.equal(resolveAiProvider({ ...c, aiProviderSetting: 'auto' }), 'openrouter', 'auto never picks the local model');
});

function fakeStore() {
  const rows = new Map();
  let n = 0;
  return {
    rows,
    async insertPending(incidentId) { const row = { id: `a${++n}`, incident_id: incidentId, status: 'pending' }; rows.set(row.id, row); return { row }; },
    async claim(id) { const r = rows.get(id); if (!r || r.status !== 'pending') return null; r.status = 'processing'; r.started_at = new Date().toISOString(); return { ...r }; },
    async update(id, patch) { Object.assign(rows.get(id), patch); return { id }; },
    async latest(i) { return [...rows.values()].filter((r) => r.incident_id === i).at(-1) ?? null; },
    async mediaIds() { return []; },
    async pendingRows() { return []; },
    async findStaleProcessing() { return []; },
    async usageRows() { return []; },
  };
}
const coordDeps = {
  connectMcp: async () => ({ mcp: { listTools: async () => ({ tools: [] }), callTool: async () => ({ structuredContent: {} }) }, close: async () => {} }),
  coordinate: async () => ({ summary: 'ok', complete: true }), audit: async () => {}, log: () => {}, afterAssessment: async () => {},
};

test('workflow with AI_PROVIDER=ollama calls Ollama, never OpenRouter or Anthropic; OpenRouter still used when selected', async () => {
  useOllama();
  const calls = [];
  const store = fakeStore();
  wf.setAgentDepsForTests({
    ...coordDeps, store, getIncident: async () => INC(HEALTHY), loadImages: async () => ({ images: IMG, skipped: [] }),
    assessOllama: async () => { calls.push('ollama'); return { ok: true, output: OUT(), model: 'qwen3.5:4b', attempts: [{ model: 'qwen3.5:4b', ok: true }] }; },
    assessVision: async () => { calls.push('openrouter'); return { ok: false, code: 'x', attempts: [] }; },
    assessAnthropic: async () => { calls.push('anthropic'); return { ok: false, code: 'x', attempts: [] }; },
  });
  const q = await wf.queueAssessment('inc-1');
  await wf.drainAgentQueue();
  const row = store.rows.get(q.assessment_id);
  assert.deepEqual(calls, ['ollama']);
  assert.deepEqual([row.status, row.provider, row.model, row.severity], ['completed', 'ollama', 'qwen3.5:4b', 'low']);
  assert.equal(row.output.ai_insight.label, 'AI INSIGHT');

  calls.length = 0;
  wf.setAgentDepsForTests({ assessOllama: async () => { calls.push('ollama'); return { ok: false, code: 'network', reason: 'Ollama is not reachable', attempts: [] }; } });
  const q2 = await wf.queueAssessment('inc-1');
  await wf.drainAgentQueue();
  assert.deepEqual(calls, ['ollama'], 'a failed Ollama call never falls back');
  assert.equal(store.rows.get(q2.assessment_id).status, 'failed');

  Object.assign(config, { aiProviderSetting: 'openrouter', openrouterApiKey: 'test-key' });
  calls.length = 0;
  wf.setAgentDepsForTests({ assessVision: async () => { calls.push('openrouter'); return { ok: true, output: OUT(), model: 'google/gemma-4-26b-a4b-it:free', attempts: [] }; } });
  const q3 = await wf.queueAssessment('inc-1');
  await wf.drainAgentQueue();
  assert.deepEqual([calls, store.rows.get(q3.assessment_id).provider], [['openrouter'], 'openrouter']);
});

test('a slow model finishing late is finalized with the LATEST reporter answers (never older ones)', async () => {
  useOllama();
  const store = fakeStore();
  let answers = { eating_normally: 'yes', _rev: 1 };
  wf.setAgentDepsForTests({
    ...coordDeps, store, getIncident: async () => INC(structuredClone(answers)), loadImages: async () => ({ images: IMG, skipped: [] }),
    assessOllama: async () => { answers = { ...answers, seizures: 'yes', seizure_ongoing: 'yes', _rev: 2 }; return { ok: true, output: OUT(), model: 'qwen3.5:4b', attempts: [] }; },
  });
  const q = await wf.queueAssessment('inc-1');
  await wf.drainAgentQueue();
  const row = store.rows.get(q.assessment_id);
  assert.deepEqual([row.severity, row.output.answers_revision], ['critical', 2]);
  assert.match(row.output.ai_insight.text, /CRITICAL/);
});

// ===========================================================================
// Severity categories + safety escalation (model proposes, backend decides)
// ===========================================================================
test('all five severity categories, decided by the backend rules', () => {
  assert.equal(run(HEALTHY).severity, 'low');
  assert.equal(run({ ...HEALTHY, walks_normally_once_standing: 'no' }).severity, 'medium');
  assert.equal(run({ ...HEALTHY, can_stand_independently: 'no' }).severity, 'high');
  assert.equal(run({ ...HEALTHY, unresponsive: 'yes' }).severity, 'critical');
  assert.equal(run({}, { image_quality: 'poor', severity: 'low' }).severity, 'unclear');
});

test('visual warning signs escalate even when the model proposes LOW; low confidence alone never raises severity', () => {
  const cases = [['heavy_bleeding', 'critical'], ['unresponsive_appearance', 'critical'], ['exposed_bone_or_open_fracture', 'high'], ['entrapment', 'high'], ['unable_to_stand', 'high'], ['abnormal_limb_position', 'high'], ['visible_bleeding', 'medium'], ['open_wound', 'medium']];
  for (const [flag, sev] of cases) {
    const extra = flag === 'heavy_bleeding' ? { visible_bleeding: 'present' } : flag === 'exposed_bone_or_open_fracture' ? { open_wound: 'present' } : {};
    const r = run(HEALTHY, { severity: 'low', visual_red_flags: { ...NO_FLAGS, [flag]: 'present', ...extra } });
    assert.equal(r.severity, sev, flag);
    assert.equal(r.model_proposed_severity, 'low');
  }
  assert.ok(!['high', 'critical'].includes(run(HEALTHY, { confidence_score: 0.2 }).severity), 'low confidence never makes a case high');
});

test('healthy abandoned animal: LOW medical severity, but rescue still required', () => {
  const r = run({ ...HEALTHY, welfare_status: 'abandoned' });
  assert.equal(r.severity, 'low');
  assert.equal(r.rescue_requirement, 'yes');
  assert.match(r.ai_insight.text, /Rescue is still needed/);
});

// ===========================================================================
// 12 parameters: unknown is never negative; visual vs reporter provenance
// ===========================================================================
const PARAMS = ['visible_injury', 'mobility', 'responsiveness', 'hydration_indicators', 'eating_drinking', 'vomiting_diarrhoea', 'breathing_difficulties', 'other_reported_symptoms', 'environmental_danger', 'image_quality', 'information_completeness', 'contradictions'];

test('every assessment has exactly the 12 parameters with one of the five evidence states', () => {
  for (const r of [run(HEALTHY), run({}), run({}, {}, []), run({ seizures: 'yes' }, { image_quality: 'poor' })]) {
    assert.deepEqual(Object.keys(r.evidence_parameters), PARAMS);
    for (const p of Object.values(r.evidence_parameters)) assert.ok(EVIDENCE_STATES.includes(p.status), JSON.stringify(p));
  }
});

test('UNKNOWN is never NEGATIVE: no answers, "not sure" answers and a poor photo stay unknown / not assessable', () => {
  const none = run({}, { image_quality: 'poor' }).evidence_parameters;
  assert.equal(none.visible_injury.status, 'unknown', 'poor photo + no answer');
  assert.equal(none.eating_drinking.status, 'not_visually_assessable');
  assert.equal(none.breathing_difficulties.status, 'not_visually_assessable');
  const unsure = run({ eating_normally: 'unsure', vomiting_or_diarrhoea: 'unsure' }).evidence_parameters;
  assert.deepEqual([unsure.eating_drinking.status, unsure.vomiting_diarrhoea.status], ['unknown', 'unknown']);
  const answered = run(HEALTHY).evidence_parameters;
  assert.deepEqual([answered.eating_drinking.status, answered.vomiting_diarrhoea.status, answered.eating_drinking.reporter], ['negative', 'negative', 'negative']);
  // A GOOD photo that shows no injury is still not proof of no injury (angle, fur, internal injuries): unknown, not negative.
  const good = run({}).evidence_parameters.visible_injury;
  assert.deepEqual([good.status, good.visual, good.image], ['unknown', 'unknown', 'not_visible']);
  assert.equal(run({}).evidence_parameters.hydration_indicators.visual, 'not_visually_assessable');
  // Negative only from an explicit reporter "no".
  assert.equal(run({ wounds_bleeding_swelling_discharge: 'no' }).evidence_parameters.visible_injury.status, 'negative');
});

test('audit fixes from the real inc_010 run: contradictions match the review rules; no answers is never "sufficient"', () => {
  // Live: a "possibly_conflicting" comparison sent the case to urgent review as "contradictory evidence" while the
  // contradictions parameter said none.
  const r = run({}, { evidence_comparison: [{ item: 'unresponsive', reporter_says: 'not_provided', image_shows: 'possibly_conflicting', note: 'limp animal' }] });
  assert.ok(r.review_reasons.includes('contradictory evidence'));
  assert.deepEqual([r.evidence_parameters.contradictions.status, r.evidence_parameters.contradictions.count], ['conflicting', 1]);
  assert.ok(r.ai_insight.uncertainty.includes('the photo and the report do not fully agree'));
  // Live: zero reporter answers was reported as "sufficient".
  const none = run({}).evidence_parameters.information_completeness;
  assert.deepEqual([none.status, none.value, none.answered_questions], ['positive', 'no_reporter_answers', 0]);
  assert.equal(run(HEALTHY).evidence_parameters.information_completeness.value, 'sufficient');
});

test('AI INSIGHT quotes the report text (never "no symptoms described") and flags photo-only severity', () => {
  const r = finalizeAssessment(OUT({ visual_red_flags: { ...NO_FLAGS, unresponsive_appearance: 'present' } }),
    INC({}, { description: 'Car ran over a brown dog. Suspected fractured lower limbs.' }), { images: IMG, modelId: 'qwen3.5:4b' });
  assert.equal(r.severity, 'critical');
  assert.match(r.ai_insight.text, /Report text: "Car ran over a brown dog\. Suspected fractured lower limbs\."/);
  assert.match(r.ai_insight.text, /has not answered the medical questions yet/);
  assert.doesNotMatch(r.ai_insight.text, /not described any symptoms/);
  assert.ok(r.ai_insight.uncertainty.includes('this severity rests only on the AI reading of the photo; confirm on site'));
  // With a reporter-based rule, the photo-only caveat is not added.
  const rep = run({ ...HEALTHY, can_stand_independently: 'no' });
  assert.ok(!rep.ai_insight.uncertainty.some((u) => /only on the AI reading/.test(u)));
});

test('visual vs reporter evidence stay separate; disagreement is CONFLICTING, not silently merged', () => {
  const p = run({ ...HEALTHY, wounds_bleeding_swelling_discharge: 'no' }, { visual_red_flags: { ...NO_FLAGS, open_wound: 'present' } }).evidence_parameters;
  assert.deepEqual([p.visible_injury.status, p.visible_injury.visual, p.visible_injury.reporter], ['conflicting', 'positive', 'negative']);
  const rep = run({ ...HEALTHY, vomiting_or_diarrhoea: 'yes' }).evidence_parameters.vomiting_diarrhoea;
  assert.deepEqual([rep.status, rep.visual, rep.reporter, rep.source], ['positive', 'not_visually_assessable', 'positive', 'reporter_only']);
});

// ===========================================================================
// AI INSIGHT
// ===========================================================================
test('AI INSIGHT matches the FINAL severity and urgency, and explains the rule that decided it', () => {
  for (const [answers, over] of [[HEALTHY, {}], [{ ...HEALTHY, walks_normally_once_standing: 'no' }, {}], [{ ...HEALTHY, can_stand_independently: 'no' }, {}], [{ ...HEALTHY, unresponsive: 'yes' }, {}], [{}, { image_quality: 'poor' }]]) {
    const r = run(answers, over);
    assert.equal(r.ai_insight.severity, r.severity);
    assert.equal(r.ai_insight.recommended_urgency, r.urgency_level);
    assert.match(r.ai_insight.text, new RegExp(`Severity is ${r.severity.toUpperCase()}`));
    assert.equal(r.ai_insight.model_calls, 0);
    assert.deepEqual(reviewFieldViolations(r), []);
  }
  const crit = run({ ...HEALTHY, unresponsive: 'yes' }, { severity: 'low' });
  assert.match(crit.ai_insight.text, /reported .*unresponsive/i);
  assert.match(crit.ai_insight.text, /model proposed low; the backend rules set the final value/);
});

test('AI INSIGHT keeps visual findings and reporter information separate and never invents symptoms', () => {
  const healthy = run(HEALTHY);
  assert.deepEqual([healthy.ai_insight.visible_findings, healthy.ai_insight.reporter_information], [[], []]);
  assert.doesNotMatch(healthy.ai_insight.text, /seizure|poison|bleed|vomit|dehydrat|fever|wound/i);
  assert.match(healthy.ai_insight.text, /does not rule out conditions that cannot be seen/);

  const r = run({ ...HEALTHY, poisoning_suspected: 'yes', seizures: 'yes', seizure_ongoing: 'no', multiple_seizures: 'no', recovered_after_seizure: 'yes' },
    { visual_red_flags: { ...NO_FLAGS, open_wound: 'present' }, image_observations: [{ observation: 'The dog appears to be convulsing', basis: 'apparent', image_index: 1 }] });
  assert.equal(r.ai_insight.visible_findings.length, 1);
  assert.match(r.ai_insight.visible_findings[0], /open wound/);
  assert.ok(r.ai_insight.reporter_information.some((x) => /poisoning suspected by the reporter/.test(x)));
  assert.ok(r.ai_insight.reporter_information.some((x) => /seizures \(single with recovery\)/.test(x)));
  assert.doesNotMatch(r.ai_insight.text, /photo appears to show[^.]*(seizure|convuls|poison)/i, 'seizures/poisoning never described as seen');
});

test('AI INSIGHT mentions uncertainty: poor photo, missing follow-ups, low confidence, unknown parameters', () => {
  const r = run({ seizures: 'yes' }, { image_quality: 'poor', confidence_score: 0.4 });
  for (const s of ['photo quality is limited', 'follow-up answers are still missing', 'model confidence is low', 'unknown:']) assert.ok(r.ai_insight.uncertainty.some((u) => u.includes(s)), s);
});

// ===========================================================================
// Follow-up answers: re-assessment + new insight, no model call; history preserved
// ===========================================================================
test('follow-up answers re-run the rules on the stored Ollama evidence, update AI INSIGHT, and call no model', async () => {
  const original = run({});
  let answers = { _rev: 0 };
  const derived = [];
  let modelCalls = 0;
  rq.setQuestionDepsForTests({
    repo: {
      incident: async () => INC(structuredClone(answers)),
      latestAssessment: async () => ({ id: 'a1', status: 'completed', model: 'qwen3.5:4b', output: original }),
      latestCompleted: async () => ({ id: 'a1', status: 'completed', model: 'qwen3.5:4b', output: original }),
      saveAnswersIfRevision: async (id, rev, patch) => { if ((answers._rev ?? 0) !== rev) return false; answers = patch.reported_symptoms; return true; },
      insertDerived: async (row) => { derived.push(row); return `d${derived.length}`; },
    },
    audit: async () => {}, queueAssessment: async () => { modelCalls += 1; return { status: 'pending' }; }, afterAssessment: async () => {},
  });
  wf.setAgentDepsForTests({ assessOllama: async () => { modelCalls += 1; throw new Error('no model call'); } });
  const res = await rq.submitAnswers({ userId: 'u1', role: 'user' }, '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d', { answers: { can_stand_independently: 'no' } });
  assert.deepEqual([res.reevaluation.mode, res.reevaluation.ai_calls, modelCalls], ['rules_only', 0, 0]);
  const out = derived[0].output;
  assert.deepEqual([out.severity, out.ai_insight.severity, derived[0].provider], ['high', 'high', 'rules']);
  assert.notEqual(original.severity, out.severity);
  assert.match(out.ai_insight.text, /Severity is HIGH because of: reported cannot stand/);
  assert.deepEqual([out.derived_from_assessment_id, out.answers_revision], ['a1', 1]);
  assert.equal(original.ai_insight.severity, original.severity, 'original assessment unchanged');
});

test('API view exposes ai_insight / evidence_parameters; older assessments without them return null', () => {
  const now = run({ ...HEALTHY, can_stand_independently: 'no' });
  const v = presentAssessment({ id: 'a', status: 'completed', provider: 'ollama', model: 'qwen3.5:4b', severity: now.severity, output: now }, INC());
  assert.equal(v.ai_insight.label, 'AI INSIGHT');
  assert.equal(v.ai_insight.severity, v.severity);
  assert.equal(Object.keys(v.evidence_parameters).length, 12);
  const old = presentAssessment({ id: 'b', status: 'completed', provider: 'openrouter', model: 'x:free', severity: 'medium', requires_human_review: true, output: { severity: 'medium' } }, INC());
  assert.deepEqual([old.ai_insight, old.evidence_parameters], [null, null]);
});
