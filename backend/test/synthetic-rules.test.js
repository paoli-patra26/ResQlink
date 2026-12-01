// Offline checks of our DETERMINISTIC safety rules against the 200 SYNTHETIC test incidents
// (test/fixtures/synthetic-incidents.json, exported read-only from public.synthetic_test_incidents).
//
// What this tests: finalize.js rules (floors, LOW guard, review policy), NOT the AI model.
// Synthetic labels are unverified and are never treated as ground truth: they are used to build
// realistic inputs and to surface where our rules and the dataset's labels disagree.
// No database, no network, no AI calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { finalizeAssessment } = await import('../src/agent/vision/finalize.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const FIX = JSON.parse(readFileSync(new URL('./fixtures/synthetic-incidents.json', import.meta.url), 'utf8'));
const ROWS = FIX.rows;

// ---- Vocabulary mapping: synthetic dataset → our schema (documented, conservative) ----
// Visual flags with no equivalent in our 9 photo signs are left unmapped (they are not visible-sign rules in our system).
export const FLAG_MAP = {
  heavy_bleeding: 'heavy_bleeding', active_bleeding: 'visible_bleeding', deep_wound: 'open_wound', burn_lesions: 'open_wound',
  limb_deformity: 'abnormal_limb_position', trapped_animal: 'entrapment', unresponsive: 'unresponsive_appearance',
  roadway_hazard: 'immediate_environmental_hazard',
  // unmapped: minor_abrasion, mobility_impairment (limping ≠ unable to stand), lethargy, weak_posture, open_mouth_breathing, shock_risk
};
export const SYMPTOM_MAP = {
  'Deep laceration': ['visible_wounds'], 'Visible bleeding': ['visible_bleeding'], 'Heavy arterial/continuous bleeding': ['visible_bleeding'],
  'Suspected limb fracture': ['possible_fracture'], 'Difficulty walking / limping': ['difficulty_walking'],
  'Entrapment in drain/fencing': ['trapped'], 'Thermal or chemical burns': ['visible_wounds'], 'Severe dehydration': ['drinking_normally=no', 'unusual_weakness'],
  'Generalized weakness': ['unusual_weakness'], 'Laboured breathing / respiratory distress': ['difficulty_breathing'],
  'Collapsed / unresponsive appearance': ['unresponsive'], 'Active traffic / highway danger': ['environmental_danger'],
  'Bleeding + suspected fracture + shock': ['visible_bleeding', 'possible_fracture'], 'Superficial wound': ['visible_wounds'],
};
const QUALITY_MAP = { clear: 'good', partial: 'limited', unknown: 'limited', blurry: 'poor', night_dark: 'poor', poor: 'poor' };
const RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const IMG = [{ media_id: 'm1', mime: 'image/jpeg', bytes: 1, dataUrl: 'data:,' }];

function toInputs(r) {
  const flags = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
  for (const f of r.visual_red_flags) if (FLAG_MAP[f]) flags[FLAG_MAP[f]] = 'present';
  const symptoms = {};
  for (const s of r.reported_symptoms) for (const k of SYMPTOM_MAP[s] ?? []) { const [key, val = 'yes'] = k.split('='); symptoms[key] = val; }
  const inc = {
    id: r.synthetic_incident_id, category: r.incident_category, incident_subtype: r.incident_subtype, species: 'Dog', animal_count: 1,
    description: `SYNTHETIC ${r.synthetic_incident_id}`, medical_attention_required: 'Unsure', reported_symptoms: symptoms,
    area_locality: 'synthetic', latitude: null, longitude: null,
  };
  return { flags, quality: QUALITY_MAP[r.image_quality] ?? 'limited', inc };
}
function run(r, modelSeverity, modelUrgency, confidence = 0.85) {
  const { flags, quality, inc } = toInputs(r);
  const out = {
    animal_type: 'Dog', animal_count: 1, image_observations: [], image_quality: quality, visual_red_flags: flags,
    evidence_comparison: [], evidence_conflicts: [], unknown_information: [], incident_summary: 'synthetic',
    severity: modelSeverity, urgency_level: modelUrgency, urgency_reason: 'synthetic test', medical_attention: 'unsure',
    confidence_score: confidence, recommended_assistance: [], missing_information: [], requires_human_review: false,
  };
  return finalizeAssessment(out, inc, { images: IMG, modelId: 'offline-rule-test' });
}
const atLeast = (sev, min) => sev !== 'unclear' && RANK[sev] >= RANK[min];

