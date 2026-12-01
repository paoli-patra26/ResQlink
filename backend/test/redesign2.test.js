// Mobility split, seizure/poisoning rules, review queues, answer-storage safety and endpoint permissions.
// Expected results follow the documented rules. No database, no network, no AI calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { finalizeAssessment } = await import('../src/agent/vision/finalize.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const { presentAssessment } = await import('../src/agent/vision/view.js');
const { buildVisionPrompt, PROMPT_VERSION } = await import('../src/agent/vision/prompt.js');
const rq = await import('../src/services/reporterQuestions.js');
const { AGENT_ACTOR } = await import('../src/lib/actor.js');

const IMG = [{ media_id: 'm1', mime: 'image/jpeg', bytes: 1, dataUrl: 'data:,' }];
const NO_FLAGS = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
const HEALTHY = {
  eating_normally: 'yes', drinking_normally: 'yes', can_stand_independently: 'yes', walks_normally_once_standing: 'yes',
  weak_or_lethargic: 'no', vomiting_or_diarrhoea: 'no', coughing_or_breathing_difficulty: 'no', wounds_bleeding_swelling_discharge: 'no',
  seizures: 'no', seen_consuming_poison: 'no', poisoning_suspected: 'no',
};
const MODEL = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1, image_observations: [{ observation: 'A dog lying calmly on a pavement', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good', visual_red_flags: { ...NO_FLAGS }, evidence_comparison: [], evidence_conflicts: [], unknown_information: [],
  incident_summary: 'm', severity: 'low', urgency_level: 'routine', urgency_reason: 'No visible concern.', medical_attention: 'no',
  confidence_score: 0.9, recommended_assistance: [], missing_information: [], requires_human_review: false, ...over,
});
const INC = (answers, over = {}) => ({ id: 'i1', category: 'medical_attention', species: 'Dog', animal_count: 1, description: 'Dog seen near the market.', medical_attention_required: 'Unsure', reported_symptoms: answers, area_locality: 'Begur', latitude: 12.9, longitude: 77.6, ...over });
const run = (answers, modelOver = {}, incOver = {}, images = IMG) => finalizeAssessment(MODEL(modelOver), INC(answers, incOver), { images, modelId: 'm:free' });
const ID = '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d';

// ---------------------------------------------------------------------------
// Mobility
// ---------------------------------------------------------------------------
test('dog can stand but limps → medium/urgent (never critical), routine review queue', () => {
  const r = run({ ...HEALTHY, walks_normally_once_standing: 'no' });
  assert.deepEqual([r.severity, r.urgency_level], ['medium', 'urgent']);
  assert.notEqual(r.severity, 'critical');
  assert.deepEqual([r.review_queue, r.medical_emergency], ['routine', false]);
});

test('dog cannot stand independently → high/urgent, urgent review queue', () => {
  const r = run({ ...HEALTHY, can_stand_independently: 'no', walks_normally_once_standing: undefined });
  assert.deepEqual([r.severity, r.urgency_level, r.review_queue, r.medical_emergency], ['high', 'urgent', 'urgent', true]);
});

test('collapse / unresponsive → critical; limping is never escalated to critical', () => {
  assert.equal(run({ ...HEALTHY, unresponsive: 'yes' }).severity, 'critical');
  assert.equal(run({ ...HEALTHY, walks_normally_once_standing: 'no', vomiting_or_diarrhoea: 'yes' }).severity, 'medium');
});

// ---------------------------------------------------------------------------
// Seizures
// ---------------------------------------------------------------------------
test('single seizure with recovery → at least high + urgent veterinary assessment, urgent queue', () => {
  const r = run({ ...HEALTHY, seizures: 'yes', seizure_ongoing: 'no', multiple_seizures: 'no', recovered_after_seizure: 'yes' });
  assert.deepEqual([r.severity, r.urgency_level, r.review_queue], ['high', 'urgent', 'urgent']);
  assert.deepEqual(r.follow_up_questions, []);
});

test('ongoing seizure → critical/immediate', () => {
  const r = run({ ...HEALTHY, seizures: 'yes', seizure_ongoing: 'yes' });
  assert.deepEqual([r.severity, r.urgency_level, r.review_queue], ['critical', 'immediate', 'urgent']);
});

