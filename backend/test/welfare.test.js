// Welfare vs medical severity, reporter medical rules, assessment metrics and the two-stage question flow.
// Expected results are derived from the documented rules (docs/AI_ASSESSMENT.md), not from synthetic labels.
// No database, no network, no AI calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { finalizeAssessment } = await import('../src/agent/vision/finalize.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const { presentAssessment } = await import('../src/agent/vision/view.js');
const { ReportedSymptomsSchema } = await import('../src/lib/symptoms.js');
const rq = await import('../src/services/reporterQuestions.js');
const { AGENT_ACTOR } = await import('../src/lib/actor.js');

const IMG = [{ media_id: 'm1', mime: 'image/jpeg', bytes: 1, dataUrl: 'data:,' }];
const NO_FLAGS = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
const HEALTHY_ANSWERS = {
  eating_normally: 'yes', drinking_normally: 'yes', can_stand_independently: 'yes', walks_normally_once_standing: 'yes', weak_or_lethargic: 'no',
  vomiting_or_diarrhoea: 'no', coughing_or_breathing_difficulty: 'no', wounds_bleeding_swelling_discharge: 'no', seizures: 'no',
  seen_consuming_poison: 'no', poisoning_suspected: 'no',
};
const MODEL = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1, image_observations: [{ observation: 'A dog standing on a pavement', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good', visual_red_flags: { ...NO_FLAGS }, evidence_comparison: [], evidence_conflicts: [], unknown_information: [],
  incident_summary: 'model text', severity: 'low', urgency_level: 'routine', urgency_reason: 'No visible concern.', medical_attention: 'no',
  confidence_score: 0.85, recommended_assistance: ['animal_rescuer'], missing_information: [], requires_human_review: false, ...over,
});
const INC = (answers = {}, over = {}) => ({
  id: 'i1', category: 'abandonment_lost_found', incident_subtype: null, species: 'Dog', animal_count: 1, description: 'A dog alone near the gate since morning.',
  medical_attention_required: 'Unsure', reported_symptoms: answers, area_locality: 'Begur', latitude: 12.9, longitude: 77.6, ...over,
});
const run = (answers, modelOver = {}, incOver = {}, images = IMG) => finalizeAssessment(MODEL(modelOver), INC(answers, incOver), { images, modelId: 'm:free' });

// 1–4: welfare is independent of medical severity
test('1. healthy abandoned dog: welfare abandoned, medical LOW, rescue still required, no medical emergency, not flooding review', () => {
  const r = run({ ...HEALTHY_ANSWERS, welfare_status: 'abandoned' });
  assert.deepEqual([r.welfare_status, r.welfare_source, r.severity, r.medical_severity], ['abandoned', 'reporter', 'low', 'low']);
  assert.equal(r.rescue_requirement, 'yes');
  assert.equal(r.medical_emergency, false);
  assert.equal(r.requires_human_review, false, 'a healthy, well-documented low case does not enter the urgent review queue');
});

test('2. healthy lost dog: welfare lost, medical LOW', () => {
  const r = run({ ...HEALTHY_ANSWERS, welfare_status: 'lost' });
  assert.deepEqual([r.welfare_status, r.severity, r.rescue_requirement], ['lost', 'low', 'yes']);
});

test('3. healthy community dog: welfare community_animal, medical LOW, routine community support only', () => {
  const r = run({ ...HEALTHY_ANSWERS, welfare_status: 'community_animal' }, {}, { category: 'medical_attention' });
  assert.deepEqual([r.welfare_status, r.severity, r.rescue_requirement], ['community_animal', 'low', 'community_support']);
});