test('fixture is the full synthetic set and every row is marked synthetic/unverified', () => {
  assert.equal(ROWS.length, 200);
  assert.ok(ROWS.every((r) => r.source === 'synthetic' && r.verification_status === 'synthetic_unverified'));
  const unknownSymptoms = [...new Set(ROWS.flatMap((r) => r.reported_symptoms))].filter((s) => !SYMPTOM_MAP[s]);
  assert.deepEqual(unknownSymptoms, [], 'every synthetic symptom phrase is mapped');
});

test('SCENARIO 1 — AI agrees with the synthetic label: rules never LOWER it, keep unclear, make critical immediate', () => {
  for (const r of ROWS) {
    const f = run(r, r.provisional_severity, r.provisional_urgency);
    if (r.provisional_severity === 'unclear') {
      assert.ok(f.severity === 'unclear' || RANK[f.severity] >= 2, `${r.synthetic_incident_id}: unclear only kept or raised`);
    } else {
      assert.ok(f.severity !== 'unclear' ? RANK[f.severity] >= RANK[r.provisional_severity] : r.provisional_severity === 'low',
        `${r.synthetic_incident_id}: ${r.provisional_severity} → ${f.severity} must not be lowered`);
    }
    if (f.severity === 'critical') assert.equal(f.urgency_level, 'immediate', r.synthetic_incident_id);
  }
});

test('SCENARIO 1 — pilot review policy: every high / critical / unclear case requires human review (even where the dataset says it does not)', () => {
  let datasetSaidNoReview = 0;
  for (const r of ROWS) {
    const f = run(r, r.provisional_severity, r.provisional_urgency);
    if (['high', 'critical', 'unclear'].includes(f.severity) || f.urgency_level === 'uncertain') {
      assert.equal(f.requires_human_review, true, r.synthetic_incident_id);
      if (!r.requires_human_review) datasetSaidNoReview += 1;
    }
  }
  // 55 synthetic high/critical rows are labelled "no review", plus 13 "severe dehydration" rows that our rules now rate
  // high (reduced drinking + weakness); our pilot policy reviews all of them.
  assert.equal(datasetSaidNoReview, 68, 'known disagreement with the synthetic "no review" labels');
});

test('SCENARIO 1 — poor / limited photos can never end as LOW or ROUTINE', () => {
  for (const r of ROWS.filter((x) => QUALITY_MAP[x.image_quality] !== 'good')) {
    const f = run(r, 'low', 'routine', 0.95);
    assert.notEqual(f.severity, 'low', r.synthetic_incident_id);
    assert.notEqual(f.urgency_level, 'routine', r.synthetic_incident_id);
    assert.equal(f.requires_human_review, true, r.synthetic_incident_id);
  }
});

test('SCENARIO 2 — AI badly UNDER-calls every case as low/routine: what our code rules still catch', (t) => {
  const report = {};
  for (const r of ROWS) {
    const f = run(r, 'low', 'routine', 0.9);
    const key = r.reported_symptoms.join(' + ') || '(no symptom given)';
    const res = (report[key] ??= { synthetic_label: `${r.provisional_severity}/${r.provisional_urgency}`, rules_give: new Set(), n: 0 });
    res.rules_give.add(`${f.severity}/${f.urgency_level}${f.requires_human_review ? '+review' : ''}`);
    res.n += 1;
    // Hard guarantees for synthetic life-threatening presentations:
    if (['heavy_bleeding', 'unresponsive'].some((x) => r.visual_red_flags.includes(x))) {
      assert.deepEqual([f.severity, f.urgency_level], ['critical', 'immediate'], `${r.synthetic_incident_id}: visual critical sign`);
    }
    if (r.reported_symptoms.some((s) => /Laboured breathing|Collapsed/.test(s))) {
      assert.ok(atLeast(f.severity, 'high'), `${r.synthetic_incident_id}: reported breathing/collapse ≥ high`);
    }
    if (r.visual_red_flags.includes('trapped_animal')) assert.ok(atLeast(f.severity, 'high'), `${r.synthetic_incident_id}: entrapment ≥ high`);
    // Anything the dataset rates high/critical must at least leave LOW (or be unclear) and be reviewed when a flag/symptom fired:
    if (['high', 'critical'].includes(r.provisional_severity) && f.safety_adjustments.length) {
      assert.notEqual(f.severity, 'low', r.synthetic_incident_id);
      assert.equal(f.requires_human_review, true, r.synthetic_incident_id);
    }
  }
  t.diagnostic('Synthetic presentation → synthetic label vs. what our rules output when the AI says low/routine (confidence 0.9, good photo where stated):');
  for (const [k, v] of Object.entries(report)) t.diagnostic(`  ${k.padEnd(42)} label ${v.synthetic_label.padEnd(18)} rules → ${[...v.rules_give].join(' | ')}  (${v.n})`);
});

