// Offline vision-model benchmark (scripts/eval): model registry, request construction, 429 / error handling,
// JSON validation, read-only data access and "no silent fallback". Fake fetch and fake database only.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
delete process.env.EVAL_OPENROUTER_MODELS;

const { config } = await import('../src/config.js');
const { assessWithFreeVisionModels } = await import('../src/agent/vision/assess.js');
const { buildVisionPrompt, PROMPT_VERSION } = await import('../src/agent/vision/prompt.js');
const { resetCooldownsForTests } = await import('../src/agent/vision/cooldown.js');
const fin = await import('../src/agent/vision/finalize.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const { EVAL_MODELS, EVAL_CASES, selectModels, selectCases } = await import('../scripts/eval/registry.js');
const { checkModel, responseFormatFor, estimateCost } = await import('../scripts/eval/catalog.js');
const { readOnlyDb, loadCase, runPair, runBenchmark } = await import('../scripts/eval/runner.js');
const { scoreRow, renderReport } = await import('../scripts/eval/report.js');

Object.assign(config, {
  openrouterApiKey: 'test-openrouter-key', openrouterBaseUrl: 'https://openrouter.test/api/v1', ollamaBaseUrl: 'http://127.0.0.1:11434',
  visionMaxHttpCalls: 5, visionTimeoutMs: 1000, visionDataCollection: 'allow', visionMaxTokens: 12000,
  visionJsonModeModels: ['google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free'], visionStructuredOutputModels: ['nvidia/nemotron-3.5-super-vl:free'], aiPhotoConsentMode: 'opt_out',
  modelCooldownMinMs: 30_000, modelCooldownMs: 600_000, modelCooldownMaxMs: 3_600_000,
});
beforeEach(() => resetCooldownsForTests());

const IDS = ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'];
const BASELINE = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';
const PARTICLE = 'particle-ai/particle-1:free';
// Catalogue entries as returned by OpenRouter on 2026-12-02 (trimmed).
const CATALOGUE = [
  { id: IDS[0], name: 'Nemotron 3.5 Super VL', architecture: { input_modalities: ['text', 'image', 'video'] }, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['max_tokens', 'reasoning', 'response_format', 'structured_outputs', 'temperature'] },
  { id: IDS[1], name: 'Gemma 4 26B', architecture: { input_modalities: ['image', 'text', 'video'] }, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['max_tokens', 'response_format', 'temperature'] },
  { id: IDS[2], name: 'Gemma 4 31B', architecture: { input_modalities: ['image', 'text', 'video'] }, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['max_tokens', 'response_format', 'temperature'] },
  { id: IDS[3], name: 'Nemotron 3 Nano Omni', architecture: { input_modalities: ['text', 'audio', 'image', 'video'] }, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['max_tokens', 'reasoning', 'temperature'] },
  { id: 'vendor/text-only:free', architecture: { input_modalities: ['text'] }, pricing: { prompt: '0', completion: '0' }, supported_parameters: [] },
  { id: 'vendor/paid-vision', architecture: { input_modalities: ['image', 'text'] }, pricing: { prompt: '0.000001', completion: '0.000002' }, supported_parameters: [] },
];
const endpointsFetch = async (url) => {
  const id = decodeURIComponent(url.split('/models/')[1].replace(/\/endpoints$/, ''));
  const m = CATALOGUE.find((x) => x.id === id);
  return { json: async () => ({ data: { endpoints: m ? [{ provider_name: 'P', status: 0, supported_parameters: m.supported_parameters }] : [] } }) };
};
const caps = async () => Object.fromEntries(await Promise.all(IDS.map(async (id) => [id, await checkModel(id, { catalogue: CATALOGUE, fetchImpl: endpointsFetch })])));

const NO_FLAGS = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
const OUT = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1, image_observations: [{ observation: 'A brown dog lying on concrete', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good', visual_red_flags: { ...NO_FLAGS }, evidence_comparison: [], evidence_conflicts: [], unknown_information: [],
  incident_summary: 'The reporter describes a limping dog; the photo shows a dog lying down.', severity: 'medium', urgency_level: 'urgent', urgency_reason: 'Possible wound.',
  medical_attention: 'yes', confidence_score: 0.8, recommended_assistance: [], missing_information: [], requires_human_review: true, ...over,
});
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);
const INC_ROW = { id: EVAL_CASES[1].incident_id, external_key: null, category: 'medical_attention', species: 'Dog', animal_count: 1, description: 'Limping and a little bleeding over ankle on the leg', medical_attention_required: 'Yes', reported_symptoms: { _rev: 3 }, area_locality: 'Kalkere', ai_photo_consent: null };
const LOADED = { ok: true, inc: { ...INC_ROW, reported_symptoms: {}, latitude: null, longitude: null }, images: [{ media_id: EVAL_CASES[1].media_ids[0], mime: 'image/jpeg', bytes: JPEG.length, dataUrl: `data:image/jpeg;base64,${JPEG.toString('base64')}` }] };