test('4. unknown welfare: stays unknown — never assumed abandoned because the animal is outdoors or alone', () => {
  const r = run(HEALTHY_ANSWERS, {}, { category: 'medical_attention', description: 'Dog alone outside on the street at night.' });
  assert.deepEqual([r.welfare_status, r.welfare_source, r.rescue_requirement], ['unknown', 'none', 'assess']);
  // The report category is used only when the reporter chose it explicitly:
  assert.equal(run(HEALTHY_ANSWERS, {}, { incident_subtype: 'abandonment' }).welfare_status, 'abandoned');
  // Welfare never changes medical severity:
  for (const w of ['abandoned', 'lost', 'community_animal', 'unknown']) assert.equal(run({ ...HEALTHY_ANSWERS, welfare_status: w }).severity, 'low', w);
});

test('5. healthy appearance but unknown symptoms ("not sure" everywhere) → medical UNCLEAR + human review', () => {
  const unsure = Object.fromEntries(Object.keys(HEALTHY_ANSWERS).map((k) => [k, 'unsure']));
  for (const answers of [{}, unsure]) {
    const r = run(answers);
    assert.deepEqual([r.severity, r.urgency_level, r.requires_human_review], ['unclear', 'uncertain', true]);
    assert.ok(r.safety_adjustments.some((s) => /no condition information/.test(s)));
  }
});

test('6. mild dehydration (reported reduced drinking only): medium, never auto high/critical', () => {
  const r = run({ ...HEALTHY_ANSWERS, drinking_normally: 'no' });
  assert.equal(r.severity, 'medium');
  assert.ok(!['high', 'critical'].includes(r.severity));
  assert.equal(r.assessment_metrics.hydration_concern.status, 'present');
  assert.equal(r.assessment_metrics.hydration_concern.source, 'reporter_only');
});

test('7. weakness alone: not high/critical; follow-up questions + review instead of a guess', () => {
  const r = run({ weak_or_lethargic: 'yes' });
  assert.ok(!['high', 'critical', 'low'].includes(r.severity), r.severity);
  assert.equal(r.requires_human_review, true);
  assert.deepEqual(r.follow_up_questions, ['can_stand_independently', 'condition_worsening']);
  // Mild tiredness confirmed (walking normally, not worsening) → medium, no follow-up
  const mild = run({ ...HEALTHY_ANSWERS, weak_or_lethargic: 'yes', condition_worsening: 'no' });
  assert.deepEqual([mild.severity, mild.follow_up_questions], ['medium', []]);
  // The legacy key behaves the same way (no blanket medium/urgent any more)
  assert.ok(!['high', 'critical'].includes(run({ unusual_weakness: 'yes' }).severity));
});

test('8. weakness with inability to stand → high/urgent + review', () => {
  const r = run({ weak_or_lethargic: 'yes', can_stand_independently: 'no' });
  assert.deepEqual([r.severity, r.urgency_level, r.requires_human_review], ['high', 'urgent', true]);
  const worse = run({ weak_or_lethargic: 'yes', condition_worsening: 'yes' });
  assert.equal(worse.severity, 'high', 'weakness with deterioration');
  const dehydratedWeak = run({ drinking_normally: 'no', weak_or_lethargic: 'yes' });
  assert.equal(dehydratedWeak.severity, 'high', 'reduced drinking + weakness');
});

test('9. severe dehydration with collapse → critical/immediate', () => {
  const r = run({ drinking_normally: 'no', weak_or_lethargic: 'yes', unresponsive: 'yes' });
  assert.deepEqual([r.severity, r.urgency_level, r.medical_emergency, r.requires_human_review], ['critical', 'immediate', true, true]);
});

test('10. heavy bleeding in the photo keeps the critical floor even with a confident "low" from the model', () => {
  const r = run({ ...HEALTHY_ANSWERS, welfare_status: 'abandoned' }, { visual_red_flags: { ...NO_FLAGS, heavy_bleeding: 'present', visible_bleeding: 'present' }, confidence_score: 0.99 });
  assert.deepEqual([r.severity, r.urgency_level, r.requires_human_review], ['critical', 'immediate', true]);
});