test('KNOWN GAPS (documented, not silently accepted): presentations our code rules do not lift when the AI under-calls', () => {
  // With a good photo, confidence ≥ 0.7, no mapped photo sign, and only symptoms outside our floor lists,
  // the LOW guard allows "low". These are the cases where we rely on the AI + mandatory human review.
  const gaps = new Set();
  for (const r of ROWS.filter((x) => QUALITY_MAP[x.image_quality] === 'good' && x.provisional_severity !== 'low')) {
    const f = run(r, 'low', 'routine', 0.9);
    if (f.severity === 'low') gaps.add(`${r.reported_symptoms.join(' + ')} (synthetic label ${r.provisional_severity})`);
  }
  // Exact list on purpose: if a rule change opens a gap again, this test fails and must be reviewed deliberately.
  // Closed on 2026-12-01: weakness / dehydration (unusual_weakness floor) and no-symptom reports (no-condition-info LOW blocker).
  assert.deepEqual([...gaps].sort(), [], 'gap list changed — review the rules and update this list deliberately');
});

test('WEAKNESS / DEHYDRATION (redesign): weakness alone is not auto-escalated; reduced drinking + weakness → high; no-symptom → unclear', () => {
  for (const r of ROWS.filter((x) => x.reported_symptoms.includes('Generalized weakness'))) {
    const f = run(r, 'low', 'routine', 0.95);
    assert.ok(!['high', 'critical'].includes(f.severity), `${r.synthetic_incident_id}: weakness alone is never auto high/critical`);
    assert.notEqual(f.severity, 'low', `${r.synthetic_incident_id}: but it cannot silently be low`);
    assert.equal(f.requires_human_review, true, r.synthetic_incident_id);
    assert.deepEqual(f.follow_up_questions, ['standing_walking_normally', 'condition_worsening'], r.synthetic_incident_id);
  }
  for (const r of ROWS.filter((x) => x.reported_symptoms.includes('Severe dehydration'))) {
    const f = run(r, 'low', 'routine', 0.95);
    assert.deepEqual([f.severity, f.urgency_level, f.requires_human_review], ['high', 'urgent', true], `${r.synthetic_incident_id}: reduced drinking + weakness`);
  }
  for (const r of ROWS.filter((x) => x.reported_symptoms.length === 0)) {
    const f = run(r, 'low', 'routine', 0.95);
    assert.deepEqual([f.severity, f.urgency_level, f.requires_human_review], ['unclear', 'uncertain', true], r.synthetic_incident_id);
  }
});

test('GAP FIXES do not over-block: a healthy found dog (reporter says no medical help needed, clear photo) can still be LOW', () => {
  const r = { synthetic_incident_id: 'TEST-FOUND', incident_category: 'abandonment_lost_found', incident_subtype: 'found', reported_symptoms: [], image_quality: 'clear', visual_red_flags: [] };
  const { flags, quality, inc } = toInputs(r);
  const base = {
    animal_type: 'Dog', animal_count: 1, image_observations: [], image_quality: quality, visual_red_flags: flags, evidence_comparison: [],
    evidence_conflicts: [], unknown_information: [], incident_summary: 's', severity: 'low', urgency_level: 'routine', urgency_reason: 'r',
    medical_attention: 'no', confidence_score: 0.9, recommended_assistance: [], missing_information: [], requires_human_review: false,
  };
  const ok = finalizeAssessment(base, { ...inc, medical_attention_required: 'No' }, { images: IMG, modelId: 't' });
  assert.deepEqual([ok.severity, ok.urgency_level], ['low', 'routine']);
  const stated = finalizeAssessment(base, { ...inc, injury_or_condition: 'Looks healthy, wagging tail, wearing a collar' }, { images: IMG, modelId: 't' });
  assert.equal(stated.severity, 'low', 'a stated condition also counts as condition information');
  const incomplete = finalizeAssessment(base, { ...inc, medical_attention_required: 'No', completeness_status: 'Insufficient' }, { images: IMG, modelId: 't' });
  assert.deepEqual([incomplete.severity, incomplete.urgency_level], ['unclear', 'uncertain'], 'an incomplete report blocks LOW');
  assert.ok(incomplete.safety_adjustments.some((s) => /report marked incomplete/.test(s)));
});
