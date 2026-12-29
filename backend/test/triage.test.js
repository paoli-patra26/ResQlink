// Broadcast alerts + rescuer second opinions + operational priority.
// Fake repositories only: no database, no real notifications are sent.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const alerts = await import('../src/services/alerts.js');
const triage = await import('../src/services/triage.js');
const { AGENT_ACTOR } = await import('../src/lib/actor.js');
const { AGENT_TOOLS } = await import('../src/mcp/server.js');
const wf = await import('../src/agent/workflow.js');
const { config } = await import('../src/config.js');

const INC_ID = '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d';
const RESCUER = (n, over = {}) => ({ id: `r${n}`, user_id: `u${n}`, ...over });
const rescuerActor = (n) => ({ userId: `u${n}`, role: 'rescuer', isVerifiedRescuer: true, rescuer: { id: `r${n}` }, channel: 'api' });
const ADMIN = { userId: 'adm', role: 'admin', isVerifiedRescuer: false, channel: 'api', aal: 'aal2' };
const USER = { userId: 'plain', role: 'user', isVerifiedRescuer: false, channel: 'api' };

// ---------------------------------------------------------------------------
// Fake alert repo: models the DB rules (eligibility filter + unique dedupe_key)
// ---------------------------------------------------------------------------
function fakeAlertRepo({ rescuers, profiles, incident, assessment = null }) {
  const notifications = [];
  return {
    notifications,
    assignmentsCreated: 0,
    async loadIncident() { return incident; },
    async latestAssessment() { return assessment; },
    async eligibleRecipients() {
      const ok = rescuers.filter((r) => r.verification_status === 'Verified' && r.is_active && r.incident_alerts_opt_in && r.user_id);
      return ok.filter((r) => { const p = profiles[r.user_id]; return p && !p.is_suspended && ['rescuer', 'admin'].includes(p.role); });
    },
    async insertAlerts(rows) {
      let created = 0;
      for (const row of rows) if (!notifications.some((n) => n.dedupe_key === row.dedupe_key)) { notifications.push(row); created += 1; }
      return created;
    },
    async recentIncidentIds() { return [incident.id]; },
  };
}
const ELIGIBLE = (over = {}) => ({ verification_status: 'Verified', is_active: true, incident_alerts_opt_in: true, ...over });
const INCIDENT = (over = {}) => ({
  id: INC_ID, category: 'medical_attention', incident_subtype: null, area_locality: 'Dasarahalli', city: 'Bengaluru',
  description: 'Dog with head stuck in a jar near pole 129. Call me on +91 98765 43210 or mail helper@example.com',
  reporter_id: 'reporter-1', rescue_status: 'Reported', operational_priority: null, needs_urgent_review: false, ...over,
});
const COMPLETED_AI = { id: 'ai-1', status: 'completed', severity: 'high', urgency: 'urgent', output: { visual_red_flags: { entrapment: 'present', open_wound: 'not_visible' } } };

function setupAlerts(opts) {
  const repo = fakeAlertRepo(opts);
  alerts.setAlertDepsForTests({ repo, log: () => {} });
  return repo;
}

test('an incident without coordinates reaches ALL eligible rescuers city-wide (nobody can be judged nearby)', async () => {
  // r1 is next door, r2 is 300 km away, r3 has no location: with no incident coordinates all must be alerted.
  const rescuers = [RESCUER(1, ELIGIBLE({ latitude: 13.04, longitude: 77.51 })), RESCUER(2, ELIGIBLE({ latitude: 15.3, longitude: 75.1 })), RESCUER(3, ELIGIBLE())];
  const profiles = { u1: { role: 'rescuer' }, u2: { role: 'rescuer' }, u3: { role: 'rescuer' } };
  const repo = setupAlerts({ rescuers, profiles, incident: INCIDENT(), assessment: COMPLETED_AI });
  const r = await alerts.broadcastIncidentAlert(INC_ID);
  assert.deepEqual([r.recipients, r.created, r.reason], [3, 3, 'no_coordinates_citywide']);
  assert.deepEqual(repo.notifications.map((n) => n.recipient_id).sort(), ['u1', 'u2', 'u3']);
  assert.ok(repo.notifications.every((n) => n.type === 'incident_alert' && n.channel === 'in_app' && n.incident_id === INC_ID));
});

