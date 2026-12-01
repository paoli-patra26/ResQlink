#!/usr/bin/env node
/**
 * Read-only export of public.synthetic_test_incidents → test/fixtures/synthetic-incidents.json
 * so the offline rule tests (test/synthetic-rules.test.js) run without a database or any AI call.
 * Only label/structure fields are exported (no free text). The source table is never modified.
 *
 *   node scripts/export-synthetic-fixtures.js
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { db } from '../src/supabase.js';

const FIELDS = 'synthetic_incident_id, incident_category, incident_subtype, reported_symptoms, image_quality, visual_red_flags, provisional_severity, provisional_urgency, medical_attention_recommendation, requires_human_review, difficult_case_type, source, verification_status';
const { data, error } = await db().from('synthetic_test_incidents').select(FIELDS).order('synthetic_incident_id');
if (error) { console.error('read failed:', error.code); process.exit(1); }
if (data.some((r) => r.source !== 'synthetic' || r.verification_status !== 'synthetic_unverified')) {
  console.error('Refusing: found a row not marked synthetic/synthetic_unverified'); process.exit(1);
}
mkdirSync(new URL('../test/fixtures/', import.meta.url), { recursive: true });
const out = {
  note: 'SYNTHETIC, UNVERIFIED test labels exported from public.synthetic_test_incidents. Not real incidents, not veterinarian-confirmed. Used only to test deterministic rules offline.',
  exported_rows: data.length,
  rows: data,
};
writeFileSync(new URL('../test/fixtures/synthetic-incidents.json', import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`exported ${data.length} synthetic rows`);
process.exit(0);
