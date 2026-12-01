// Unit tests that need no database or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
process.env.ADOPTION_FORM_URL = 'https://forms.gle/7ccnLe7uiRXcmzhTA';

const { validateImportRow } = await import('../src/services/importer.js');
const { assessCompleteness, toPublicIncident, createIncidentSchema } = await import('../src/services/incidents.js');
const { skillsForHelpTypes } = await import('../src/services/assignments.js');
const { applicationUrl } = await import('../src/services/adoptions.js');
const { ruleBasedHelpTypes, AssessmentSchema } = await import('../src/agent/assessment.js');
const { cleanText } = await import('../src/lib/validate.js');

test('importer: valid row, nothing invented', () => {
  const { row, errors } = validateImportRow({ external_key: 'inc_100', category: 'abandonment', description: 'Puppy left near gate', area_locality: 'Begur' });
  assert.deepEqual(errors, []);
  assert.equal(row.category, 'Abandonment');
  assert.equal(row.latitude, null);
  assert.equal(row.location_precision, 'Approximate');
  assert.equal(row.medical_attention_required, 'Unsure');
  assert.ok(row.missing_information.includes('exact_coordinates'));
});

test('importer: rejects bad coords, half pairs and unknown category', () => {
  assert.ok(validateImportRow({ external_key: 'a', category: 'x', description: 'd' }).errors.some((e) => e.includes('category')));
  assert.ok(validateImportRow({ external_key: 'a', category: 'cruelty', description: 'd', latitude: '12.9' }).errors.some((e) => e.includes('both')));
  assert.ok(validateImportRow({ external_key: 'a', category: 'cruelty', description: 'd', latitude: '120', longitude: '77' }).errors.length);
  assert.ok(validateImportRow({ category: 'cruelty', description: 'd' }).errors.some((e) => e.includes('external_key')));
});

test('importer: Exact precision without coordinates is downgraded', () => {
  const { row, warnings } = validateImportRow({ external_key: 'b', category: 'lost', description: 'Lost beagle', location_text: 'HSR', location_precision: 'Exact' });
  assert.equal(row.location_precision, 'Approximate');
  assert.equal(warnings.length, 1);
});

test('completeness flags missing location', () => {
  const c = assessCompleteness({ description: 'short', medical_attention_required: 'Unsure' });
  assert.equal(c.completeness_status, 'Insufficient');
  assert.ok(c.missing_information.includes('location'));
});

test('public incident hides reporter and coarsens sensitive location', () => {
  const inc = { id: '1', reporter_id: 'u1', latitude: 12.971234, longitude: 77.594567, location_is_sensitive: true, location_precision: 'Exact', rescue_status: 'Reported', review_notes: 'x', location_text: '12 Home St', area_locality: 'Indiranagar' };
  const pub = toPublicIncident(inc, null);
  assert.equal(pub.reporter_id, undefined);
  assert.equal(pub.review_notes, undefined);
  assert.equal(pub.latitude, 12.97);
  assert.equal(pub.location_precision, 'Approximate');
  assert.equal(pub.location_text, 'Indiranagar');
  const own = toPublicIncident(inc, { userId: 'u1', role: 'user' });
  assert.equal(own.latitude, 12.971234);
});

test('incident schema requires lat+lng together and strips markup', () => {
  assert.equal(createIncidentSchema.safeParse({ category: 'Abandonment', description: 'hello there', latitude: 12 }).success, false);
  const ok = createIncidentSchema.parse({ category: 'Abandonment', description: '<script>alert(1)</script> dog' });
  assert.ok(!ok.description.includes('<'));
  assert.equal(cleanText('a\u0000b<i>'), 'abi');
});

test('help types map to skills; rule fallback keeps category and medical separate', () => {
  assert.deepEqual(skillsForHelpTypes(['medical_rescuer', 'transport']).sort(), ['first_aid', 'medical_rescue', 'transport']);
  const h = ruleBasedHelpTypes({ category: 'Abandonment', medical_attention_required: 'Yes' });
  assert.ok(h.includes('medical_rescuer') && h.includes('shelter'));
});

test('adoption link uses the configured form and never invents prefill fields', () => {
  assert.equal(applicationUrl({ id: 'x', listing_type: 'Adoption' }), 'https://forms.gle/7ccnLe7uiRXcmzhTA');
});

test('assessment schema rejects invalid urgency', () => {
  assert.equal(AssessmentSchema.safeParse({ urgency_level: 'extreme' }).success, false);
});