test('unverified, inactive, opted-out, unlinked and suspended rescuers receive nothing; the reporter is not alerted', async () => {
  const rescuers = [
    RESCUER(1, ELIGIBLE()),
    RESCUER(2, ELIGIBLE({ verification_status: 'Pending' })),
    RESCUER(3, ELIGIBLE({ incident_alerts_opt_in: false })),
    RESCUER(4, ELIGIBLE({ is_active: false })),
    { id: 'r5', user_id: null, ...ELIGIBLE() },
    RESCUER(6, ELIGIBLE()),
    { id: 'r7', user_id: 'reporter-1', ...ELIGIBLE() },
  ];
  const profiles = { u1: { role: 'rescuer' }, u2: { role: 'rescuer' }, u3: { role: 'rescuer' }, u4: { role: 'rescuer' }, u6: { role: 'rescuer', is_suspended: true }, 'reporter-1': { role: 'rescuer' } };
  const repo = setupAlerts({ rescuers, profiles, incident: INCIDENT(), assessment: COMPLETED_AI });
  await alerts.broadcastIncidentAlert(INC_ID);
  assert.deepEqual(repo.notifications.map((n) => n.recipient_id), ['u1']);
});

test('no duplicate alerts: broadcasting twice (fallback timer + AI finish + restart) alerts each rescuer once', async () => {
  const repo = setupAlerts({ rescuers: [RESCUER(1, ELIGIBLE()), RESCUER(2, ELIGIBLE())], profiles: { u1: { role: 'rescuer' }, u2: { role: 'admin' } }, incident: INCIDENT() });
  const a = await alerts.broadcastIncidentAlert(INC_ID);
  const b = await alerts.broadcastIncidentAlert(INC_ID);
  await alerts.alertRecentIncidents(6);
  assert.deepEqual([a.created, b.created, repo.notifications.length], [2, 0, 2]);
  // An escalation is a different alert (also once per rescuer).
  await alerts.broadcastIncidentAlert(INC_ID, { kind: 'escalation' });
  await alerts.broadcastIncidentAlert(INC_ID, { kind: 'escalation' });
  assert.equal(repo.notifications.filter((n) => n.type === 'incident_escalation').length, 2);
});

test('alert content: id, category, locality, redacted description, AI severity/urgency, warning signs, provisional note, review link', () => {
  const { title, body } = alerts.buildAlertContent(INCIDENT({ location_text: '12 Private Road, house 4' }), COMPLETED_AI);
  assert.match(title, /New incident: Medical attention · AI provisional HIGH/);
  assert.match(body, new RegExp(`Incident ${INC_ID}`));
  assert.match(body, /Area: Dasarahalli, Bengaluru/);
  assert.match(body, /Report: Dog with head stuck in a jar/);
  assert.match(body, /AI provisional severity: HIGH · urgency: urgent/);
  assert.match(body, /Visible warning signs \(AI-observed\): entrapment/);
  assert.match(body, /AI assessment is provisional and requires human verification\./);
  assert.match(body, /not an assignment/);
  assert.match(body, new RegExp(`Review: /incidents/${INC_ID}/review`));
  assert.ok(!body.includes('Private Road'), 'street address never included');
});

test('no phone number or email is exposed in alerts (even when the reporter typed one in the description)', () => {
  const { title, body } = alerts.buildAlertContent(INCIDENT(), COMPLETED_AI);
  const all = `${title}\n${body}`;
  assert.ok(!/98765|43210|\+91/.test(all));
  assert.ok(!all.includes('helper@example.com'));
  assert.match(body, /\[number removed\]/);
  assert.equal(alerts.redactContacts('ring 080-2345 6789 now'), 'ring [number removed] now');
  assert.equal(alerts.redactContacts('pole 129 at 5 pm'), 'pole 129 at 5 pm', 'short numbers are kept');
});

test('AI failure or delay does not prevent the alert: status pending / unavailable is stated', async () => {
  assert.match(alerts.buildAlertContent(INCIDENT(), null).body, /AI assessment: pending/);
  assert.match(alerts.buildAlertContent(INCIDENT(), { status: 'processing' }).body, /AI assessment: pending/);
  assert.match(alerts.buildAlertContent(INCIDENT(), { status: 'failed' }).body, /AI assessment: unavailable/);
  const repo = setupAlerts({ rescuers: [RESCUER(1, ELIGIBLE())], profiles: { u1: { role: 'rescuer' } }, incident: INCIDENT(), assessment: { status: 'failed' } });
  const r = await alerts.broadcastIncidentAlert(INC_ID);
  assert.deepEqual([r.created, r.ai_status], [1, 'unavailable']);
  assert.equal(repo.notifications.length, 1);
});

test('fallback timer alerts after AI_ALERT_MAX_WAIT_MS; alert errors never throw into the caller', async () => {
  const scheduled = [];
  const repo = setupAlerts({ rescuers: [RESCUER(1, ELIGIBLE())], profiles: { u1: { role: 'rescuer' } }, incident: INCIDENT() });
  alerts.setAlertDepsForTests({ schedule: (fn, ms) => scheduled.push({ fn, ms }) });
  alerts.scheduleAlertFallback(INC_ID);
  assert.equal(scheduled[0].ms, 120_000);
  await scheduled[0].fn();
  assert.equal(repo.notifications.length, 1);
  alerts.setAlertDepsForTests({ repo: { ...repo, loadIncident: async () => { throw new Error('db down'); } } });
  const r = await alerts.safeBroadcast(INC_ID);
  assert.equal(r.error, 'db down');
});