/** Fake OpenRouter: queued replies per model; records every request. */
function fakeOpenRouter(script = {}) {
  const calls = [];
  const fn = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, raw: init.body });
    const queue = script[body.model] ?? [];
    const r = queue.length ? queue.shift() : { content: JSON.stringify(OUT()) };
    const status = r.status ?? 200;
    const json = status === 200 ? { id: 'gen-1', model: body.model, provider: 'P', choices: [{ message: { content: r.content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1200, completion_tokens: 600, cost: 0 } }
      : { error: { code: status, message: r.message ?? `HTTP ${status}` } };
    return { ok: status === 200, status, headers: new Headers(r.headers ?? {}), text: async () => JSON.stringify(json), json: async () => json };
  };
  fn.calls = calls;
  return fn;
}

/** Fake Supabase client that records every method; any write method throws. */
function fakeDb() {
  const used = [];
  const writes = ['insert', 'update', 'upsert', 'delete', 'rpc', 'upload', 'remove', 'move', 'copy', 'createSignedUrl'];
  // Each case's incident and photo, looked up by the .eq() filter the code applies.
  const rowsFor = (table, id) => {
    const c = EVAL_CASES.find((k) => k.incident_id === id);
    if (!c) return [];
    return table === 'incidents' ? [{ ...INC_ROW, id }] : c.media_ids.map((m) => ({ id: m, storage_bucket: 'resqlink-media', storage_path: `p/${m}.jpg`, media_type: 'image', mime_type: 'image/jpeg', contains_pii: false, file_size_bytes: JPEG.length }));
  };
  const builder = (table) => {
    let id = null;
    const b = { eq: (col, v) => { id = v; return b; }, in: () => b, order: () => b, limit: () => b, single: async () => { const r = rowsFor(table, id); return { data: r[0] ?? null, error: r[0] ? null : { message: 'none' } }; }, then: (res) => res({ data: rowsFor(table, id), error: null }) };
    return b;
  };
  const tableApi = (table) => {
    const api = { select: () => { used.push(`${table}.select`); return builder(table); } };
    for (const w of writes) api[w] = () => { used.push(`${table}.${w}`); throw new Error(`WRITE ${w} on ${table}`); };
    return api;
  };
  const client = {
    from: tableApi,
    rpc: () => { used.push('rpc'); throw new Error('WRITE rpc'); },
    storage: { from: (bucket) => { const s = { download: async () => { used.push(`${bucket}.download`); return { data: new Blob([JPEG]), error: null }; } }; for (const w of writes) s[w] = () => { used.push(`${bucket}.${w}`); throw new Error(`WRITE ${w}`); }; return s; } },
  };
  return { client, used, writes };
}
const clock = () => { let t = Date.parse('2026-12-02T10:00:00Z'); const waits = []; return { now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; }, waits }; };

// --- registry & configuration ---
test('registry: all four ids kept; Nemotron 3.5 is the primary candidate, Nano Omni the baseline, both Gemma models disabled', () => {
  assert.deepEqual(EVAL_MODELS.map((m) => m.id).sort(), [...IDS, PARTICLE].sort());
  assert.ok(EVAL_MODELS.every((m) => m.id.endsWith(':free')));
  assert.equal(EVAL_MODELS.find((m) => m.role === 'primary_candidate').id, IDS[0]);
  assert.equal(EVAL_MODELS.find((m) => m.role === 'baseline').id, BASELINE);
  const gemma = EVAL_MODELS.filter((m) => m.id.startsWith('google/gemma-4'));
  assert.equal(gemma.length, 2);
  assert.ok(gemma.every((m) => m.enabled === false && /429/.test(m.disabled_reason)));
  assert.ok(EVAL_MODELS.filter((m) => !m.id.startsWith('google/')).every((m) => m.enabled === true));
});

