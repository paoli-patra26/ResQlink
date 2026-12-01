// OpenRouter provider tests: a fake fetch, never the network, never a real key.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { config, resolveAiProvider } = await import('../src/config.js');
const { coordinateViaOpenRouter, OpenRouterError, openrouterChat, classifyStatus } = await import('../src/agent/openrouter.js');
const { resolveCoordinationProvider } = await import('../src/config.js');

// Test-only values (never a real key); restored by nothing because each test file runs in its own process.
config.openrouterApiKey = 'test-openrouter-key';
config.openrouterModel = 'test/coordination-model';
config.openrouterBaseUrl = 'https://openrouter.test/api/v1';
config.agentMaxToolCalls = 8;
config.agentAutoNotify = true;

const VALID = {
  incident_summary: 'A dog appears unable to walk near a bus stop.', incident_category: 'medical_attention', incident_subtype: null,
  animal_type: 'Dog', animal_count: 1, observed_conditions: [{ condition: 'appears unable to walk', evidence: 'reporter_stated' }],
  medical_attention_required: 'yes', urgency_level: 'high', urgency_reason: 'Reported unable to walk.',
  recommended_help_types: ['medical_rescuer', 'veterinary_clinic'], missing_information: [], ambiguities: [],
  follow_up_question: null, confidence: 0.7, requires_human_review: true,
};
const INC = {
  id: '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d', category: 'medical_attention', description: 'Dog cannot walk near the bus stop',
  species: 'Dog', medical_attention_required: 'Yes', latitude: 12.93, longitude: 77.62, location_precision: 'Exact',
  reporter_id: 'secret-reporter-uuid', rescue_status: 'Reported',
};

/** Fake fetch returning queued responses and recording requests. */
function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  fn.calls = calls;
  return fn;
}
const reply = (message, finish_reason = 'stop') => ({ status: 200, body: { model: 'anthropic/claude-opus-5.5', choices: [{ message, finish_reason }] } });

test('provider resolution: auto prefers OpenRouter, explicit choice needs its key, none disables', () => {
  const base = { aiProviderSetting: 'auto', openrouterApiKey: '', anthropicApiKey: '' };
  assert.equal(resolveAiProvider(base), null);
  assert.equal(resolveAiProvider({ ...base, anthropicApiKey: 'a' }), 'anthropic');
  assert.equal(resolveAiProvider({ ...base, openrouterApiKey: 'o' }), 'openrouter');
  assert.equal(resolveAiProvider({ ...base, openrouterApiKey: 'o', anthropicApiKey: 'a' }), 'openrouter');
  assert.equal(resolveAiProvider({ ...base, aiProviderSetting: 'anthropic', openrouterApiKey: 'o', anthropicApiKey: 'a' }), 'anthropic');
  assert.equal(resolveAiProvider({ ...base, aiProviderSetting: 'openrouter', anthropicApiKey: 'a' }), null);
  assert.equal(resolveAiProvider({ ...base, aiProviderSetting: 'none', openrouterApiKey: 'o' }), null);
});

test('coordination provider: Anthropic if configured; OpenRouter only with an explicit OPENROUTER_MODEL; else deterministic', () => {
  const base = { aiProviderSetting: 'auto', openrouterApiKey: 'o', anthropicApiKey: '', openrouterModel: '' };
  assert.equal(resolveCoordinationProvider(base), null, 'no silent paid coordination model');
  assert.equal(resolveCoordinationProvider({ ...base, openrouterModel: 'some/model' }), 'openrouter');
  assert.equal(resolveCoordinationProvider({ ...base, anthropicApiKey: 'a' }), 'anthropic');
  assert.equal(resolveCoordinationProvider({ ...base, aiProviderSetting: 'none', anthropicApiKey: 'a' }), null);
});

test('error classification drives fallback decisions', () => {
  assert.equal(classifyStatus(429), 'rate_limited');
  assert.equal(classifyStatus(503), 'unavailable');
  assert.equal(classifyStatus(404), 'unavailable');
  assert.equal(classifyStatus(400, 'No endpoints found matching your data policy'), 'unavailable');
  assert.equal(classifyStatus(400), 'invalid_request');
  assert.equal(classifyStatus(401), 'auth');
  assert.equal(classifyStatus(402), 'payment');
  assert.equal(classifyStatus(413), 'too_large');
});

test('client refuses to call without a key', async () => {
  const saved = config.openrouterApiKey;
  config.openrouterApiKey = '';
  await assert.rejects(openrouterChat({ messages: [] }, { fetchImpl: fakeFetch() }), OpenRouterError);
  config.openrouterApiKey = saved;
});

test('coordination: tools follow the agent allowlist and guards, results go back as tool messages', async () => {
  const toolCalls = [];
  const mcp = {
    listTools: async () => ({ tools: [
      { name: 'find_nearby_rescuers', description: 'd', inputSchema: { type: 'object', properties: {} } },
      { name: 'verify_incident', description: 'd', inputSchema: { type: 'object', properties: {} } },
      { name: 'notify_eligible_rescuers', description: 'd', inputSchema: { type: 'object', properties: {} } },
    ] }),
    callTool: async ({ name, arguments: args }) => { toolCalls.push(name); return { structuredContent: { results: [{ rescuer_id: 'r1', name: 'A', distance_km: 1.2 }], radius_km: 5, args } }; },
  };
  const f = fakeFetch(
    reply({ content: null, tool_calls: [
      { id: 'c1', type: 'function', function: { name: 'find_nearby_rescuers', arguments: JSON.stringify({ incident_id: INC.id, skills: ['medical_rescue'] }) } },
      { id: 'c2', type: 'function', function: { name: 'verify_incident', arguments: '{"incident_id":"x"}' } },
      { id: 'c3', type: 'function', function: { name: 'find_nearby_rescuers', arguments: '{not json' } },
    ] }, 'tool_calls'),
    reply({ content: 'Found 1 rescuer 1.2 km away. No notifications sent.' }),
  );
  const log = [];
  const out = await coordinateViaOpenRouter(INC, VALID, mcp, log, 'SYSTEM', { fetchImpl: f });
  assert.equal(out.complete, true);
  assert.match(out.summary, /1\.2 km/);
  // Tools offered: only the agent allowlist (verify_incident is not in AGENT_TOOLS).
  assert.deepEqual(f.calls[0].body.tools.map((t) => t.function.name).sort(), ['find_nearby_rescuers', 'notify_eligible_rescuers']);
  // Only the permitted, valid call reached MCP.
  assert.deepEqual(toolCalls, ['find_nearby_rescuers']);
  assert.equal(log.length, 1);
  const toolMsgs = f.calls[1].body.messages.filter((m) => m.role === 'tool');
  assert.deepEqual(toolMsgs.map((m) => m.tool_call_id), ['c1', 'c2', 'c3']);
  assert.match(toolMsgs[1].content, /not permitted/);
  assert.match(toolMsgs[2].content, /Invalid JSON/);
  assert.equal(f.calls[1].body.messages.find((m) => m.role === 'assistant').tool_calls.length, 3);
});