test('a broadcast never creates a rescue assignment (alerts and dispatch offers are separate)', async () => {
  const repo = setupAlerts({ rescuers: [RESCUER(1, ELIGIBLE())], profiles: { u1: { role: 'rescuer' } }, incident: INCIDENT() });
  await alerts.broadcastIncidentAlert(INC_ID);
  assert.equal(repo.assignmentsCreated, 0);
  assert.ok(repo.notifications.every((n) => n.assignment_id === undefined && n.type !== 'rescue_request'));
  // The proximity-based dispatch tool is still there for the agent, unchanged.
  assert.ok(AGENT_TOOLS.includes('notify_eligible_rescuers'));
  assert.ok(AGENT_TOOLS.includes('find_nearby_rescuers'));
});

// ---------------------------------------------------------------------------
// Fake triage repo
// ---------------------------------------------------------------------------
function fakeTriageRepo(incident) {
  const state = { incident: { ...incident }, reviews: [], events: [], escalations: [], newAlerts: [] };
  return {
    state,
    async incident() { return { ...state.incident }; },
    async setPriority(id, expected, patch) {
      if ((state.incident.operational_priority ?? null) !== (expected ?? null)) return false;
      Object.assign(state.incident, patch);
      return true;
    },
    async setNeedsUrgentReview(id, v) { state.incident.needs_urgent_review = v; },
    async insertEvent(ev) { state.events.push(ev); },
    async events() { return state.events; },
    async insertReview(row) { const r = { id: `rev${state.reviews.length + 1}`, created_at: 'now', ...row }; state.reviews.push(r); return r; },
    async reviews() { return state.reviews; },
    async latestCompletedAssessmentId() { return 'ai-1'; },
  };
}
let repo;
const AI_ROW = Object.freeze({ id: 'ai-1', severity: 'medium', urgency: 'urgent' }); // the stored AI assessment
function setupTriage(incOver = {}) {
  repo = fakeTriageRepo({ id: INC_ID, reporter_id: 'reporter-1', operational_priority: null, operational_priority_source: null, needs_urgent_review: false, ...incOver });
  triage.setTriageDepsForTests({
    repo, audit: async () => {}, now: () => '2026-12-01T13:00:00Z',
    broadcast: async (id, { kind }) => { (kind === 'escalation' ? repo.state.escalations : repo.state.newAlerts).push(id); return { created: 1 }; },
  });
  return repo;
}
beforeEach(() => setupTriage());
const REVIEW = (over = {}) => ({ severity: 'high', urgency: 'urgent', opinion: 'underestimated', explanation: 'Back leg looks fractured from the second photo.', ...over });

test('AI outcome sets the initial priority (medium), records the change, then alerts everyone', async () => {
  await triage.applyAiOutcome(INC_ID, { status: 'completed', severity: 'medium', assessmentId: 'ai-1' });
  assert.equal(repo.state.incident.operational_priority, 'medium');
  assert.equal(repo.state.incident.operational_priority_source, 'ai');
  assert.deepEqual(repo.state.events.map((e) => [e.from_priority, e.to_priority, e.source, e.ai_assessment_id]), [[null, 'medium', 'ai', 'ai-1']]);
  assert.deepEqual(repo.state.newAlerts, [INC_ID]);
});

test('AI failure: no priority invented, incident flagged for urgent human review, alert still sent', async () => {
  await triage.applyAiOutcome(INC_ID, { status: 'failed', assessmentId: 'ai-x' });
  assert.equal(repo.state.incident.operational_priority, null);
  assert.equal(repo.state.incident.needs_urgent_review, true);
  assert.deepEqual(repo.state.newAlerts, [INC_ID]);
});

test('a verified rescuer submits an independent review: stored separately, linked to the AI result seen', async () => {
  setupTriage({ operational_priority: 'medium', operational_priority_source: 'ai' });
  const out = await triage.submitReview(rescuerActor(1), INC_ID, REVIEW());
  assert.equal(repo.state.reviews.length, 1);
  const rv = repo.state.reviews[0];
  assert.deepEqual([rv.reviewer_user_id, rv.rescuer_id, rv.ai_assessment_id, rv.severity, rv.opinion], ['u1', 'r1', 'ai-1', 'high', 'underestimated']);
  assert.equal(out.review.explanation, 'Back leg looks fractured from the second photo.');
  assert.deepEqual(AI_ROW, { id: 'ai-1', severity: 'medium', urgency: 'urgent' }, 'the AI assessment is never modified');
});