test('11. superficial wound: low or medium depending on evidence (reported wound alone → medium; nothing visible and none reported → low)', () => {
  assert.equal(run({ ...HEALTHY_ANSWERS, wounds_bleeding_swelling_discharge: 'yes' }).severity, 'medium');
  assert.equal(run({ ...HEALTHY_ANSWERS, wounds_bleeding_swelling_discharge: 'yes' }, { severity: 'medium', urgency_level: 'routine' }).severity, 'medium');
  assert.equal(run(HEALTHY_ANSWERS).severity, 'low');
  assert.equal(run({ ...HEALTHY_ANSWERS }, { visual_red_flags: { ...NO_FLAGS, open_wound: 'present' } }).severity, 'medium');
});

test('12. missing image: visual flags all no_image, reporter answers still drive the rules', () => {
  const r = run({ unresponsive: 'yes' }, { visual_red_flags: { ...NO_FLAGS, entrapment: 'present' } }, {}, []);
  assert.ok(Object.values(r.visual_red_flags).every((v) => v === 'no_image'));
  assert.equal(r.severity, 'critical', 'reported collapse still applies without a photo');
  assert.equal(r.assessment_metrics.responsiveness.image, null);
  assert.equal(r.assessment_metrics.responsiveness.reporter, 'present');
});

test('13. incomplete information never silently becomes low', () => {
  const r = run(HEALTHY_ANSWERS, {}, { completeness_status: 'Insufficient' });
  assert.deepEqual([r.severity, r.urgency_level, r.requires_human_review], ['unclear', 'uncertain', true]);
});

test('14. immediate environmental danger is not ignored when medical severity looks low', () => {
  const r = run({ ...HEALTHY_ANSWERS, environmental_danger: 'yes', welfare_status: 'community_animal' });
  assert.equal(r.environmental_danger, true);
  assert.equal(r.rescue_requirement, 'yes');
  assert.ok(['high', 'critical'].includes(r.severity));
  assert.match(r.incident_summary, /Immediate environmental danger/);
  const visual = run({ ...HEALTHY_ANSWERS }, { visual_red_flags: { ...NO_FLAGS, immediate_environmental_hazard: 'present' } });
  assert.deepEqual([visual.environmental_danger, visual.rescue_requirement], [true, 'yes']);
});

test('15. conflicting information → human review', () => {
  const r = run({ ...HEALTHY_ANSWERS, trapped: 'no' }, { visual_red_flags: { ...NO_FLAGS, entrapment: 'present' } });
  assert.equal(r.requires_human_review, true);
  assert.equal(r.assessment_metrics.contradictions.status, 'present');
});

test('critical red flags beat confidence: collapse reported + model "low" at 0.99 → critical', () => {
  assert.equal(run({ unresponsive: 'yes' }, { confidence_score: 0.99 }).severity, 'critical');
});

test('metrics: 12 independent dimensions (+ seizures, poisoning) with allowed statuses; "no" answers are kept, never treated as proof', () => {
  const r = run({ ...HEALTHY_ANSWERS, vomiting_or_diarrhoea: 'unsure' });
  assert.deepEqual(Object.keys(r.assessment_metrics).sort(), ['visible_injury', 'mobility', 'responsiveness', 'hydration_concern', 'eating_drinking', 'vomiting_diarrhoea', 'respiratory', 'other_symptoms', 'environmental_danger', 'image_quality', 'information_completeness', 'contradictions', 'seizures', 'poisoning'].sort());
  const allowed = ['present', 'not_reported', 'not_visible', 'cannot_determine', 'not_applicable'];
  for (const [k, m] of Object.entries(r.assessment_metrics)) assert.ok(allowed.includes(m.status), `${k}: ${m.status}`);
  assert.equal(r.assessment_metrics.vomiting_diarrhoea.status, 'cannot_determine');
  assert.equal(r.assessment_metrics.mobility.reporter, 'not_present_reported');
});

