// Structured visual red flags → code-level floors (deterministic; no reliance on the model's wording). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { finalizeAssessment, notificationMessage } = await import('../src/agent/vision/finalize.js');
const { validate } = await import('../src/agent/vision/assess.js');
const { buildVisionPrompt } = await import('../src/agent/vision/prompt.js');
const { presentAssessment } = await import('../src/agent/vision/view.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');

const MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';
const IMG = [{ media_id: 'm1', mime: 'image/jpeg', bytes: 10, dataUrl: 'data:image/jpeg;base64,AAA' }];
const NO_FLAGS = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
const FLAGS = (over) => ({ ...NO_FLAGS, ...over });
// Like imported records: no symptom answers, medical "Unsure".
const INC = (over = {}) => ({
  id: 'i1', category: 'medical_attention', description: 'Dog seen near the road.', species: 'Dog', animal_count: 1,
  medical_attention_required: 'Unsure', injury_or_condition: null, reported_symptoms: {}, area_locality: 'Dasarahalli',
  latitude: 13.04, longitude: 77.51, ...over,
});
const OUT = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1,
  image_observations: [{ observation: 'A dog on a pavement', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good', visual_red_flags: { ...NO_FLAGS },
  evidence_comparison: [], evidence_conflicts: [], unknown_information: [],
  incident_summary: 'A dog.', severity: 'medium', urgency_level: 'urgent', urgency_reason: 'Needs checking.',
  medical_attention: 'unsure', confidence_score: 0.8, recommended_assistance: ['animal_rescuer'], missing_information: [],
  requires_human_review: false, ...over,
});
const run = (out, inc = INC(), images = IMG) => finalizeAssessment(out, inc, { images, modelId: MODEL });

test('REGRESSION jar case: model said medium/routine but photo shows entrapment → code raises to high/urgent + review', () => {
  // Mirrors the first real Nemotron run on inc_011 (prompt v1): medium/routine, confidence 0.85, no reporter answers.
  const r = run(OUT({ severity: 'medium', urgency_level: 'routine', confidence_score: 0.85, visual_red_flags: FLAGS({ entrapment: 'present' }) }),
    INC({ injury_or_condition: 'Head trapped in plastic jar' }));
  assert.equal(r.severity, 'high');
  assert.equal(r.urgency_level, 'urgent');
  assert.equal(r.requires_human_review, true);
  assert.ok(r.safety_adjustments.some((s) => /high\/urgent: photo appears to show entrapment/.test(s)));
  assert.match(r.incident_summary, /AI-observed red flags in the photo: entrapment/);
});

test('heavy bleeding or unresponsive appearance in the photo → critical/immediate even if the model said low', () => {
  for (const flag of ['heavy_bleeding', 'unresponsive_appearance']) {
    const r = run(OUT({ severity: 'low', urgency_level: 'routine', confidence_score: 0.95, visual_red_flags: FLAGS({ [flag]: 'present' }) }));
    assert.deepEqual([r.severity, r.urgency_level, r.requires_human_review], ['critical', 'immediate', true], flag);
  }
});

test('open fracture / limb position / unable to stand / hazard → ≥ high/urgent; open wound / blood → ≥ medium/urgent', () => {
  for (const flag of ['exposed_bone_or_open_fracture', 'abnormal_limb_position', 'unable_to_stand', 'immediate_environmental_hazard']) {
    const r = run(OUT({ severity: 'low', urgency_level: 'routine', visual_red_flags: FLAGS({ [flag]: 'present' }) }));
    assert.deepEqual([r.severity, r.urgency_level], ['high', 'urgent'], flag);
  }
  for (const flag of ['open_wound', 'visible_bleeding']) {
    const r = run(OUT({ severity: 'low', urgency_level: 'routine', visual_red_flags: FLAGS({ [flag]: 'present' }) }));
    assert.deepEqual([r.severity, r.urgency_level], ['medium', 'urgent'], flag);
  }
});

test('floors never lower a higher model result', () => {
  const r = run(OUT({ severity: 'critical', urgency_level: 'immediate', visual_red_flags: FLAGS({ open_wound: 'present' }) }));
  assert.deepEqual([r.severity, r.urgency_level], ['critical', 'immediate']);
});

test('"not_visible" / "cannot_determine" never change severity', () => {
  const r = run(OUT({ severity: 'medium', urgency_level: 'urgent', visual_red_flags: FLAGS({ heavy_bleeding: 'cannot_determine', entrapment: 'not_visible' }) }));
  assert.deepEqual([r.severity, r.urgency_level], ['medium', 'urgent']);
});