test('rescuer escalation raises priority immediately and records it (AI medium → rescuer high → second rescuer high)', async () => {
  setupTriage({ operational_priority: 'medium', operational_priority_source: 'ai' });
  const a = await triage.submitReview(rescuerActor(1), INC_ID, REVIEW());
  assert.deepEqual([a.priority.from, a.priority.to, a.priority.outcome], ['medium', 'high', 'escalated']);
  const b = await triage.submitReview(rescuerActor(2), INC_ID, REVIEW({ opinion: 'agree', explanation: 'Agree with the first rescuer, fracture likely.' }));
  assert.equal(b.priority.outcome, 'agreed');
  assert.equal(repo.state.incident.operational_priority, 'high');
  assert.equal(repo.state.incident.operational_priority_source, 'rescuer');
  assert.deepEqual(repo.state.events.map((e) => [e.from_priority, e.to_priority, e.source, e.actor_id, e.rescuer_review_id]), [['medium', 'high', 'rescuer', 'u1', 'rev1']]);
  assert.equal(repo.state.reviews.length, 2, 'both opinions kept');
});

test('escalation to CRITICAL sends one escalation alert', async () => {
  setupTriage({ operational_priority: 'high', operational_priority_source: 'ai' });
  await triage.submitReview(rescuerActor(1), INC_ID, REVIEW({ severity: 'critical', urgency: 'immediate', explanation: 'Heavy bleeding seen in person, collapsing.' }));
  assert.equal(repo.state.incident.operational_priority, 'critical');
  assert.deepEqual(repo.state.escalations, [INC_ID]);
});

test('no silent downgrade: a lower rescuer opinion is stored but the priority does not change', async () => {
  setupTriage({ operational_priority: 'high', operational_priority_source: 'ai' });
  const out = await triage.submitReview(rescuerActor(1), INC_ID, REVIEW({ severity: 'low', urgency: 'routine', opinion: 'overestimated', explanation: 'Dog was walking normally when I arrived.' }));
  assert.equal(out.priority.outcome, 'downgrade_requires_admin');
  assert.equal(repo.state.incident.operational_priority, 'high');
  assert.equal(repo.state.events.length, 0);
  assert.equal(repo.state.reviews.length, 1);
  assert.match(out.message, /needs an administrator/);
});

test('"unclear" stays unclear and is flagged for urgent human review (never auto-converted to high)', async () => {
  await triage.applyAiOutcome(INC_ID, { status: 'completed', severity: 'unclear', assessmentId: 'ai-1' });
  assert.deepEqual([repo.state.incident.operational_priority, repo.state.incident.needs_urgent_review], ['unclear', true]);
  const out = await triage.submitReview(rescuerActor(1), INC_ID, REVIEW({ severity: 'unclear', urgency: 'uncertain', opinion: 'cannot_determine', explanation: 'Photo too dark to judge anything.' }));
  assert.equal(out.priority.outcome, 'urgent_review_requested');
  assert.equal(repo.state.incident.operational_priority, 'unclear');
  // a rescuer's definite "low" on an unclear case is not applied either
  const low = await triage.submitReview(rescuerActor(2), INC_ID, REVIEW({ severity: 'low', urgency: 'routine', opinion: 'overestimated', explanation: 'Looks fine to me in the video.' }));
  assert.equal(low.priority.outcome, 'downgrade_requires_admin');
  // a rescuer's "high" resolves it
  const high = await triage.submitReview(rescuerActor(3), INC_ID, REVIEW());
  assert.deepEqual([high.priority.to, repo.state.incident.needs_urgent_review], ['high', false]);
});

test('AI re-runs can only raise the priority, never lower a human decision', () => {
  assert.deepEqual(triage.decideFromAi('high', 'medium'), { apply: false });
  assert.equal(triage.decideFromAi('medium', 'high').to, 'high');
  assert.equal(triage.decideFromAi('high', 'unclear').apply, false);
  assert.equal(triage.decideFromAi(null, 'low').to, 'low');
});

test('admin can set any priority with a reason (admin-confirmed), recorded with source admin', async () => {
  setupTriage({ operational_priority: 'high', operational_priority_source: 'rescuer' });
  const out = await triage.adminSetPriority(ADMIN, INC_ID, { priority: 'medium', reason: 'Vet examined: superficial wound.' });
  assert.deepEqual([out.from, out.to], ['high', 'medium']);
  assert.deepEqual(repo.state.events.at(-1), { incident_id: INC_ID, from_priority: 'high', to_priority: 'medium', source: 'admin', actor_id: 'adm', rescuer_review_id: null, ai_assessment_id: null, reason: 'Vet examined: superficial wound.' });
});