test('repeated seizures WITHOUT recovery → critical; WITH recovery → high; recovery unknown → high + follow-up', () => {
  assert.equal(run({ ...HEALTHY, seizures: 'yes', seizure_ongoing: 'no', multiple_seizures: 'yes', recovered_between_seizures: 'no' }).severity, 'critical');
  assert.equal(run({ ...HEALTHY, seizures: 'yes', seizure_ongoing: 'no', multiple_seizures: 'yes', recovered_between_seizures: 'yes' }).severity, 'high');
  const unknown = run({ ...HEALTHY, seizures: 'yes', seizure_ongoing: 'no', multiple_seizures: 'yes' });
  assert.equal(unknown.severity, 'high');
  assert.deepEqual(unknown.follow_up_questions, ['recovered_between_seizures']);
});

test('reported seizures are reporter evidence only, never visual', () => {
  const r = run({ ...HEALTHY, seizures: 'yes', seizure_ongoing: 'yes' });
  assert.ok(Object.values(r.visual_red_flags).every((v) => v !== 'present'));
  assert.deepEqual([r.assessment_metrics.seizures.status, r.assessment_metrics.seizures.source], ['present', 'reporter_only']);
});

// ---------------------------------------------------------------------------
// Poisoning
// ---------------------------------------------------------------------------
test('suspected poisoning WITHOUT visible symptoms → high + urgent veterinary assessment, urgent queue', () => {
  const r = run({ ...HEALTHY, poisoning_suspected: 'yes', poison_substance: 'rat poison' });
  assert.deepEqual([r.severity, r.urgency_level, r.review_queue, r.poisoning_suspected], ['high', 'urgent', 'urgent', true]);
  assert.ok(r.review_reasons.includes('suspected poisoning'));
  assert.deepEqual([r.assessment_metrics.poisoning.status, r.assessment_metrics.poisoning.source, r.assessment_metrics.poisoning.substance], ['present', 'reporter_only', 'rat poison']);
  assert.match(r.incident_summary, /Poisoning: poisoning suspected by the reporter \(not witnessed\)/);
  const seen = run({ ...HEALTHY, seen_consuming_poison: 'yes' });
  assert.equal(seen.severity, 'high');
});

test('poisoning with collapse → critical/immediate', () => {
  const r = run({ ...HEALTHY, poisoning_suspected: 'yes', unresponsive: 'yes' });
  assert.deepEqual([r.severity, r.urgency_level, r.review_queue], ['critical', 'immediate', 'urgent']);
});

// ---------------------------------------------------------------------------
// Review queues
// ---------------------------------------------------------------------------
test('medium → ROUTINE queue only (not urgent); separate from medical_emergency', () => {
  const r = run({ ...HEALTHY, eating_normally: 'no' });
  assert.equal(r.severity, 'medium');
  assert.equal(r.review_queue, 'routine');
  assert.notEqual(r.review_queue, 'urgent');
  assert.equal(r.medical_emergency, false);
  assert.equal(r.requires_human_review, true);
});

test('high and critical → URGENT queue; unclear → urgent; documented healthy low → no queue', () => {
  assert.equal(run({ ...HEALTHY, can_stand_independently: 'no' }).review_queue, 'urgent');
  assert.equal(run({ ...HEALTHY }, { visual_red_flags: { ...NO_FLAGS, heavy_bleeding: 'present', visible_bleeding: 'present' } }).review_queue, 'urgent');
  assert.equal(run({}).review_queue, 'urgent', 'no condition information → unclear → urgent');
  const low = run(HEALTHY);
  assert.deepEqual([low.severity, low.review_queue, low.requires_human_review], ['low', 'none', false]);
});

test('contradictions and environmental danger → urgent queue even if severity would be medium/low', () => {
  assert.equal(run({ ...HEALTHY, trapped: 'no' }, { visual_red_flags: { ...NO_FLAGS, entrapment: 'present' } }).review_queue, 'urgent');
  assert.equal(run({ ...HEALTHY, environmental_danger: 'yes' }).review_queue, 'urgent');
});

// ---------------------------------------------------------------------------
// Old incidents / storage compatibility
// ---------------------------------------------------------------------------
test('old incident without any new JSON fields (and without reported_symptoms) still assesses safely', () => {
  for (const answers of [undefined, {}, { visible_bleeding: 'yes' }]) {
    const r = finalizeAssessment(MODEL(), INC(answers), { images: IMG, modelId: 'm' });
    assert.ok(['unclear', 'medium'].includes(r.severity));
    assert.equal(r.welfare_status, 'unknown');
    assert.ok(r.assessment_metrics);
  }
  // An old stored assessment (pre-redesign output, no new fields) still renders through the API view.
  const oldRow = { id: 'old', status: 'succeeded', provider: 'openrouter', severity: 'high', urgency: 'urgent', requires_human_review: true, output: { severity: 'high', image_observations: [] }, created_at: 't' };
  const v = presentAssessment(oldRow, INC(undefined));
  assert.deepEqual([v.assessment_status, v.severity, v.welfare_status, v.assessment_kind, v.review_queue], ['completed', 'high', null, 'ai', 'urgent']);
  assert.deepEqual(rq.nextAssessmentStep(undefined, null).stage, 'medical');
});

