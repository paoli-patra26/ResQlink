import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { setDbForTests } = await import('../src/supabase.js');
const { updateListing } = await import('../src/services/adoptions.js');
const { offerToRescuer } = await import('../src/services/assignments.js');

const ID = '3f1c2b9e-8a4d-4c7e-9b21-6d5e4f3a2b10';
const RID = '7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d';
const admin = { userId: RID, role: 'admin', channel: 'api' };

// Chainable stub: every query resolves to `result(table, ops)`; ops records the calls made.
function fakeDb(result) {
  const calls = [];
  return {
    calls,
    from(table) {
      const ops = [];
      calls.push({ table, ops });
      const q = new Proxy({}, {
        get(_, k) {
          if (k === 'then') return (res, rej) => Promise.resolve(result(table, ops)).then(res, rej);
          return (...args) => { ops.push([k, ...args]); return q; };
        },
      });
      return q;
    },
  };
}

test('partial listing update only sends the fields the caller provided', async () => {
  const fake = fakeDb((table) => ({ data: table === 'adoption_listings' ? { id: ID } : [], error: null }));
  setDbForTests(fake);
  await updateListing(admin, ID, { health_notes: 'x' }).catch(() => {});
  const upd = fake.calls.find((c) => c.table === 'adoption_listings' && c.ops.some(([k]) => k === 'update'));
  const payload = upd.ops.find(([k]) => k === 'update')[1];
  assert.deepEqual(Object.keys(payload), ['health_notes']);
});

test('offering the same incident to the same rescuer twice is a conflict', async () => {
  const fake = fakeDb((table, ops) => {
    if (table === 'incidents') return { data: { id: ID, category: 'injured' }, error: null };
    if (table === 'rescuers') return { data: { id: RID, user_id: RID, verification_status: 'Verified', is_active: true }, error: null };
    if (table === 'rescue_assignments' && ops[0][0] === 'select') return { data: null, count: 1, error: null };
    return { data: { id: ID }, error: null };
  });
  setDbForTests(fake);
  await assert.rejects(offerToRescuer(admin, { incident_id: ID, rescuer_id: RID }), (e) => e.status === 409 && e.code === 'ALREADY_OFFERED');
  assert.ok(!fake.calls.some((c) => c.table === 'rescue_assignments' && c.ops.some(([k]) => k === 'insert')));
});