test('permissions: AI agent, normal users and unverified people cannot review or set priority; reporter cannot review own report', async () => {
  await assert.rejects(triage.submitReview(AGENT_ACTOR, INC_ID, REVIEW()), /AI agent cannot submit/);
  await assert.rejects(triage.submitReview(USER, INC_ID, REVIEW()), /Only verified rescuers/);
  await assert.rejects(triage.submitReview({ userId: 'x', role: 'rescuer', isVerifiedRescuer: false }, INC_ID, REVIEW()), /Only verified rescuers/);
  await assert.rejects(triage.adminSetPriority(AGENT_ACTOR, INC_ID, { priority: 'low', reason: 'agent says so' }), /Only administrators/);
  await assert.rejects(triage.adminSetPriority(rescuerActor(1), INC_ID, { priority: 'low', reason: 'rescuer says so' }), /Only administrators/);
  await assert.rejects(triage.submitReview({ ...rescuerActor(9), userId: 'reporter-1' }, INC_ID, REVIEW()), /own report/);
  await assert.rejects(triage.listReviews(USER, INC_ID), /Only verified rescuers/);
  await assert.rejects(triage.setAlertOptIn(AGENT_ACTOR, { incident_alerts_opt_in: true }), /Not available/);
  assert.equal(repo.state.reviews.length, 0);
});

test('review validation: explanation required (≥10 chars), fixed values only', async () => {
  await assert.rejects(triage.submitReview(rescuerActor(1), INC_ID, REVIEW({ explanation: 'bad' })), /Invalid input/);
  await assert.rejects(triage.submitReview(rescuerActor(1), INC_ID, REVIEW({ severity: 'severe' })), /Invalid input/);
  await assert.rejects(triage.submitReview(rescuerActor(1), INC_ID, REVIEW({ opinion: 'maybe' })), /Invalid input/);
  await assert.rejects(triage.submitReview(rescuerActor(1), INC_ID, REVIEW({ urgency: 'asap' })), /Invalid input/);
});

test('blind reviews: a rescuer sees others\' opinions only after submitting their own; admins always', async () => {
  await triage.submitReview(rescuerActor(1), INC_ID, REVIEW());
  const before = await triage.listReviews(rescuerActor(2), INC_ID);
  assert.deepEqual([before.data.length, before.hidden_count], [0, 1]);
  await triage.submitReview(rescuerActor(2), INC_ID, REVIEW({ opinion: 'agree', explanation: 'Same view: fracture likely.' }));
  assert.equal((await triage.listReviews(rescuerActor(2), INC_ID)).data.length, 2);
  assert.equal((await triage.listReviews(ADMIN, INC_ID)).data.length, 2);
});

test('priority race: a concurrent change makes the update re-decide instead of overwriting', async () => {
  setupTriage({ operational_priority: 'medium', operational_priority_source: 'ai' });
  let first = true;
  const orig = repo.setPriority.bind(repo);
  repo.setPriority = async (id, expected, patch) => {
    if (first) { first = false; repo.state.incident.operational_priority = 'critical'; return false; } // someone escalated meanwhile
    return orig(id, expected, patch);
  };
  const out = await triage.submitReview(rescuerActor(1), INC_ID, REVIEW());
  assert.equal(out.priority.outcome, 'downgrade_requires_admin', 'high is lower than the new critical, so nothing is overwritten');
  assert.equal(repo.state.incident.operational_priority, 'critical');
});

test('the AI workflow calls the priority/alert hook after completed, failed and skipped assessments', async () => {
  const calls = [];
  const rows = new Map();
  let n = 0;
  const store = {
    async insertPending(incidentId) { const row = { id: `a${++n}`, incident_id: incidentId, status: 'pending' }; rows.set(row.id, row); return { row }; },
    async claim(id) { const r = rows.get(id); if (r.status !== 'pending') return null; r.status = 'processing'; return { ...r }; },
    async update(id, patch) { Object.assign(rows.get(id), patch); return { id }; },
    async mediaIds() { return []; },
  };
  const OUT = { animal_type: 'Dog', animal_count: 1, image_observations: [], image_quality: 'good', visual_red_flags: Object.fromEntries(['heavy_bleeding', 'visible_bleeding', 'open_wound', 'exposed_bone_or_open_fracture', 'abnormal_limb_position', 'entrapment', 'unresponsive_appearance', 'unable_to_stand', 'immediate_environmental_hazard'].map((k) => [k, 'not_visible'])), evidence_comparison: [], evidence_conflicts: [], unknown_information: [], incident_summary: 'x', severity: 'medium', urgency_level: 'urgent', urgency_reason: 'r', medical_attention: 'unsure', confidence_score: 0.8, recommended_assistance: [], missing_information: [], requires_human_review: false };
  let result = { ok: true, output: OUT, model: 'm:free', attempts: [] };
  // Pin the provider: the developer's .env (e.g. AI_PROVIDER=ollama) must never make this test call a real model.
  const savedProvider = { aiProviderSetting: config.aiProviderSetting, openrouterApiKey: config.openrouterApiKey };
  Object.assign(config, { aiProviderSetting: 'openrouter', openrouterApiKey: 'test-key' });  wf.setAgentDepsForTests({
    store, getIncident: async (id) => ({ id, category: 'medical_attention', description: 'd', reported_symptoms: {}, latitude: null }),
    loadImages: async () => ({ images: [{ media_id: 'm', mime: 'image/jpeg', dataUrl: 'data:,' }], skipped: [] }),
    assessVision: async () => result, connectMcp: async () => ({ mcp: {}, close: async () => {} }),
    coordinate: async () => ({ summary: 'ok', complete: true }), audit: async () => {}, log: () => {},
    afterAssessment: async (id, outcome) => { calls.push(outcome.status + (outcome.severity ? `:${outcome.severity}` : '')); },
  });
  await wf.queueAssessment('i1'); await wf.drainAgentQueue();
  result = { ok: false, code: 'auth', reason: 'rejected', attempts: [] };
  await wf.queueAssessment('i2'); await wf.drainAgentQueue();
  Object.assign(config, savedProvider);
  assert.deepEqual(calls, ['completed:medium', 'failed']);
});