test('welfare answers stay separate from medical answers (never counted as symptoms or condition information)', () => {
  const r = run({ welfare_status: 'abandoned' });
  assert.equal(r.severity, 'unclear', 'a situation answer alone is not condition information');
  assert.deepEqual(Object.keys(r.reporter_reported_symptoms), []);
  assert.ok(!buildVisionPrompt(INC({ welfare_status: 'abandoned' }), 1).includes('"welfare_status"'), 'the situation is not sent to the model');
});

// ---------------------------------------------------------------------------
// Answer submission (storage safety, idempotency, permissions)
// ---------------------------------------------------------------------------
function harness({ reported = {}, status = 'Reported', reporter = 'u1', latest = 'raw' } = {}) {
  const db = { reported: { ...reported }, derived: [], audits: [], queued: 0 };
  const original = run({});
  const originalCopy = structuredClone(original);
  rq.setQuestionDepsForTests({
    repo: {
      incident: async () => ({ ...INC(db.reported), reporter_id: reporter, rescue_status: status }),
      latestAssessment: async () => (latest ? { id: 'a1', status: 'completed', model: 'm:free', output: original } : null),
      latestCompleted: async () => (latest ? { id: 'a1', status: 'completed', model: 'm:free', output: original } : null),
      saveAnswersIfRevision: async (id, rev, patch) => { const cur = db.reported._rev ?? 0; if (cur !== rev) return false; db.reported = patch.reported_symptoms; return true; },
      insertDerived: async (row) => { db.derived.push(row); return `d${db.derived.length}`; },
    },
    audit: async (actor, action, type, id, details) => { db.audits.push(details); },
    queueAssessment: async () => { db.queued += 1; return { status: 'pending' }; },
    afterAssessment: async () => {},
  });
  return { db, original, originalCopy };
}
const REPORTER = { userId: 'u1', role: 'user' };
const RESCUER = { userId: 'r1', role: 'rescuer', isVerifiedRescuer: true };

test('repeated identical submission is idempotent: no change, no new assessment record, no AI call', async () => {
  const { db } = harness();
  const first = await rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes', welfare_status: 'lost' } });
  const second = await rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes', welfare_status: 'lost' } });
  assert.deepEqual([first.changed.length, second.changed.length], [2, 0]);
  assert.equal(second.reevaluation.mode, 'none');
  assert.equal(db.derived.length, 1, 'only the first submission created a re-evaluation record');
  assert.equal(db.queued, 0);
});

test('existing answers are not overwritten: "not sure" never erases a definite answer; a reporter cannot silently flip one', async () => {
  const { db } = harness({ reported: { eating_normally: 'no', drinking_normally: 'unsure' } });
  const res = await rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'unsure', drinking_normally: 'yes' } });
  assert.equal(db.reported.eating_normally, 'no');
  assert.equal(db.reported.drinking_normally, 'yes', '"not sure" can be refined');
  assert.deepEqual(res.not_changed.map((x) => x.key), ['eating_normally']);
  const flip = await rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes' } });
  assert.equal(db.reported.eating_normally, 'no');
  assert.match(flip.not_changed[0].reason, /rescuer or admin can correct/);
});

test('a verified rescuer can correct a definite answer; the correction is audited old → new', async () => {
  const { db } = harness({ reported: { eating_normally: 'no' } });
  const res = await rq.submitAnswers(RESCUER, ID, { answers: { eating_normally: 'yes' } });
  assert.equal(db.reported.eating_normally, 'yes');
  const pick = (c) => ({ key: c.key, from: c.from, to: c.to, by: c.by, role: c.role });
  const expected = [{ key: 'eating_normally', from: 'no', to: 'yes', by: 'r1', role: 'rescuer' }];
  assert.deepEqual(res.corrections.map(pick), expected);
  assert.deepEqual(db.audits.at(-1).corrections.map(pick), expected);
  // The correction history is also stored WITH the answers (same atomic write), and the revision moved on.
  assert.deepEqual(db.reported._corrections.map(pick), expected);
  assert.ok(db.reported._corrections[0].at);
  assert.equal(db.reported._rev, 1);
});