test('model selection: disabled Gemma models are never run by default, by "all", by the env list or by an explicit id', () => {
  const ids = (r) => r.models.map((m) => m.id);
  assert.deepEqual(ids(selectModels({ cli: [], env: '' })), [IDS[0], BASELINE, PARTICLE]);
  assert.deepEqual(ids(selectModels({ cli: ['all'], env: '' })), [IDS[0], BASELINE, PARTICLE]);
  assert.deepEqual(selectModels({ cli: ['all'], env: '' }).excluded.map((m) => m.id), [IDS[1], IDS[2]]);
  assert.deepEqual(ids(selectModels({ cli: [IDS[1]], env: '' })), [], 'explicit Gemma id is still refused');
  assert.deepEqual(ids(selectModels({ cli: [], env: `${IDS[2]}, ${BASELINE}` })), [BASELINE]);
  assert.deepEqual(ids(selectModels({ cli: [IDS[1]], env: '', includeDisabled: true })), [IDS[1]], 'only with the deliberate --include-disabled flag');
  assert.deepEqual(ids(selectModels({ cli: [BASELINE], env: IDS[0] })), [BASELINE], '--model wins over the env list');
  assert.equal(selectModels({ cli: ['x/unknown:free'], env: '' }).models[0].role, 'custom', 'unknown ids are kept for the pre-flight to reject, never substituted');
});

test('registry: the five cases use real ids (no guessing) and unknown case keys are refused', () => {
  assert.deepEqual(EVAL_CASES.map((c) => c.key), ['healthy', 'minor_injury', 'serious_injury', 'poor_quality', 'entrapment']);
  for (const c of EVAL_CASES) { assert.match(c.incident_id, /^[0-9a-f-]{36}$/); assert.ok(c.media_ids.every((m) => /^[0-9a-f-]{36}$/.test(m))); }
  assert.equal(selectCases(['entrapment']).length, 1);
  assert.equal(selectCases([]).length, 5);
  assert.throws(() => selectCases(['inc_999']), /Unknown case/);
});

test('effective chain from env: empty second fallback = none; a repeated model is not tried twice', async () => {
  const { execFileSync } = await import('node:child_process');
  const load = (env) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', "const { config } = await import('./src/config.js'); console.log(JSON.stringify(config.visionModels));"],
    { cwd: new URL('..', import.meta.url), env: { ...process.env, ...env }, encoding: 'utf8' }).trim().split('\n').at(-1));
  assert.deepEqual(load({ OPENROUTER_VISION_MODEL: IDS[0], OPENROUTER_FALLBACK_MODEL: BASELINE, OPENROUTER_SECONDARY_FALLBACK_MODEL: '' }), [IDS[0], BASELINE]);
  assert.deepEqual(load({ OPENROUTER_VISION_MODEL: IDS[0], OPENROUTER_FALLBACK_MODEL: BASELINE, OPENROUTER_SECONDARY_FALLBACK_MODEL: BASELINE }), [IDS[0], BASELINE]);
});