test('seizures and coughing: seizures → high + review; coughing alone → medium; coughing + weakness → high', () => {
  assert.equal(run({ ...HEALTHY_ANSWERS, seizures: 'yes' }).severity, 'high');
  assert.equal(run({ ...HEALTHY_ANSWERS, coughing_or_breathing_difficulty: 'yes' }).severity, 'medium');
  assert.equal(run({ coughing_or_breathing_difficulty: 'yes', weak_or_lethargic: 'yes' }).severity, 'high');
});

test('input validation: new keys accepted, yes/no/unsure only, welfare enum, unknown keys rejected, old keys still accepted', () => {
  assert.equal(ReportedSymptomsSchema.safeParse({ eating_normally: 'yes', welfare_status: 'abandoned', other_symptoms: 'limps on left', visible_bleeding: 'no' }).success, true);
  assert.equal(ReportedSymptomsSchema.safeParse({ eating_normally: 'maybe' }).success, false);
  assert.equal(ReportedSymptomsSchema.safeParse({ welfare_status: 'stray' }).success, false);
  assert.equal(ReportedSymptomsSchema.safeParse({ fever: 'yes' }).success, false);
});

// ---------------------------------------------------------------------------
// Two-stage question flow
// ---------------------------------------------------------------------------
test('flow: healthy-looking photo → situation question first, then medical questions', () => {
  const out = run({});
  const s1 = rq.nextAssessmentStep({}, out);
  assert.equal(s1.appears_healthy, true);
  assert.equal(s1.stage, 'situation');
  assert.equal(s1.questions[0].text, 'What is the situation with this animal?');
  assert.deepEqual(s1.questions[0].options.map((o) => o.value), ['abandoned', 'lost', 'community_animal', 'unknown']);
  const s2 = rq.nextAssessmentStep({ welfare_status: 'abandoned' }, out);
  assert.equal(s2.stage, 'medical');
  assert.ok(s2.questions.some((q) => q.text === 'Is the animal eating normally?'));
  assert.deepEqual(s2.questions[0].options.map((o) => o.label), ['Yes', 'No', 'Not sure / unable to observe']);
});

test('flow: visible warning sign → medical questions first; answered questions are never asked again; conditional follow-ups', () => {
  const injured = run({}, { visual_red_flags: { ...NO_FLAGS, open_wound: 'present' } });
  assert.equal(rq.nextAssessmentStep({}, injured).stage, 'medical');
  const step = rq.nextAssessmentStep({ eating_normally: 'yes', drinking_normally: 'unsure', can_stand_independently: 'yes', walks_normally_once_standing: 'no' }, injured);
  const keys = step.questions.map((q) => q.key);
  assert.ok(!keys.includes('eating_normally') && !keys.includes('drinking_normally'), 'already answered (incl. "not sure")');
  assert.ok(keys.includes('condition_worsening'), 'asked because there is a concern');
  assert.ok(!rq.nextAssessmentStep({ can_stand_independently: 'no' }, injured).questions.some((q) => q.key === 'walks_normally_once_standing'), 'walking is only asked once the animal can stand');
  assert.ok(rq.nextAssessmentStep({ can_stand_independently: 'yes' }, injured).questions.some((q) => q.key === 'walks_normally_once_standing'));
  const done = rq.nextAssessmentStep({ ...HEALTHY_ANSWERS, examined_by_vet: 'no', welfare_status: 'lost', other_symptoms: '' }, injured);
  assert.equal(done.stage, 'complete');
});