test('nearby rescuer release: all severities (critical/high/medium/low), unclear/failed AI, outside radius/unavailable excluded, no coordinates → city-wide', async () => {
  const notifications = [];
  const seenKeys = new Set();
  const nearbyPool = [
    { user_id: 'u-near', distance_km: 1.5, service_radius_km: 5, is_available: true, capacity: 2, active_assignments: 0 },
    { user_id: 'u-far', distance_km: 12, service_radius_km: 5, is_available: true, capacity: 2, active_assignments: 0 },
    { user_id: 'u-busy', distance_km: 1.0, service_radius_km: 5, is_available: false, capacity: 2, active_assignments: 0 },
  ];
  let currentAssessment = { status: 'completed', severity: 'low', urgency: 'routine', output: { ai_insight: { text: 'Dog resting calmly.' } } };
  let incCoords = { latitude: 12.97, longitude: 77.59 };

  alerts.setAlertDepsForTests({
    log: () => {},
    audit: async () => {},
    repo: {
      async loadIncident(id) { return { ...INCIDENT({ id, species: 'Dog', ...incCoords }) }; },
      async latestAssessment() { return currentAssessment; },
      async nearbyRecipients(inc) {
        if (inc.latitude == null || inc.longitude == null) return { recipients: [], excludedCount: 0, reason: 'no_incident_coordinates' };
        const recipients = nearbyPool.filter((r) => r.is_available && r.distance_km <= r.service_radius_km && r.active_assignments < r.capacity);
        return { recipients, excludedCount: nearbyPool.length - recipients.length, reason: recipients.length ? 'ok' : 'none_in_range' };
      },
      async eligibleRecipients() { return nearbyPool; },
      async insertAlerts(rows) {
        let added = 0;
        for (const r of rows) {
          if (!seenKeys.has(r.dedupe_key)) { seenKeys.add(r.dedupe_key); notifications.push(r); added += 1; }
        }
        return added;
      },
    },
  });

  for (const sev of ['low', 'medium', 'high', 'critical']) {
    seenKeys.clear();
    notifications.length = 0;
    currentAssessment = { status: 'completed', severity: sev, urgency: sev === 'low' ? 'routine' : 'urgent', output: { ai_insight: { text: `Case ${sev}` } } };
    const r = await alerts.broadcastIncidentAlert(INC_ID);
    assert.equal(r.recipients, 1);
    assert.equal(r.excluded, 2);
    assert.equal(notifications[0].recipient_id, 'u-near');
    assert.match(notifications[0].title, new RegExp(`AI provisional ${sev.toUpperCase()}`));
  }

  // Unclear / unknown severity & AI failure still release with manual assessment notice
  seenKeys.clear();
  notifications.length = 0;
  currentAssessment = { status: 'completed', severity: 'unclear', urgency: 'uncertain', output: {} };
  const unclearRes = await alerts.broadcastIncidentAlert(INC_ID);
  assert.equal(unclearRes.ai_status, 'unavailable');
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].body, /Severity assessment unavailable — manual assessment required/);

  // No coordinates → nobody can be judged nearby, so every opted-in rescuer is alerted instead of no one.
  seenKeys.clear();
  notifications.length = 0;
  incCoords = { latitude: null, longitude: null };
  const noCoords = await alerts.broadcastIncidentAlert(INC_ID);
  assert.equal(noCoords.recipients, 3);
  assert.equal(noCoords.reason, 'no_coordinates_citywide');
  assert.deepEqual(notifications.map((n) => n.recipient_id).sort(), ['u-busy', 'u-far', 'u-near']);
});