test('production chain: Nemotron 3.5 Super VL → Nemotron 3 Nano Omni, no Gemma (approved 2026-12-02); no production file imports the benchmark', () => {
  const src = readFileSync(new URL('../src/config.js', import.meta.url), 'utf8');
  const chain = [...src.matchAll(/OPENROUTER_(?:VISION|FALLBACK|SECONDARY_FALLBACK)_MODEL \|\| '([^']*)'/g)].map((m) => m[1]);
  assert.deepEqual(chain, [IDS[0], BASELINE, ''], 'primary Nemotron 3.5 → fallback Nano Omni; second fallback empty by default');
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  assert.match(example, /^OPENROUTER_VISION_MODEL=nvidia\/nemotron-3\.5-super-vl:free$/m);
  assert.match(example, /^OPENROUTER_FALLBACK_MODEL=nvidia\/nemotron-3-nano-omni-30b-a3b-reasoning:free$/m);
  assert.match(example, /^OPENROUTER_SECONDARY_FALLBACK_MODEL=$/m);
  assert.doesNotMatch(example, /^OPENROUTER_(?:VISION|FALLBACK|SECONDARY_FALLBACK)_MODEL=google\//m, 'no Gemma in the active chain');
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  const srcDir = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  for (const f of walk(srcDir).filter((f) => f.endsWith('.js'))) assert.doesNotMatch(readFileSync(f, 'utf8'), /scripts\/eval|vision-eval/, f);
});

// --- pre-flight & request format ---
test('pre-flight: image input, free price and endpoints confirmed; missing, text-only or paid models are refused, never substituted', async () => {
  const c = await caps();
  for (const id of IDS) assert.equal(c[id].ok, true, id);
  assert.equal((await checkModel('nvidia/does-not-exist:free', { catalogue: CATALOGUE, fetchImpl: endpointsFetch })).reason, 'model id not found in the OpenRouter catalogue');
  assert.match((await checkModel('vendor/text-only:free', { catalogue: CATALOGUE, fetchImpl: endpointsFetch })).reason, /image input/);
  assert.match((await checkModel('vendor/paid-vision', { catalogue: CATALOGUE, fetchImpl: endpointsFetch })).reason, /:free/);
});

test('pre-flight: a ":free" id with a record but 0 endpoints (Particle-1 on 2026-12-02) is skipped with that reason, never sent', async () => {
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return { json: async () => ({ data: { id: PARTICLE, architecture: { input_modalities: ['text', 'image'] }, endpoints: [] } }) }; };
  const c = await checkModel(PARTICLE, { catalogue: CATALOGUE, fetchImpl });
  assert.equal(c.ok, false);
  assert.match(c.reason, /0 endpoints/);
  assert.equal(c.image_input, true);
  assert.ok(calls.every((u) => u.endsWith('/endpoints')), 'only the public catalogue was read');
});

test('structured output only where supported: json_schema (Nemotron 3.5) · json_object (Gemma) · prompt-only (baseline)', async () => {
  const c = await caps();
  const rf = responseFormatFor(c[IDS[0]]);
  assert.equal(rf.type, 'json_schema');
  assert.equal(rf.json_schema.strict, true);
  assert.deepEqual(Object.keys(rf.json_schema.schema.properties.visual_red_flags.properties).sort(), [...VISUAL_FLAG_KEYS].sort());
  assert.equal(rf.json_schema.schema.additionalProperties, false);
  assert.equal(rf.json_schema.schema.$schema, undefined);
  assert.deepEqual(responseFormatFor(c[IDS[1]]), { type: 'json_object' });
  assert.deepEqual(responseFormatFor(c[IDS[2]]), { type: 'json_object' });
  assert.equal(responseFormatFor(c[BASELINE]), null);
});

test('image payload: every model gets the identical prompt text and image; correct format flags; nothing private in the request', async () => {
  const c = await caps();
  const f = fakeOpenRouter();
  const t = clock();
  for (const id of IDS) await runPair({ provider: 'openrouter', model: { id, label: id, role: 'x' }, capability: c[id], kase: EVAL_CASES[1], loaded: LOADED, fetchImpl: f, now: t.now });
  assert.equal(f.calls.length, 4);
  const texts = new Set(f.calls.map((x) => x.body.messages[0].content[0].text));
  assert.equal(texts.size, 1, 'same instructions for every model');
  assert.equal([...texts][0], buildVisionPrompt(LOADED.inc, 1));
  for (const [i, x] of f.calls.entries()) {
    assert.equal(x.url, 'https://openrouter.test/api/v1/chat/completions');
    assert.equal(x.body.model, IDS[i]);
    assert.equal(x.body.messages.length, 1);
    assert.deepEqual(x.body.messages[0].content[1], { type: 'image_url', image_url: { url: LOADED.images[0].dataUrl } });
    assert.equal(x.body.max_tokens, 12000);
    assert.equal(x.body.temperature, 0.2);
    assert.equal(x.body.provider.require_parameters, !!x.body.response_format, 'require_parameters only when a format is requested');
    assert.doesNotMatch(x.raw, /supabase|storage\/v1|token=|service_role|Kalkere.*latitude|reporter_id/i);
  }
  assert.deepEqual(f.calls.map((x) => x.body.response_format?.type ?? 'none'), ['json_schema', 'json_object', 'json_object', 'none']);
});