test('answers: stored, rules re-evaluated on the stored AI output with ZERO AI calls, original assessment untouched', async () => {
  const original = run({}, {}, { incident_subtype: null });
  const originalCopy = structuredClone(original);
  const saved = {};
  const inserted = [];
  let aiQueued = 0;
  rq.setQuestionDepsForTests({
    repo: {
      incident: async () => ({ ...INC({}), reporter_id: 'u1' }),
      latestAssessment: async () => ({ id: 'a1', status: 'completed', model: 'm:free', output: original }),
      latestCompleted: async () => ({ id: 'a1', status: 'completed', model: 'm:free', output: original }),
      saveAnswersIfRevision: async (id, rev, patch) => { Object.assign(saved, patch); return true; },
      insertDerived: async (row) => { inserted.push(row); return 'a2'; },
    },
    audit: async () => {}, queueAssessment: async () => { aiQueued += 1; return { status: 'pending' }; },
    afterAssessment: async () => {},
  });
  const res = await rq.submitAnswers({ userId: 'u1', role: 'user' }, '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d', { answers: { ...HEALTHY_ANSWERS, welfare_status: 'abandoned' } });
  assert.equal(aiQueued, 0, 'no AI call');
  assert.deepEqual([res.reevaluation.mode, res.reevaluation.ai_calls, res.reevaluation.severity, res.reevaluation.welfare_status], ['rules_only', 0, 'low', 'abandoned']);
  assert.equal(saved.reported_symptoms.welfare_status, 'abandoned');
  assert.equal(inserted[0].provider, 'rules');
  assert.equal(inserted[0].output.derived_from_assessment_id, 'a1');
  assert.deepEqual(original, originalCopy, 'original AI assessment unchanged');
  assert.equal(original.severity, 'unclear', 'before the answers the same AI output was "unclear" (no condition information)');
});

test('answers: without stored AI output the normal AI assessment is queued instead', async () => {
  let queued = 0;
  rq.setQuestionDepsForTests({
    repo: { incident: async () => ({ ...INC({}), reporter_id: 'u1' }), latestAssessment: async () => null, latestCompleted: async () => null, saveAnswersIfRevision: async () => true, insertDerived: async () => 'x' },
    audit: async () => {}, queueAssessment: async () => { queued += 1; return { status: 'pending' }; }, afterAssessment: async () => {},
  });
  const res = await rq.submitAnswers({ userId: 'u1', role: 'user' }, '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d', { answers: { eating_normally: 'yes' } });
  assert.deepEqual([res.reevaluation.mode, queued], ['ai_queued', 1]);
});

test('answers: only the reporter or a verified rescuer/admin; never the AI agent', async () => {
  rq.setQuestionDepsForTests({ repo: { incident: async () => ({ ...INC({}), reporter_id: 'u1' }) }, audit: async () => {} });
  const ID = '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d';
  await assert.rejects(rq.submitAnswers({ userId: 'someone-else', role: 'user' }, ID, { answers: { eating_normally: 'yes' } }), /Only the reporter/);
  await assert.rejects(rq.submitAnswers(AGENT_ACTOR, ID, { answers: { eating_normally: 'yes' } }), /AI agent/);
  await assert.rejects(rq.submitAnswers({ userId: 'u1', role: 'user' }, ID, { answers: {} }), /No answers/);
});

test('API compatibility: existing fields unchanged, new fields additive', () => {
  const r = run({ ...HEALTHY_ANSWERS, welfare_status: 'abandoned' });
  const view = presentAssessment({ id: 'x', status: 'completed', output: r, severity: r.severity, urgency: r.urgency_level, created_at: 't' }, INC({ ...HEALTHY_ANSWERS, welfare_status: 'abandoned' }));
  for (const k of ['assessment_status', 'severity', 'urgency', 'medical_attention', 'confidence', 'requires_human_review', 'rescuer_summary', 'reporter_provided', 'ai_image_observations', 'ai_visual_red_flags', 'image_quality', 'ai_conclusions', 'admin_confirmed']) {
    assert.ok(k in view, `existing field ${k}`);
  }
  assert.deepEqual([view.severity, view.medical_severity, view.welfare_status, view.rescue_requirement, view.medical_emergency], ['low', 'low', 'abandoned', 'yes', false]);
  assert.equal(view.reporter_provided.welfare_status, 'abandoned');
  assert.equal(view.reporter_provided.reported_symptoms.eating_normally, 'yes');
});