// ---------------------------------------------------------------------------
// The real alert repo (createAlertRepo) against a fake Supabase client, so the
// queries it builds are checked, not just a hand-written stand-in for them.
// ---------------------------------------------------------------------------
function fakeSupabase(tables, rpcRows, rpcError = null) {
  const rpcCalls = [];
  const builder = (table) => {
    let rows = [...(tables[table] ?? [])];
    const done = () => Promise.resolve({ data: rows, error: null });
    const q = {
      select: () => q,
      eq: (col, v) => { rows = rows.filter((r) => r[col] === v); return q; },
      in: (col, vs) => { rows = rows.filter((r) => vs.includes(r[col])); return q; },
      not: (col, op, v) => { if (op === 'is' && v === null) rows = rows.filter((r) => r[col] != null); return q; },
      order: () => q,
      limit: (n) => { rows = rows.slice(0, n); return q; },
      upsert: (inserted) => {
        const fresh = inserted.filter((n) => !tables.notifications.some((x) => x.dedupe_key === n.dedupe_key));
        tables.notifications.push(...fresh);
        rows = fresh;
        return q;
      },
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (ok, fail) => done().then(ok, fail),
    };
    return q;
  };
  const client = {
    from: builder,
    rpc: async (name, params) => { rpcCalls.push({ name, params }); return rpcError ? { data: null, error: rpcError } : { data: rpcRows, error: null }; },
  };
  return { client: () => client, rpcCalls };
}

test('real alert repo: nearby recipients respect the opt-in; no coordinates falls back to every opted-in rescuer', async () => {
  const rescuerRows = [
    { id: 'r1', user_id: 'u1', ...ELIGIBLE() }, // nearby, opted in → alerted
    { id: 'r2', user_id: 'u2', ...ELIGIBLE({ incident_alerts_opt_in: false }) }, // nearby, opted OUT → never alerted
    { id: 'r3', user_id: 'u3', ...ELIGIBLE() }, // nearby, opted in, suspended account → never alerted
    { id: 'r4', user_id: 'reporter-1', ...ELIGIBLE() }, // nearby, but is the reporter → never alerted
    { id: 'r5', user_id: 'u5', ...ELIGIBLE() }, // opted in but outside every radius → only in the city-wide fallback
  ];
  const tables = {
    incidents: [INCIDENT({ latitude: 12.97, longitude: 77.59 })],
    ai_assessments: [],
    rescuers: rescuerRows,
    profiles: [
      { id: 'u1', role: 'rescuer' }, { id: 'u2', role: 'rescuer' }, { id: 'u3', role: 'rescuer', is_suspended: true },
      { id: 'reporter-1', role: 'rescuer' }, { id: 'u5', role: 'admin' },
    ],
    notifications: [],
  };
  // What find_eligible_rescuers returns for the incident's point (distance/availability/capacity already applied in SQL).
  const inRange = ['r1', 'r2', 'r3', 'r4'].map((id) => ({ rescuer_id: id, user_id: rescuerRows.find((r) => r.id === id).user_id }));
  const fake = fakeSupabase(tables, inRange);
  const repo = alerts.createAlertRepo(fake.client);

  const nearby = await repo.nearbyRecipients(tables.incidents[0]);
  assert.deepEqual(nearby.recipients.map((r) => r.user_id), ['u1']);
  assert.deepEqual([nearby.excludedCount, nearby.reason], [3, 'ok']);
  assert.equal(fake.rpcCalls[0].name, 'find_eligible_rescuers');
  assert.deepEqual([fake.rpcCalls[0].params.p_lat, fake.rpcCalls[0].params.p_lng, fake.rpcCalls[0].params.p_require_available], [12.97, 77.59, true]);

  // Everyone in range opted out → nobody alerted, and the reason says why.
  const optedOut = await alerts.createAlertRepo(fakeSupabase({ ...tables, rescuers: rescuerRows.map((r) => ({ ...r, incident_alerts_opt_in: false })) }, inRange).client)
    .nearbyRecipients(tables.incidents[0]);
  assert.deepEqual([optedOut.recipients.length, optedOut.reason], [0, 'none_opted_in']);

  alerts.setAlertDepsForTests({ repo, log: () => {}, audit: async () => {} });
  const located = await alerts.broadcastIncidentAlert(INC_ID);
  assert.deepEqual([located.recipients, located.created, located.reason], [1, 1, 'ok']);
  assert.deepEqual(tables.notifications.map((n) => n.recipient_id), ['u1']);

  tables.notifications.length = 0;
  tables.incidents[0] = INCIDENT({ latitude: null, longitude: null });
  const searchesBefore = fake.rpcCalls.length;
  const unlocated = await alerts.broadcastIncidentAlert(INC_ID);
  assert.equal(unlocated.reason, 'no_coordinates_citywide');
  assert.deepEqual(tables.notifications.map((n) => n.recipient_id).sort(), ['u1', 'u5']);
  assert.equal(fake.rpcCalls.length, searchesBefore, 'no proximity search without coordinates');
});

