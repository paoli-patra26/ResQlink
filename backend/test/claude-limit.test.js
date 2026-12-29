// ANTHROPIC_MAX_REPORTS: a hard limit on how many reports use paid Claude calls. Fake store and models; no network, no key.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';

const { claudeKeyProblem, cleanKey, config, wholeNumber } = await import('../src/config.js');
const { createStore } = await import('../src/agent/vision/store.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const { analyzeSuspiciousContent } = await import('../src/services/fraud.js');
const wf = await import('../src/agent/workflow.js');

const OUT = {
  animal_type: 'Dog', animal_count: 1, image_observations: [], image_quality: 'good',
  visual_red_flags: Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible'])),
  evidence_comparison: [], evidence_conflicts: [], unknown_information: [], incident_summary: 'A dog.', severity: 'medium',
  urgency_level: 'urgent', urgency_reason: 'Needs checking.', medical_attention: 'unsure', confidence_score: 0.8,
  recommended_assistance: ['animal_rescuer'], missing_information: [], requires_human_review: false,
};
const CLAUDE_OK = { ok: true, output: OUT, model: 'claude-opus-5-5', attempts: [{ model: 'claude-opus-5-5', ok: true }] };
const INC = (id) => ({
  id, category: 'medical_attention', description: 'Dog near the road.', species: 'Dog', animal_count: 1,
  medical_attention_required: 'Unsure', reported_symptoms: {}, latitude: null, longitude: null, rescue_status: 'Reported',
});

let rows; let calls; let coordinated;
/** Chainable Supabase stand-in for the real countClaudeRuns() query. */
const client = (result) => () => ({ from: () => ({ select: () => ({ eq: (col, v) => ({ limit: async () => result?.(col, v) ?? { data: [...rows.values()].filter((r) => r[col] === v), error: null } }) }) }) });

function setup({ claude = CLAUDE_OK, count = createStore(client()).countClaudeRuns } = {}) {
  wf.setAgentDepsForTests({
    store: {
      async insertPending(incident_id) { const row = { id: `a${rows.size + 1}`, incident_id, status: 'pending' }; rows.set(row.id, row); return { row }; },
      async claim(id) { return Object.assign(rows.get(id), { status: 'processing' }); },
      async update(id, patch) { return Object.assign(rows.get(id), patch); },
      async mediaIds() { return []; },
      countClaudeRuns: count,
    },
    getIncident: async (id) => INC(id), loadImages: async () => ({ images: [], skipped: [] }),
    assessAnthropic: async () => { calls.push('claude'); return claude; },
    assessVision: async () => { calls.push('free'); return { ok: true, output: OUT, model: 'x:free', attempts: [{ model: 'x:free', ok: true }] }; },
    connectMcp: async () => ({ mcp: {}, close: async () => {} }),
    coordinate: async (_i, _f, _m, _l, opts) => { coordinated.push(opts.assessedBy); return { summary: 'ok', complete: true }; },
    audit: async () => {}, log: () => {}, afterAssessment: async () => {},
  });
}
const report = async (n) => { for (let i = 0; i < n; i++) await wf.queueAssessment(`inc-${rows.size + 1}`); await wf.drainAgentQueue(); return [...rows.values()].at(-1); };

beforeEach(() => {
  rows = new Map(); calls = []; coordinated = [];
  Object.assign(config, { aiProviderSetting: 'anthropic', anthropicApiKey: 'test', openrouterApiKey: 'test', anthropicModel: 'claude-opus-5-5', anthropicMaxReports: 10, visionMinIntervalMs: 0 });
});

test('the first 10 reports use Claude; the 11th and 12th use the free models, for coordination too', async () => {
  setup();
  const last = await report(12);
  assert.deepEqual(calls, [...Array(10).fill('claude'), 'free', 'free']);
  assert.deepEqual(coordinated, [...Array(10).fill('anthropic'), 'openrouter', 'openrouter']);
  assert.deepEqual([last.status, last.provider], ['completed', 'openrouter']);
});

test('over the limit without an OpenRouter key: skipped with the reason, never Claude', async () => {
  Object.assign(config, { openrouterApiKey: '', anthropicMaxReports: 1 });
  setup();
  const last = await report(2);
  assert.deepEqual(calls, ['claude']);
  assert.deepEqual([last.status, last.provider], ['skipped', 'rules']);
  assert.match(last.error, /limited to 1 reports/);
});

test('timeouts and interrupted runs use a slot; requests the API rejected (wrong key) do not', async () => {
  const count = createStore(client()).countClaudeRuns;
  const add = (id, attempts, provider = 'anthropic') => rows.set(id, { id, provider, attempts });
  add('ok', [{ ok: true }]); add('timeout', [{ ok: false, status: null }]); add('interrupted', []); add('interrupted-null', null);
  add('wrong-key', [{ ok: false, status: 401 }]); add('free', [{ ok: true }], 'openrouter');
  assert.equal(await count(), 4);
});

test('the slot is taken before the paid call', async () => {
  setup();
  let during;
  wf.setAgentDepsForTests({ assessAnthropic: async () => { during = [...rows.values()][0].provider; return CLAUDE_OK; } });
  await report(1);
  assert.equal(during, 'anthropic');
});

test('if the count cannot be read, Claude is not used', async () => {
  setup({ count: createStore(client(() => ({ data: null, error: { code: 'x' } }))).countClaudeRuns });
  await report(1);
  assert.deepEqual(calls, ['free']);
});

test('a missing, blank or mistyped limit falls back to 10 instead of removing the limit; 0 turns Claude off', () => {
  for (const v of [undefined, '', 'ten', '-1', '1e9']) assert.equal(wholeNumber(v, 10), 10, String(v));
  assert.deepEqual([wholeNumber('0', 10), wholeNumber(' 25 ', 10)], [0, 25]);
});

test('the fraud check never calls Claude', async () => {
  Object.assign(config, { openrouterApiKey: '' });
  const r = await analyzeSuspiciousContent({ description: 'x' }, [], async () => { throw new Error('no request expected'); });
  assert.equal(r.ai_status, 'skipped');
});

test('paste mistakes around a key are repaired; a correct key is unchanged', () => {
  const key = `sk-ant-api03-${'Ab_9-'.repeat(18)}AA`;
  for (const v of [key, `"${key}"`, `'${key}'`, `${key}\n`, ` ${key} `, `ANTHROPIC_API_KEY=${key}`, `ANTHROPIC_API_KEY="${key}"`, `${key.slice(0, 40)}\n${key.slice(40)}`]) assert.equal(cleanKey(v), key);
  assert.equal(cleanKey(undefined), '');
  assert.equal(claudeKeyProblem(key), null);
});

test('a 401 says what is wrong with the key and never shows it', () => {
  const e401 = Anthropic.APIError.generate(401, { error: { message: 'invalid x-api-key' } }, 'x', new Headers());
  for (const [key, want] of [['sk-or-v1-SECRET', /OpenRouter key/], ['sk-ant-oat01-SECRET', /login token/], ['sk-ant-admin01-SECRET', /Admin key/], ['SECRET', /start with sk-ant-/], ['sk-ant-api03-SECRET', /create a new key/]]) {
    config.anthropicApiKey = key;
    const reason = wf.claudeErrorReason(e401);
    assert.match(reason, want);
    assert.match(reason, /401/);
    assert.ok(!reason.includes('SECRET'));
  }
});