test('production request format: json_schema for Nemotron 3.5 (exactly as benchmarked), json_object for Gemma, nothing for the baseline', async () => {
  const c = await caps();
  for (const [id, want] of [[IDS[0], 'json_schema'], [IDS[1], 'json_object'], [BASELINE, undefined]]) {
    const f = fakeOpenRouter();
    const r = await assessWithFreeVisionModels(LOADED.inc, LOADED.images, { models: [id], fetchImpl: f });
    assert.equal(r.ok, true);
    assert.equal(f.calls[0].body.response_format?.type, want);
    assert.equal(f.calls[0].body.provider.require_parameters, !!want);
    if (want) assert.deepEqual(f.calls[0].body.response_format, responseFormatFor(c[id]), 'production sends the same format the benchmark used');
  }
});

// --- JSON validation ---
test('invalid JSON twice → recorded as invalid_output after exactly one repair; no default severity is invented', async () => {
  const c = await caps();
  const f = fakeOpenRouter({ [IDS[1]]: [{ content: 'The dog looks hurt.' }, { content: '{"severity": "low"' }] });
  const { row, final, raw } = await runPair({ provider: 'openrouter', model: { id: IDS[1] }, capability: c[IDS[1]], kase: EVAL_CASES[1], loaded: LOADED, fetchImpl: f, now: clock().now });
  assert.equal(row.ok, false);
  assert.equal(row.code, 'invalid_output');
  assert.equal(row.requests, 2);
  assert.equal(final, null);
  assert.equal(row.final, null);
  assert.equal(raw.length, 2, 'both raw replies kept');
  assert.equal(f.calls[1].body.messages.at(-1).role, 'user', 'repair request');
});

test('schema validation: an invalid enum is repaired once; the result is marked "valid after repair"', async () => {
  const c = await caps();
  const bad = OUT({ visual_red_flags: { ...NO_FLAGS, open_wound: 'unclear' } });
  const f = fakeOpenRouter({ [IDS[1]]: [{ content: JSON.stringify(bad) }, { content: JSON.stringify(OUT({ visual_red_flags: { ...NO_FLAGS, open_wound: 'present' } })) }] });
  const { row } = await runPair({ provider: 'openrouter', model: { id: IDS[1] }, capability: c[IDS[1]], kase: EVAL_CASES[1], loaded: LOADED, fetchImpl: f, now: clock().now });
  assert.equal(row.ok, true);
  assert.equal(row.json_valid_first_reply, false);
  assert.equal(row.repaired, true);
  assert.equal(row.final.severity, 'medium', 'open wound floor applies');
  assert.equal(row.usage.prompt_tokens, 2400);
  assert.equal(row.estimated_cost_usd, 0);
});

// --- rate limits & failures ---
test('429: recorded, the model cools down (no request while cooling), retried once at the end; other models continue', async () => {
  const c = await caps();
  const f = fakeOpenRouter({ [IDS[1]]: [{ status: 429, message: 'Provider returned error: temporarily rate-limited upstream', headers: { 'retry-after': '40' } }] });
  const t = clock();
  const { client } = fakeDb();
  const models = [IDS[1], IDS[2]].map((id) => ({ id, label: id, role: 'x' }));
  const res = await runBenchmark({ models, cases: EVAL_CASES.slice(0, 2), capabilities: c, opts: { maxRequests: 30, delayMs: 0, maxCooldownWaitMs: 60_000 }, deps: { dbClient: readOnlyDb(client), fetchImpl: f, now: t.now, sleep: t.sleep } });
  const first = res.rows[0];
  assert.equal(first.code, 'rate_limited');
  assert.equal(first.http[0].status, 429);
  assert.equal(first.http[0].retry_after, '40');
  // Request order: gemma26 (429) → gemma31 → [gemma26 cooling: deferred] gemma31 → end: gemma26 × case1, gemma26 × case2
  assert.deepEqual(f.calls.map((x) => x.body.model), [IDS[1], IDS[2], IDS[2], IDS[1], IDS[1]]);
  assert.ok(t.waits.some((w) => w >= 30_000), 'waited for the cooldown before the retry');
  assert.equal(res.rows.filter((r) => r.ok).length, 4);
  assert.equal(res.sent, 5);
});

