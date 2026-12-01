// Reporter FREE-TEXT claims as severity evidence (src/lib/reportedTextClaims.js, text-claims-v1) and their effect in
// finalizeAssessment. Approved defaults: capped at HIGH; hedged claims still count; "met with an accident" only asks;
// a text floor replaces UNCLEAR; English only; no floors for maggots/burns/attacks. No network, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { extractTextClaims, evaluateTextClaims, CLAIM_RULES, TEXT_CLAIMS_VERSION } = await import('../src/lib/reportedTextClaims.js');
const { finalizeAssessment } = await import('../src/agent/vision/finalize.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const { presentAssessment } = await import('../src/agent/vision/view.js');

const ev = (text, answers = {}, field = 'description') => evaluateTextClaims({ [field]: text, reported_symptoms: answers }, answers);
const floors = (e) => e.floors.map((f) => `${f.rule}:${f.severity}/${f.urgency}`);

const NO_FLAGS = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
const OUT = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1, image_observations: [{ observation: 'A brown dog lying on dirt ground', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good', visual_red_flags: { ...NO_FLAGS }, evidence_comparison: [], evidence_conflicts: [], unknown_information: [],
  incident_summary: 'model text', severity: 'medium', urgency_level: 'urgent', urgency_reason: 'r', medical_attention: 'unsure',
  confidence_score: 0.8, recommended_assistance: [], missing_information: [], requires_human_review: false, ...over,
});
const HEALTHY = {
  eating_normally: 'yes', drinking_normally: 'yes', can_stand_independently: 'yes', walks_normally_once_standing: 'yes',
  weak_or_lethargic: 'no', vomiting_or_diarrhoea: 'no', coughing_or_breathing_difficulty: 'no', wounds_bleeding_swelling_discharge: 'no',
  seizures: 'no', seen_consuming_poison: 'no', poisoning_suspected: 'no',
};
const INC = (over = {}) => ({ id: 'inc-t', category: 'medical_attention', species: 'Dog', animal_count: 1, description: 'Dog near the market.', injury_or_condition: null, medical_attention_required: 'Unsure', reported_symptoms: {}, area_locality: 'Kalkere', latitude: 12.9, longitude: 77.6, ...over });
const IMG = [{ media_id: 'm1', mime: 'image/jpeg', bytes: 4, dataUrl: 'data:image/jpeg;base64,QUJDRA==' }];
const fin = (out, inc) => finalizeAssessment(out, inc, { images: IMG, modelId: 'm' });

// ---------- rules ----------
test('provenance: field, exact words, offsets, sentence and version; hedged claims still add the floor', () => {
  const t = 'Suspected fractured lower limbs after being run over by a car.';
  const e = ev(t, {}, 'injury_or_condition');
  assert.deepEqual(e.claims.map((c) => c.rule).sort(), ['suspected_fracture', 'vehicle_strike']);
  for (const c of e.claims) {
    assert.equal(c.field, 'injury_or_condition');
    assert.equal(t.slice(c.start, c.end), c.matched);
    assert.equal(c.hedged, true);
    assert.equal(c.status, 'active');
    assert.equal(c.version, TEXT_CLAIMS_VERSION);
  }
  assert.deepEqual(floors(e).sort(), ['suspected_fracture:high/urgent', 'vehicle_strike:high/urgent']);
  assert.ok(e.floors.every((f) => /^reporter text \(not visually confirmed\): .*\(reporter is unsure\)$/.test(f.reason)));
});

test('negated, near-miss and past claims are recorded with a status but add no floor', () => {
  assert.deepEqual(ev('The dog was almost hit by a car, it ran away and looks fine.').claims.map((c) => c.status), ['near_miss']);
  const past = ev('Hit by a car last year, the leg healed; now it just needs food.');
  assert.deepEqual(past.claims.map((c) => c.status), ['past']);
  assert.deepEqual(floors(past), []);
  assert.ok(past.followUps.includes('Is this a current problem or an old one?'));
  assert.deepEqual(floors(ev('No injuries, just lost and hungry.')), []);
  const mixed = ev("Not bleeding, but it can't put weight on the back leg.");
  assert.equal(mixed.claims.find((c) => c.rule === 'bleeding').status, 'negated');
  assert.deepEqual(floors(mixed), ['limping:medium/urgent'], 'negation stops at "but"');
});

test('cap: no rule can make a case CRITICAL from text alone', () => {
  assert.ok(CLAIM_RULES.every((r) => !r.floor || r.floor[0] !== 'critical'));
  const e = ev('Puppy is not moving and not responding since morning.');
  assert.deepEqual(floors(e), ['unresponsive:high/immediate']);
  assert.equal(e.floors[0].capped_from, 'critical');
});

test('everyday words do not trigger; "met with an accident" only asks; maggots/burns are mild only', () => {
  assert.deepEqual(ev('Dog sleeping in the car park near the bus stop.').claims, []);
  const acc = ev('Dog met with an accident near Silk Board.');
  assert.deepEqual(floors(acc), []);
  assert.deepEqual(acc.followUps, ['Was the animal hit by a vehicle or did it fall?']);
  const mag = ev('Dog with maggots and a burn on the back.');
  assert.deepEqual(floors(mag), []);
  assert.deepEqual(mag.mild, ['a wound, swelling or skin lesion']);
  assert.deepEqual(ev('Gaadi ne takkar maari, kutta uth nahi pa raha.').claims, [], 'other languages: no claims (as before)');
});

test('a contradicting structured answer wins (recorded as a conflict); a confirming one keeps the floor; events stay', () => {
  const t = 'Run over by a car, cannot stand.';
  const no = ev(t, { can_stand_independently: 'yes' });
  assert.deepEqual(floors(no), ['vehicle_strike:high/urgent'], 'the event is never undone by an answer');
  assert.equal(no.claims.find((c) => c.rule === 'cannot_stand').status, 'contradicted_by_answer');
  assert.match(no.conflicts[0], /report text mentions cannot stand or walk \("cannot stand"\); the reporter's answer \(can_stand_independently = yes\) says otherwise\. The answer is used\./);
  assert.equal(no.metrics.mobility, 'contradicted');
  const yes = ev(t, { can_stand_independently: 'no' });
  assert.equal(yes.claims.find((c) => c.rule === 'cannot_stand').status, 'confirmed_by_answer');
  assert.deepEqual(floors(yes).sort(), ['cannot_stand:high/urgent', 'vehicle_strike:high/urgent']);
});

test('prolonged immobility asks the structured question instead of escalating', () => {
  const e = ev('In distress; lying at location for 4 days');
  assert.deepEqual(floors(e), []);
  assert.deepEqual(e.followUpKeys, ['can_stand_independently']);
  assert.deepEqual(ev('In distress; lying at location for 4 days', { can_stand_independently: 'yes' }).followUpKeys, []);
});

// ---------- effect in finalizeAssessment ----------
test('inc_010 pattern: no visible injury, model MEDIUM → HIGH/urgent from the report text, urgent review, photo untouched', () => {
  const r = fin(OUT({ severity: 'medium', urgency_level: 'urgent' }), INC({ injury_or_condition: 'Suspected fractured lower limbs after being run over by a car', description: 'Car ran over a brown Indie dog. Suspected fractured lower limbs.', medical_attention_required: 'Yes' }));
  assert.deepEqual([r.severity, r.urgency_level, r.review_queue], ['high', 'urgent', 'urgent']);
  assert.equal(r.model_proposed_severity, 'medium');
  assert.ok(r.review_reasons.includes('severity raised by the report text (not visually confirmed)'));
  assert.ok(Object.values(r.visual_red_flags).every((v) => v !== 'present'), 'text never sets a photo sign');
  const textBasis = r.severity_basis.filter((b) => b.source === 'reporter_text');
  assert.deepEqual(textBasis.map((b) => b.reason.split(':')[1].trim().split(' "')[0]).sort(), ['hit or run over by a vehicle', 'suspected fracture']);
  assert.ok(r.reported_text_claims.length >= 3 && r.reported_text_claims.every((c) => c.field && c.matched && c.status));
  assert.equal(r.text_claims_version, 'text-claims-v1');
  assert.deepEqual(r.evidence_parameters.mobility, { ...r.evidence_parameters.mobility, status: 'positive', visual: 'unknown', reporter: 'not_reported', reporter_text: 'positive', basis: 'reporter_text_unconfirmed' });
  assert.match(r.ai_insight.text, /From the report text \(the reporter's account, not confirmed by the photo\): hit or run over by a vehicle and suspected fracture\./);
  assert.match(r.ai_insight.text, /Severity is HIGH because of: reporter text \(not visually confirmed\)/);
  assert.match(r.ai_insight.text, /this severity rests on the reporter's description, which the photo does not confirm; confirm on site/);
  assert.doesNotMatch(r.ai_insight.text, /The photo appears to show/);
  assert.match(r.incident_summary, /The report text mentions hit or run over by a vehicle and suspected fracture \(reporter's account, not confirmed by the photo\)/);
});

test('text is applied last: when the photo already shows the sign, the adjustment cites the photo', () => {
  const r = fin(OUT({ severity: 'medium', urgency_level: 'routine', visual_red_flags: { ...NO_FLAGS, entrapment: 'present' } }), INC({ injury_or_condition: 'Head trapped in plastic jar' }));
  assert.equal(r.severity, 'high');
  assert.ok(r.safety_adjustments.some((s) => /high\/urgent: photo appears to show entrapment/.test(s)));
  assert.ok(!r.safety_adjustments.some((s) => /reporter text/.test(s)), 'text did not raise anything further');
  assert.ok(r.severity_basis.some((b) => b.source === 'reporter_text'), 'still recorded in the severity basis');
  assert.equal(r.evidence_parameters.environmental_danger.basis, undefined, 'photo-confirmed: not a text-only basis');
});

test('never lowers: a CRITICAL photo finding stays CRITICAL with only a mild text claim', () => {
  const r = fin(OUT({ severity: 'critical', urgency_level: 'immediate', visual_red_flags: { ...NO_FLAGS, heavy_bleeding: 'present', visible_bleeding: 'present' } }), INC({ description: 'Dog limping near the shop.' }));
  assert.deepEqual([r.severity, r.urgency_level], ['critical', 'immediate']);
});

test('cap in finalize: "not moving" → HIGH/immediate; the structured answer "unresponsive" still gives CRITICAL', () => {
  const t = fin(OUT({ severity: 'low', urgency_level: 'routine' }), INC({ description: 'Puppy not moving since morning.' }));
  assert.deepEqual([t.severity, t.urgency_level], ['high', 'immediate']);
  const s = fin(OUT({ severity: 'low', urgency_level: 'routine' }), INC({ description: 'Puppy not moving since morning.', reported_symptoms: { unresponsive: 'yes' } }));
  assert.equal(s.severity, 'critical');
});

test('a structured answer that contradicts the text wins; the disagreement goes to urgent review as a conflict', () => {
  const r = fin(OUT({ severity: 'low', urgency_level: 'routine', confidence_score: 0.9 }), INC({ description: 'Dog cannot get up.', reported_symptoms: { ...HEALTHY } }));
  assert.notEqual(r.severity, 'high', 'no text floor once the reporter answered that it can stand');
  assert.ok(r.evidence_conflicts.some((c) => /says otherwise\. The answer is used\./.test(c)));
  assert.equal(r.review_queue, 'urgent');
  assert.equal(r.evidence_parameters.mobility.status, 'conflicting');
  assert.equal(r.evidence_parameters.mobility.reporter_text, 'contradicted_by_answer');
});

test('negated text never blocks LOW and never creates "negative" evidence', () => {
  const r = fin(OUT({ severity: 'low', urgency_level: 'routine', confidence_score: 0.9, medical_attention: 'no' }), INC({ description: 'No injuries, just lost and hungry.', reported_symptoms: { ...HEALTHY } }));
  assert.equal(r.severity, 'low');
  assert.ok(Object.values(r.evidence_parameters).every((p) => p.reporter_text !== 'negative'));
  assert.equal(r.reported_text_claims[0].status, 'negated');
});

test('a mild text claim turns a model LOW into MEDIUM (routine), like a mild structured answer', () => {
  const r = fin(OUT({ severity: 'low', urgency_level: 'routine', confidence_score: 0.9 }), INC({ description: 'Small wound on the ear.', reported_symptoms: { ...HEALTHY, wounds_bleeding_swelling_discharge: undefined } }));
  assert.deepEqual([r.severity, r.urgency_level], ['medium', 'routine']);
  assert.ok(r.safety_adjustments.some((s) => /report text mentions a wound, swelling or skin lesion \(reported, not visually confirmed\)/.test(s)));
});

test('prolonged immobility: asks "Can it stand?" and blocks LOW', () => {
  const r = fin(OUT({ severity: 'low', urgency_level: 'routine', confidence_score: 0.9 }), INC({ injury_or_condition: 'In distress; lying at location for 4 days' }));
  assert.ok(r.follow_up_questions.includes('can_stand_independently'));
  assert.notEqual(r.severity, 'low');
});

test('poor photo + reporter text "limping": the text floor replaces UNCLEAR (approved default)', () => {
  const cd = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'cannot_determine']));
  const r = fin(OUT({ severity: 'unclear', urgency_level: 'uncertain', image_quality: 'poor', confidence_score: 0.1, visual_red_flags: cd, image_observations: [] }), INC({ description: 'Brown dog limping near the bus stop, scared.' }));
  assert.deepEqual([r.severity, r.urgency_level, r.review_queue], ['medium', 'urgent', 'urgent']);
});

test('re-evaluation is deterministic: the same stored model output + new answers gives the new result with no model call', () => {
  const raw = OUT({ severity: 'medium', urgency_level: 'urgent' });
  const inc = INC({ description: 'Dog cannot get up near the shop.' });
  const before = fin(raw, inc);
  const after = fin(raw, { ...inc, reported_symptoms: { can_stand_independently: 'yes', walks_normally_once_standing: 'yes' } });
  assert.equal(before.severity, 'high');
  assert.equal(after.reported_text_claims.find((c) => c.rule === 'cannot_stand').status, 'contradicted_by_answer');
  assert.equal(after.ai_insight.model_calls, 0);
  assert.deepEqual(fin(raw, inc), before, 'same input → same output');
});

test('API view exposes the claims; older rows without them show null', () => {
  const r = fin(OUT(), INC({ description: 'Hit by a bike near the signal.' }));
  const v = presentAssessment({ id: 'a', status: 'completed', provider: 'openrouter', model: 'x:free', severity: r.severity, output: r }, INC());
  assert.equal(v.reported_text_claims[0].rule, 'vehicle_strike');
  assert.deepEqual(v.text_follow_ups, []);
  const old = presentAssessment({ id: 'b', status: 'completed', provider: 'openrouter', model: 'x:free', severity: 'medium', requires_human_review: true, output: { severity: 'medium' } }, INC());
  assert.equal(old.reported_text_claims, null);
});

// ---------- AI INSIGHT wording accuracy (requirement 6) ----------
test('AI INSIGHT: answers without a concern are not described as "not answered"', () => {
  const r = fin(OUT({ severity: 'low', urgency_level: 'routine', confidence_score: 0.9 }), INC({ description: 'Dog near the market.', reported_symptoms: { ...HEALTHY } }));
  assert.doesNotMatch(r.ai_insight.text, /has not answered/);
  assert.match(r.ai_insight.text, /The reporter's answers report no definite concern\./);
  const none = fin(OUT(), INC());
  assert.match(none.ai_insight.text, /The reporter has not answered the medical questions yet\./);
});

test('AI INSIGHT: a text claim the photo also shows is "consistent with the photo", never "not confirmed"', () => {
  const r = fin(OUT({ severity: 'medium', urgency_level: 'urgent', visual_red_flags: { ...NO_FLAGS, entrapment: 'present' } }), INC({ description: 'Head stuck in a jar.' }));
  assert.match(r.ai_insight.text, /The report text also describes trapped or entangled, consistent with the photo\./);
  assert.doesNotMatch(r.ai_insight.text, /not confirmed by the photo\): trapped/);
  assert.ok(r.severity_basis.some((b) => b.source === 'reporter_text' && /^reporter text \(also seen in the photo\): trapped/.test(b.reason)));
  assert.equal(r.reported_text_claims.find((c) => c.rule === 'trapped').photo_consistent, true);
  assert.doesNotMatch(r.ai_insight.text, /rests on the reporter's description/);
  assert.match(r.incident_summary, /The report text also mentions trapped or entangled, consistent with the photo\./);
  // Mixed: one claim seen in the photo, one not.
  const m = fin(OUT({ severity: 'medium', urgency_level: 'urgent', visual_red_flags: { ...NO_FLAGS, entrapment: 'present' } }), INC({ description: 'Head stuck in a jar. Hit by a bike earlier today.' }));
  assert.match(m.ai_insight.text, /not confirmed by the photo\): hit or run over by a vehicle\./);
  assert.match(m.ai_insight.text, /also describes trapped or entangled, consistent with the photo/);
});

test('AI INSIGHT: a text-vs-answer contradiction is named as such, not as a photo disagreement', () => {
  const r = fin(OUT(), INC({ description: 'Dog cannot stand.', reported_symptoms: { can_stand_independently: 'yes', walks_normally_once_standing: 'yes' } }));
  assert.match(r.ai_insight.text, /the report text and the reporter's answers disagree \(the answers are used\)/);
  assert.doesNotMatch(r.ai_insight.text, /the photo and the report do not fully agree/);
  const photo = fin(OUT({ visual_red_flags: { ...NO_FLAGS, entrapment: 'present' } }), INC({ reported_symptoms: { trapped: 'no' } }));
  assert.match(photo.ai_insight.text, /the photo and the report do not fully agree/);
});
