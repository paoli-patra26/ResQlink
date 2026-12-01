// MCP server tests over an in-memory transport (no network).
// Covers tool discovery and permission enforcement that happens before any DB access.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { createMcpServer } = await import('../src/mcp/server.js');
const { AGENT_ACTOR } = await import('../src/lib/actor.js');
const { setDbForTests } = await import('../src/supabase.js');

// Audit writes go to a stub so denial paths can be observed.
const audits = [];
setDbForTests({ from: (t) => ({ insert: async (row) => { if (t === 'audit_logs') audits.push(row); return { error: null }; } }) });

async function connect(actor) {
  const server = createMcpServer(actor);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(a);
  return client;
}

const normalUser = { userId: '7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d', role: 'user', channel: 'mcp', rescuer: null, isVerifiedRescuer: false };
const ID = '3f1c2b9e-8a4d-4c7e-9b21-6d5e4f3a2b10';

test('exposes the ten workflow tools', async () => {
  const c = await connect(normalUser);
  const names = (await c.listTools()).tools.map((t) => t.name);
  for (const n of ['create_incident', 'find_nearby_rescuers', 'find_nearby_vets', 'find_available_volunteers', 'notify_eligible_rescuers',
    'accept_rescue_assignment', 'update_incident_status', 'verify_incident', 'find_adoption_listings', 'find_community_support']) {
    assert.ok(names.includes(n), n);
  }
});

test('normal user cannot notify, verify, change status or accept', async () => {
  const c = await connect(normalUser);
  for (const [name, args] of [
    ['notify_eligible_rescuers', { incident_id: ID }],
    ['verify_incident', { incident_id: ID, verification_status: 'Verified' }],
    ['update_incident_status', { incident_id: ID, rescue_status: 'Rescued' }],
    ['accept_rescue_assignment', { assignment_id: ID }],
    ['find_nearby_rescuers', { latitude: 12.97, longitude: 77.59 }],
  ]) {
    const r = await c.callTool({ name, arguments: args });
    assert.equal(r.isError, true, name);
    assert.equal(r.structuredContent.error.code, 'FORBIDDEN', name);
  }
  assert.ok(audits.some((a) => a.action === 'mcp.denied'));
});

test('AI agent identity cannot verify, accept or change status', async () => {
  const c = await connect(AGENT_ACTOR);
  for (const [name, args] of [
    ['verify_incident', { incident_id: ID, verification_status: 'Verified' }],
    ['update_incident_status', { incident_id: ID, rescue_status: 'Rescued' }],
    ['accept_rescue_assignment', { assignment_id: ID }],
  ]) {
    const r = await c.callTool({ name, arguments: args });
    assert.equal(r.isError, true, name);
    assert.equal(r.structuredContent.error.code, 'FORBIDDEN', name);
  }
});

test('input validation rejects out-of-range coordinates', async () => {
  const c = await connect(normalUser);
  const r = await c.callTool({ name: 'find_nearby_vets', arguments: { latitude: 200, longitude: 77 } });
  assert.equal(r.isError, true);
});