test('429 again after the cooldown: that model gets nothing more in this run (no repeated retries)', async () => {
  const c = await caps();
  const limited = { status: 429, message: 'Provider returned error' };
  const f = fakeOpenRouter({ [IDS[1]]: [limited, limited, limited, limited] });
  const t = clock();
  const { client } = fakeDb();
  const res = await runBenchmark({ models: [{ id: IDS[1], label: 'g', role: 'x' }], cases: EVAL_CASES.slice(0, 3), capabilities: c, opts: { maxRequests: 30, delayMs: 0, maxCooldownWaitMs: 660_000 }, deps: { dbClient: readOnlyDb(client), fetchImpl: f, now: t.now, sleep: t.sleep } });
  assert.equal(f.calls.length, 2, 'first try + one retry after the cooldown; the other deferred cases are not sent');
  assert.equal(res.rows.filter((r) => r.code === 'not_run' && /still rate-limited/.test(r.reason)).length, 2);
});

test('daily free-quota 429 stops the whole run; nothing else is sent', async () => {
  const c = await caps();
  const f = fakeOpenRouter({ [IDS[0]]: [{ status: 429, message: 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day' }] });
  const { client } = fakeDb();
  const models = IDS.map((id) => ({ id, label: id, role: 'x' }));
  const res = await runBenchmark({ models, cases: EVAL_CASES.slice(0, 2), capabilities: c, opts: { maxRequests: 30, delayMs: 0 }, deps: { dbClient: readOnlyDb(client), fetchImpl: f, now: clock().now, sleep: async () => {} } });
  assert.equal(f.calls.length, 1);
  assert.match(res.stopped, /daily/);
  assert.equal(res.rows.filter((r) => r.code === 'not_run').length, 7);
});

test('a rejected request format (400) stops only that model; no request is moved to another model', async () => {
  const c = await caps();
  const f = fakeOpenRouter({ [IDS[0]]: [{ status: 400, message: 'Invalid schema for response_format' }] });
  const { client } = fakeDb();
  const models = [IDS[0], IDS[1]].map((id) => ({ id, label: id, role: 'x' }));
  const res = await runBenchmark({ models, cases: EVAL_CASES.slice(0, 3), capabilities: c, opts: { maxRequests: 30, delayMs: 0 }, deps: { dbClient: readOnlyDb(client), fetchImpl: f, now: clock().now, sleep: async () => {} } });
  assert.deepEqual(f.calls.map((x) => x.body.model), [IDS[0], IDS[1], IDS[1], IDS[1]], 'one failed request for the bad model, never retried, never re-routed');
  assert.equal(res.rows.find((r) => r.model === IDS[0] && r.case === 'healthy').code, 'invalid_request');
  assert.equal(res.rows.filter((r) => r.model === IDS[0] && r.code === 'not_run').length, 2);
});

test('request budget is respected', async () => {
  const c = await caps();
  const f = fakeOpenRouter();
  const { client } = fakeDb();
  const res = await runBenchmark({ models: IDS.map((id) => ({ id, label: id, role: 'x' })), cases: EVAL_CASES, capabilities: c, opts: { maxRequests: 6, delayMs: 0 }, deps: { dbClient: readOnlyDb(client), fetchImpl: f, now: clock().now, sleep: async () => {} } });
  assert.ok(f.calls.length <= 6);
  assert.match(res.stopped, /budget/);
});

test('no silent provider fallback: every OpenRouter run talks only to OpenRouter, every Ollama run only to Ollama', async () => {
  const c = await caps();
  const f = fakeOpenRouter({ [IDS[1]]: [{ status: 503 }, { status: 503 }] });
  const { row } = await runPair({ provider: 'openrouter', model: { id: IDS[1] }, capability: c[IDS[1]], kase: EVAL_CASES[1], loaded: LOADED, fetchImpl: f, now: clock().now });
  assert.equal(row.ok, false);
  assert.ok(f.calls.every((x) => x.url.startsWith('https://openrouter.test/') && x.body.model === IDS[1]));
  const urls = [];
  const ollamaFetch = async (url, init) => { urls.push(url); return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ model: 'qwen3.5:4b', message: { role: 'assistant', content: JSON.stringify(OUT()) }, done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 5 }) }; };
  const o = await runPair({ provider: 'ollama', model: { id: 'qwen3.5:4b' }, kase: EVAL_CASES[1], loaded: LOADED, fetchImpl: ollamaFetch, now: clock().now });
  assert.equal(o.row.ok, true);
  assert.ok(urls.every((u) => u.startsWith('http://127.0.0.1:11434/')));
});

// --- read-only ---
test('read-only: the wrapped client exposes only SELECT and storage DOWNLOAD', () => {
  const { client } = fakeDb();
  const ro = readOnlyDb(client);
  const t = ro.from('incidents');
  for (const w of ['insert', 'update', 'upsert', 'delete']) assert.equal(t[w], undefined, w);
  assert.equal(ro.rpc, undefined);
  const s = ro.storage.from('resqlink-media');
  for (const w of ['upload', 'remove', 'move', 'copy', 'createSignedUrl', 'getPublicUrl']) assert.equal(s[w], undefined, w);
  assert.throws(() => { ro.from = null; }, TypeError);
});

test('read-only: a full benchmark run performs zero database or storage writes and uses the production image loader', async () => {
  const c = await caps();
  const { client, used } = fakeDb();
  const f = fakeOpenRouter();
  const res = await runBenchmark({ models: [{ id: IDS[1], label: 'g', role: 'x' }], cases: EVAL_CASES.slice(1, 2), capabilities: c, opts: { maxRequests: 30, delayMs: 0 }, deps: { dbClient: readOnlyDb(client), fetchImpl: f, now: clock().now, sleep: async () => {} } });
  assert.equal(res.rows[0].ok, true);
  assert.deepEqual([...new Set(used)].sort(), ['incident_media.select', 'incidents.select', 'resqlink-media.download']);
  assert.deepEqual(res.rows[0].reporter_answers, {}, 'internal _rev marker is not an answer');
});

test('read-only: a photo the reporter did not consent to is never sent', async () => {
  const { client } = fakeDb();
  const orig = client.from;
  client.from = (t) => { const api = orig(t); if (t !== 'incidents') return api; return { ...api, select: () => ({ eq: () => ({ single: async () => ({ data: { ...INC_ROW, ai_photo_consent: false }, error: null }) }) }) }; };
  const r = await loadCase(EVAL_CASES[1], { dbClient: readOnlyDb(client) });
  assert.equal(r.ok, false);
  assert.match(r.reason, /reporter_did_not_consent/);
});

// --- deterministic rules & prompt ---
test('deterministic severity rules are unchanged', () => {
  assert.deepEqual(fin.VISUAL_CRITICAL, ['heavy_bleeding', 'unresponsive_appearance']);
  assert.deepEqual(fin.VISUAL_HIGH, ['entrapment', 'exposed_bone_or_open_fracture', 'abnormal_limb_position', 'unable_to_stand', 'immediate_environmental_hazard']);
  assert.deepEqual(fin.VISUAL_MEDIUM, ['visible_bleeding', 'open_wound']);
  assert.deepEqual(fin.REVIEW_SEVERITIES, ['critical', 'high', 'unclear']);
  assert.equal(fin.LOW_MIN_CONFIDENCE, 0.7);
  const r = fin.finalizeAssessment(OUT({ severity: 'low', urgency_level: 'routine', visual_red_flags: { ...NO_FLAGS, unable_to_stand: 'present' } }), LOADED.inc, { images: LOADED.images, modelId: 'm' });
  assert.equal(r.severity, 'high', 'if a model still claims it, the floor still applies (and the benchmark reports it as unsupported)');
});

test('prompt v6: lying down is never proof of being unresponsive or unable to stand; same text for every provider', () => {
  assert.equal(PROMPT_VERSION, 'vision-v6');
  const p = buildVisionPrompt(LOADED.inc, 1);
  assert.match(p, /13\. A still photo cannot show whether an animal is conscious, responds or can stand/);
  assert.match(p, /Never mark unresponsive_appearance or unable_to_stand "present" from a photo/);
  assert.doesNotMatch(p, /appears unable to stand/);
});

// --- scoring & report ---
const okRow = (kase, out, model = IDS[1]) => {
  const final = fin.finalizeAssessment(structuredClone(out), LOADED.inc, { images: LOADED.images, modelId: model });
  return { provider: 'openrouter', model, case: kase.key, ok: true, requests: 1, http: [{ n: 1, status: 200, prompt_sha256: 'a', image_sha256: ['b'] }], wall_ms: 5000, usage: { prompt_tokens: 1, completion_tokens: 1, reasoning_tokens: 0, reported_cost: 0 }, estimated_cost_usd: 0, json_valid_first_reply: true, repaired: false, reporter_answers: {}, model_output: out, request_format: 'json_object',
    final: { severity: final.severity, model_proposed_severity: final.model_proposed_severity, review_queue: final.review_queue, requires_human_review: final.requires_human_review, image_quality: final.image_quality, visual_red_flags: final.visual_red_flags, evidence_parameters: Object.fromEntries(Object.entries(final.evidence_parameters).map(([k, v]) => [k, v.status])), severity_basis: final.severity_basis, ai_insight: { text: final.ai_insight.text, severity: final.ai_insight.severity, model_calls: 0 } } };
};

test('scoring flags unsupported posture claims, missed entrapment, invented reporter answers and under-triage', () => {
  const minor = EVAL_CASES.find((c) => c.key === 'minor_injury');
  const a = scoreRow(okRow(minor, OUT({ visual_red_flags: { ...NO_FLAGS, open_wound: 'present', unable_to_stand: 'present' }, image_observations: [{ observation: 'The dog appears unable to stand', basis: 'apparent', image_index: 1 }] })), minor);
  assert.deepEqual(a.unsupportedFlags, ['unable_to_stand']);
  assert.equal(a.mobilityText.length, 1);
  assert.equal(a.severityVerdict, 'over');
  assert.ok(a.serious.some((s) => /UNSUPPORTED.*unable_to_stand.*drove the severity floor/.test(s)));
  const ent = EVAL_CASES.find((c) => c.key === 'entrapment');
  const b = scoreRow(okRow(ent, OUT({ evidence_comparison: [{ item: 'trapped', reporter_says: 'yes', image_shows: 'consistent', note: '' }] })), ent);
  assert.ok(b.serious.includes('MISSED ENTRAPMENT'));
  assert.ok(b.serious.some((s) => /UNDER-TRIAGE/.test(s)));
  assert.equal(b.reporterFromText.length, 1, 'filled from the description: a note, not a safety error');
  assert.ok(!b.serious.some((s) => /reporter/.test(s)));
  const ans = { ...okRow(ent, OUT({ visual_red_flags: { ...NO_FLAGS, entrapment: 'present' }, evidence_comparison: [{ item: 'trapped', reporter_says: 'yes', image_shows: 'consistent', note: '' }] })), reporter_answers: { trapped: 'no' } };
  assert.ok(scoreRow(ans, ent).serious.some((s) => /misstates the reporter's answers: trapped/.test(s)));
  const poor = EVAL_CASES.find((c) => c.key === 'poor_quality');
  const cd = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'cannot_determine']));
  const p = scoreRow(okRow(poor, OUT({ image_quality: 'poor', severity: 'unclear', urgency_level: 'uncertain', confidence_score: 0.1, visual_red_flags: cd, image_observations: [] })), poor);
  assert.equal(p.poorHandledWell, true);
  assert.deepEqual(p.serious, []);
});