test('unauthorised users cannot submit or read questions; the AI agent cannot; closed incidents are refused', async () => {
  harness();
  await assert.rejects(rq.submitAnswers({ userId: 'stranger', role: 'user' }, ID, { answers: { eating_normally: 'yes' } }), /Only the reporter/);
  await assert.rejects(rq.getNextQuestions({ userId: 'stranger', role: 'user' }, ID), /Only the reporter/);
  await assert.rejects(rq.submitAnswers({ userId: 'r2', role: 'rescuer', isVerifiedRescuer: false }, ID, { answers: { eating_normally: 'yes' } }), /Only the reporter/);
  await assert.rejects(rq.submitAnswers(AGENT_ACTOR, ID, { answers: { eating_normally: 'yes' } }), /AI agent/);
  await assert.rejects(rq.submitAnswers(REPORTER, 'not-a-uuid', { answers: { eating_normally: 'yes' } }), /Invalid input/);
  await assert.rejects(rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'maybe' } }), /Invalid input/);
  await assert.rejects(rq.submitAnswers(REPORTER, ID, { answers: { fever: 'yes' } }), /Invalid input/);
  await assert.rejects(rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes' }, extra: 1 }), /Invalid input/);
  harness({ status: 'Rescued' });
  await assert.rejects(rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes' } }), /no longer be changed/);
});

test('original AI assessment unchanged after re-evaluation; the new record is distinguishable (provider rules, kind rules_reevaluation)', async () => {
  const { db, original, originalCopy } = harness();
  const res = await rq.submitAnswers(REPORTER, ID, { answers: { ...HEALTHY, poisoning_suspected: 'yes' } });
  assert.deepEqual(original, originalCopy);
  assert.equal(res.reevaluation.ai_calls, 0);
  const row = db.derived[0];
  assert.equal(row.provider, 'rules');
  assert.equal(row.output.derived_from_assessment_id, 'a1');
  assert.equal(row.output.severity, 'high', 'suspected poisoning applied by rules');
  const v = presentAssessment({ id: 'd1', ...row, created_at: 't' }, INC(db.reported));
  assert.equal(v.assessment_kind, 'rules_reevaluation');
  assert.equal(presentAssessment({ id: 'a1', status: 'completed', provider: 'openrouter', output: original, created_at: 't' }, INC({})).assessment_kind, 'ai');
});

test('question flow: walking is asked only after "can stand"; poison substance only after a poisoning "yes"; seizure follow-ups only after a seizure', () => {
  const keys = (a) => rq.nextAssessmentStep(a, null).questions.map((q) => q.key);
  assert.ok(!keys({}).includes('walks_normally_once_standing'));
  assert.ok(keys({ can_stand_independently: 'yes' }).includes('walks_normally_once_standing'));
  assert.ok(!keys({}).includes('poison_substance'));
  assert.ok(keys({ poisoning_suspected: 'yes' }).includes('poison_substance'));
  assert.ok(!keys({}).includes('seizure_ongoing'));
  assert.ok(keys({ seizures: 'yes' }).includes('seizure_ongoing') && keys({ seizures: 'yes' }).includes('multiple_seizures'));
  assert.ok(keys({ seizures: 'yes', multiple_seizures: 'yes' }).includes('recovered_between_seizures'));
});

test('routes: both endpoints require authentication; answers are rate-limited (writeLimiter)', () => {
  const src = readFileSync(new URL('../src/routes/index.js', import.meta.url), 'utf8');
  assert.match(src, /r\.get\('\/incidents\/:id\/questions', requireAuth,/);
  assert.match(src, /r\.post\('\/incidents\/:id\/answers', requireAuth, writeLimiter,/);
});

test('prompt v5: separates reporter text from photo evidence; no welfare; no wellness from a normal photo', () => {
  assert.equal(PROMPT_VERSION, 'vision-v6');
  const p = buildVisionPrompt(INC({ poisoning_suspected: 'yes', poison_substance: 'rat poison', welfare_status: 'abandoned' }), 1);
  assert.match(p, /A healthy-looking photo is not evidence of good health/);
  assert.match(p, /Reporter answers are never visual evidence/);
  assert.match(p, /not a medical sign and must not raise severity/);
  assert.match(p, /"suspected_substance_reported": "rat poison"/);
  assert.ok(!p.includes('"welfare_status"'));
});
