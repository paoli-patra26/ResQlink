#!/usr/bin/env node
/**
 * End-to-end rescue workflow against the REAL database, using real accounts.
 * Nothing is faked: the rescuers must be real, verified, available accounts with
 * stored coordinates near the given point.
 *
 *   npm run demo:workflow -- --reporter <email> --rescuer <email> [--rescuer2 <email>] --lat 12.97 --lng 77.59
 *
 * Steps: create incident -> AI agent (assessment + MCP tools + capped notifications)
 *        -> rescuer(s) accept concurrently (only one can win) -> status updates.
 */
import { assertServerConfig } from '../src/config.js';
import { db } from '../src/supabase.js';
import { loadActor } from '../src/lib/actor.js';
import { createIncident, getIncident, updateIncidentStatus } from '../src/services/incidents.js';
import { runIncidentAgent } from '../src/agent/workflow.js';
import { acceptAssignment, listAssignments } from '../src/services/assignments.js';

const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const reporterEmail = arg('reporter');
const rescuerEmails = [arg('rescuer'), arg('rescuer2')].filter(Boolean);
const lat = Number(arg('lat'));
const lng = Number(arg('lng'));
if (!reporterEmail || !rescuerEmails.length || !Number.isFinite(lat) || !Number.isFinite(lng)) {
  console.error('Usage: npm run demo:workflow -- --reporter <email> --rescuer <email> [--rescuer2 <email>] --lat <lat> --lng <lng>');
  process.exit(1);
}
assertServerConfig();

async function userId(email) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await db().auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const u = data.users.find((x) => x.email?.toLowerCase() === email.toLowerCase());
    if (u) return u.id;
    if (data.users.length < 200) break;
  }
  throw new Error(`No account for ${email}`);
}
const step = (n, s) => console.log(`\n[${n}] ${s}`);

const reporter = await loadActor(await userId(reporterEmail), { channel: 'api' });
const rescuers = await Promise.all(rescuerEmails.map(async (e) => loadActor(await userId(e), { channel: 'api' })));
rescuers.forEach((r, i) => { if (!r.isVerifiedRescuer) console.warn(`  ! ${rescuerEmails[i]} is not a verified rescuer — they will not be matched or able to accept.`); });

step(1, 'Reporter submits incident');
const inc = await createIncident(reporter, {
  category: 'medical_attention',
  description: 'An injured stray dog has been found near a road in Bangalore. It seems unable to walk.',
  animal_type: 'Dog', animal_count: 1, medical_attention_required: 'Yes',
  latitude: lat, longitude: lng, location_text: 'Demo location (provided by tester)',
});
console.log(`  saved incident ${inc.id} (status ${inc.rescue_status}, location ${inc.location_precision})`);

step(2, 'AI coordination agent runs (assessment + MCP tools)');
const a = await runIncidentAgent(inc.id, reporter);
console.log(`  status: ${a.status}  provider: ${a.provider}  urgency: ${a.urgency_level ?? 'n/a'}  confidence: ${a.confidence ?? 'n/a'}`);
if (a.urgency_reason) console.log(`  reason: ${a.urgency_reason}`);
console.log(`  help types: ${a.recommended_help_types?.join(', ')}`);
(a.tool_calls ?? []).forEach((t) => console.log(`  MCP ${t.tool}(${JSON.stringify(t.arguments)}) -> ${JSON.stringify(t.result).slice(0, 200)}`));
console.log(`  summary: ${a.output?.coordination_summary}`);

step(3, 'Rescuers see their offers');
const offers = [];
for (const r of rescuers) {
  const { data } = await listAssignments(r, { incident_id: inc.id, status: 'Offered' });
  console.log(`  ${r.displayName}: ${data.length} offer(s)`);
  if (data[0]) offers.push({ r, id: data[0].id });
}
if (!offers.length) {
  console.log('  No offers were created (no eligible rescuers in range, or notifications disabled). Stopping honestly here.');
  process.exit(0);
}

step(4, `${offers.length} rescuer(s) accept at the same moment`);
const results = await Promise.allSettled(offers.map((o) => acceptAssignment(o.r, o.id)));
results.forEach((res, i) => console.log(`  ${offers[i].r.displayName}: ${res.status === 'fulfilled' ? 'ACCEPTED' : `rejected (${res.reason.code}: ${res.reason.message})`}`));
const winner = offers[results.findIndex((r) => r.status === 'fulfilled')]?.r;
if (!winner) process.exit(1);

step(5, 'Assigned rescuer updates status');
for (const s of ['Attending', 'In progress']) {
  const u = await updateIncidentStatus(winner, inc.id, { rescue_status: s, note: 'demo' });
  console.log(`  -> ${u.rescue_status}`);
}
const final = await getIncident(reporter, inc.id);
console.log(`\nReporter now sees: ${final.rescue_status}; history: ${final.status_history.map((h) => h.to_value).join(' → ')}`);
console.log('(Not marking Rescued: that is for a real rescuer to confirm.)');