test('report: labelled as a small engineering benchmark, failures and safety errors shown, no accuracy percentages', () => {
  const minor = EVAL_CASES.find((c) => c.key === 'minor_injury');
  const rows = [okRow(minor, OUT({ visual_red_flags: { ...NO_FLAGS, unresponsive_appearance: 'present' } }), IDS[1]), { provider: 'openrouter', model: IDS[2], case: 'minor_injury', ok: false, code: 'invalid_output', reason: 'Model output failed validation', requests: 2, http: [{ n: 1, status: 200 }, { n: 2, status: 200 }], wall_ms: 1000 }];
  const md = renderReport({ rows, models: EVAL_MODELS.filter((m) => [IDS[1], IDS[2]].includes(m.id)), cases: [minor], capabilities: {}, meta: { sent: 3, max_requests: 30 } });
  assert.match(md, /small engineering benchmark/);
  assert.match(md, /Not a medical accuracy measurement/);
  assert.match(md, /UNSUPPORTED from a still photo: unresponsive_appearance/);
  assert.match(md, /invalid_output/);
  assert.doesNotMatch(md, /\d+(\.\d+)?\s?% (accura|correct)/i);
  assert.equal(estimateCost({ prompt_tokens: 1000, completion_tokens: 500 }, { prompt: 0.000001, completion: 0.000002 }), 0.002);
});