test('reporter answered "no" but photo shows the sign → neutral conflict + human review', () => {
  const r = run(OUT({ visual_red_flags: FLAGS({ entrapment: 'present' }) }), INC({ reported_symptoms: { trapped: 'no' } }));
  assert.ok(r.evidence_conflicts.some((c) => /Reporter answered "no" to trapped or unable to move freely; the photo appears to show entrapment/.test(c)));
  assert.equal(r.requires_human_review, true);
});

test('AI medical attention "no" becomes "unsure" when the photo shows a red flag', () => {
  const r = run(OUT({ medical_attention: 'no', visual_red_flags: FLAGS({ open_wound: 'present' }) }));
  assert.equal(r.medical_attention, 'unsure');
});

test('text-only: flags forced to no_image, image_quality no_image, invented "present" cannot raise the result', () => {
  const r = run(OUT({ visual_red_flags: FLAGS({ heavy_bleeding: 'present' }), severity: 'medium' }), INC(), []);
  assert.ok(Object.values(r.visual_red_flags).every((v) => v === 'no_image'));
  assert.equal(r.image_quality, 'no_image');
  assert.equal(r.severity, 'medium');
  assert.ok(r.safety_adjustments.some((s) => /Removed visual red flags/.test(s)));
});

test('with a photo, a "no_image" flag is treated as cannot_determine', () => {
  assert.equal(run(OUT({ visual_red_flags: FLAGS({ entrapment: 'no_image' }) })).visual_red_flags.entrapment, 'cannot_determine');
});

test('LOW / ROUTINE allowed only with positive evidence (good photo, no flags, no conflicts, confidence ≥ 0.7)', () => {
  const base = { severity: 'low', urgency_level: 'routine', medical_attention: 'no', confidence_score: 0.8 };
  const good = run(OUT(base), INC({ medical_attention_required: 'No' }));
  assert.deepEqual([good.severity, good.urgency_level, good.requires_human_review], ['low', 'routine', false]);
  const cases = [
    [{ confidence_score: 0.65 }, {}, /confidence 0.65 < 0.7/],
    [{ image_quality: 'limited' }, {}, /image quality limited/],
    [{ image_quality: 'poor' }, {}, /image quality poor/],
    [{ evidence_conflicts: ['photo may show a different animal'] }, {}, /conflicting evidence/],
    [{}, { medical_attention_required: 'Yes' }, /reporter says medical attention is required/],
    [{}, { reported_symptoms: { difficulty_walking: 'yes' } }, /./],
  ];
  for (const [o, i, why] of cases) {
    const r = run(OUT({ ...base, ...o }), INC({ medical_attention_required: 'No', ...i }));
    assert.notEqual(r.severity, 'low', String(why));
    assert.notEqual(r.urgency_level, 'routine', String(why));
    assert.ok(r.safety_adjustments.some((s) => why.test(s)), String(why));
    assert.equal(r.requires_human_review, true);
  }
  const textOnly = run(OUT({ ...base, confidence_score: 0.95 }), INC({ medical_attention_required: 'No' }), []);
  assert.deepEqual([textOnly.severity, textOnly.urgency_level], ['unclear', 'uncertain'], 'no photo → never low');
});

test('medium/routine at confidence 0.55 (previous gap) now becomes uncertain urgency', () => {
  const r = run(OUT({ severity: 'medium', urgency_level: 'routine', confidence_score: 0.55 }));
  assert.equal(r.urgency_level, 'uncertain');
});

test('schema: visual_red_flags and image_quality required with fixed values and every key', () => {
  const { visual_red_flags, ...noFlags } = OUT();
  assert.equal(validate(JSON.stringify(noFlags)).ok, false);
  assert.equal(validate(JSON.stringify(OUT({ visual_red_flags: FLAGS({ entrapment: 'yes' }) }))).ok, false);
  assert.equal(validate(JSON.stringify(OUT({ image_quality: 'blurry' }))).ok, false);
  const missingKey = { ...NO_FLAGS };
  delete missingKey.entrapment;
  assert.equal(validate(JSON.stringify(OUT({ visual_red_flags: missingKey }))).ok, false);
  assert.equal(validate(JSON.stringify(OUT())).ok, true);
});

test('prompt v3 asks for flags from the photo only; notification and API view carry them', () => {
  const p = buildVisionPrompt(INC(), 1);
  assert.match(p, /VISUAL RED FLAGS \(from the PHOTO only; never copy them from the report\)/);
  assert.match(p, /"entrapment": flag/);
  const r = run(OUT({ visual_red_flags: FLAGS({ entrapment: 'present' }) }));
  assert.match(notificationMessage(r), /Photo red flags: entrapment/);
  const view = presentAssessment({ id: 'x', status: 'completed', output: r, created_at: 't' }, INC());
  assert.equal(view.ai_visual_red_flags.entrapment, 'present');
  assert.equal(view.image_quality, 'good');
});
