// MCP tool-call robustness for the coordination agent. Fake MCP clients only: no database, no notifications.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { callTool } = await import('../src/agent/tools.js');
const { coordinateFromAssessment } = await import('../src/agent/workflow.js');

test('callTool: a timed-out or failing MCP call is logged and returned as an error instead of throwing', async () => {
  const log = [];
  const hang = { callTool: () => new Promise(() => {}) };
  const t = await callTool(hang, 'find_nearby_vets', { incident_id: 'x' }, log, { timeoutMs: 20 });
  assert.deepEqual([t.isError, t.payload.error.code], [true, 'TIMEOUT']);

  const boom = { callTool: async () => { throw new Error('transport closed'); } };
  const b = await callTool(boom, 'find_nearby_rescuers', {}, log);
  assert.deepEqual([b.isError, b.payload.error.code], [true, 'MCP_CALL_FAILED']);
  assert.deepEqual(log.map((l) => [l.tool, l.is_error]), [['find_nearby_vets', true], ['find_nearby_rescuers', true]]);

  const ok = { callTool: async () => ({ structuredContent: { results: [{ rescuer_id: 'r1', name: 'A', distance_km: 1.2 }] } }) };
  const o = await callTool(ok, 'find_nearby_rescuers', {}, log);
  assert.equal(o.isError, false);
  assert.equal(log.at(-1).result.results[0].id, 'r1');
});

test('deterministic coordination carries on when one MCP tool fails, reports it honestly and never notifies blind', async () => {
  const calls = [];
  const mcp = {
    callTool: async ({ name }) => {
      calls.push(name);
      if (name === 'find_nearby_rescuers') throw new Error('db timeout');
      return { structuredContent: { results: [{ facility_id: 'f1', name: 'Vet', distance_km: 2 }] } };
    },
  };
  const log = [];
  const r = await coordinateFromAssessment(
    { id: 'inc-1', latitude: 12.9, longitude: 77.6 },
    { severity: 'high', urgency_level: 'urgent', medical_attention: 'yes', recommended_assistance: ['veterinary_clinic'] },
    mcp, log,
  );
  assert.equal(r.complete, true);
  assert.match(r.summary, /Rescuer search failed/);
  assert.match(r.summary, /Nearby veterinary facilities: 1/);
  assert.match(r.summary, /rescuer search failed, so no notifications were sent/);
  assert.deepEqual(calls, ['find_nearby_rescuers', 'find_nearby_vets']);
  assert.equal(log.length, 2);
});