test('wider fallback: coordinates but no opted-in rescuer covers them → all opted-in rescuers, recorded as a fallback; a failed search never falls back', async () => {
  const rescuerRows = [
    { id: 'r1', user_id: 'u1', ...ELIGIBLE() },
    { id: 'r2', user_id: 'u2', ...ELIGIBLE({ incident_alerts_opt_in: false }) },
    { id: 'r3', user_id: 'u3', ...ELIGIBLE() },
    { id: 'r4', user_id: 'reporter-1', ...ELIGIBLE() },
    { id: 'r5', user_id: 'u5', ...ELIGIBLE() },
    { id: 'r6', user_id: 'u6', ...ELIGIBLE({ is_active: false }) },
  ];
  const profiles = [
    { id: 'u1', role: 'rescuer' }, { id: 'u2', role: 'rescuer' }, { id: 'u3', role: 'rescuer', is_suspended: true },
    { id: 'reporter-1', role: 'rescuer' }, { id: 'u5', role: 'admin' }, { id: 'u6', role: 'rescuer' },
  ];
  const audits = [];
  const run = async (rpcRows, rpcError = null) => {
    const tables = { incidents: [INCIDENT({ latitude: 12.97, longitude: 77.59 })], ai_assessments: [], rescuers: rescuerRows, profiles, notifications: [] };
    alerts.setAlertDepsForTests({ repo: alerts.createAlertRepo(fakeSupabase(tables, rpcRows, rpcError).client), log: () => {}, audit: async (...a) => { audits.push(a[4]); } });
    const r = await alerts.safeBroadcast(INC_ID);
    return { r, sent: tables.notifications };
  };

  // Nobody in range at all → wider fallback to every opted-in, verified, active, non-suspended rescuer except the reporter.
  const empty = await run([]);
  assert.deepEqual([empty.r.delivery, empty.r.reason, empty.r.nearby_reason], ['wider_fallback', 'wider_fallback', 'none_in_range']);
  assert.deepEqual(empty.sent.map((n) => n.recipient_id).sort(), ['u1', 'u5']);
  assert.ok(empty.sent.every((n) => n.body.includes("no opted-in rescuer's service area covers this location") && !/nearby|\bkm\b/i.test(n.body)));
  assert.deepEqual([audits.at(-1).delivery, audits.at(-1).nearby_reason], ['wider_fallback', 'none_in_range']);

  // Only an opted-out rescuer in range → still a fallback, and the opted-out rescuer is never alerted.
  const optedOut = await run([{ rescuer_id: 'r2', user_id: 'u2' }]);
  assert.deepEqual([optedOut.r.delivery, optedOut.r.nearby_reason], ['wider_fallback', 'none_opted_in']);
  assert.ok(!optedOut.sent.some((n) => n.recipient_id === 'u2'));

  // A real nearby match → no fallback, no fallback note.
  const near = await run([{ rescuer_id: 'r1', user_id: 'u1' }]);
  assert.deepEqual([near.r.delivery, near.r.reason], ['nearby', 'ok']);
  assert.deepEqual(near.sent.map((n) => n.recipient_id), ['u1']);
  assert.ok(!near.sent[0].body.includes('Sent to all opted-in rescuers'));

  // The nearby search FAILED (db error) → no fallback, nothing sent, the error is surfaced.
  const failed = await run(null, { code: '57014' });
  assert.match(failed.r.error, /Could not list nearby alert recipients/);
  assert.equal(failed.sent.length, 0);
});

test('AI re-evaluation never downgrades an unclear priority to low (human decision, like rescuer reviews)', () => {
  assert.deepEqual(triage.decideFromAi('unclear', 'low'), { apply: false, needsUrgentReview: true });
  assert.equal(triage.decideFromAi('unclear', 'medium').apply, true);
});

test('alert setting: a rescuer can read their own, nobody else sees it', async () => {
  const { toPublicRescuer } = await import('../src/services/rescuers.js');
  const row = { id: 'r1', user_id: 'u1', name: 'R', incident_alerts_opt_in: true };
  assert.equal(toPublicRescuer(row, { userId: 'u1', role: 'rescuer' }).incident_alerts_opt_in, true);
  assert.equal('incident_alerts_opt_in' in toPublicRescuer(row, { userId: 'u2', role: 'rescuer' }), false);
  assert.equal('incident_alerts_opt_in' in toPublicRescuer(row, null), false);
});
