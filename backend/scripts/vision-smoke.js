#!/usr/bin/env node
/**
 * REAL OpenRouter vision test against a real incident photo. Read-only: writes nothing to the database.
 *
 *   npm run vision:smoke -- --incident inc_011                 # full free-model chain (primary first)
 *   npm run vision:smoke -- --incident inc_011 --each-model    # each free model separately (image input check)
 *   npm run vision:smoke -- --incident inc_011 --no-image      # text-only comparison
 *
 * Prints the request shape (number of image parts and their byte sizes, never the base64 or the key),
 * the model actually used, attempts, and the validated assessment + rescuer summary.
 */
import 'dotenv/config';
import { config, isFreeModel } from '../src/config.js';
import { db } from '../src/supabase.js';
import { loadIncidentImages } from '../src/agent/vision/images.js';
import { assessWithFreeVisionModels } from '../src/agent/vision/assess.js';
import { finalizeAssessment } from '../src/agent/vision/finalize.js';

const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const key = arg('--incident') ?? 'inc_011';
if (!config.openrouterApiKey) { console.error('OPENROUTER_API_KEY is not set in backend/.env'); process.exit(1); }

// Explicit columns that exist with or without migration 0009.
const { data: inc, error } = await db().from('incidents')
  .select('id, external_key, category, incident_subtype, description, species, animal_count, age_group, injury_or_condition, medical_attention_required, area_locality, latitude, longitude, incident_date, incident_time, additional_information, missing_information')
  .eq('external_key', key).maybeSingle();
if (error || !inc) { console.error(`Incident ${key} not found`); process.exit(1); }
inc.reported_symptoms ??= {};

const { images, skipped } = args.includes('--no-image') ? { images: [], skipped: [] } : await loadIncidentImages(inc);
console.log(`Incident ${key}: ${images.length} image(s) loaded server-side from the private bucket ${images.map((i) => `[${i.mime}, ${i.bytes} bytes]`).join(' ')}`);
if (skipped.length) console.log('Skipped media:', skipped.map((s) => s.reason).join(', '));

const chains = args.includes('--each-model') ? config.visionModels.map((m) => [m]) : [config.visionModels];
for (const models of chains) {
  if (!models.every(isFreeModel)) { console.error('Refusing non-free model'); process.exit(1); }
  console.log(`\n=== ${models.length === 1 ? `model ${models[0]}` : `chain ${models.join(' → ')}`} ===`);
  const t = Date.now();
  const r = await assessWithFreeVisionModels(inc, images, { models });
  console.log(`took ${((Date.now() - t) / 1000).toFixed(1)}s · attempts:`, JSON.stringify(r.attempts));
  if (!r.ok) { console.log(`FAILED: ${r.code} — ${r.reason}`); continue; }
  const final = finalizeAssessment(r.output, inc, { images, modelId: r.model, responseModel: r.responseModel });
  console.log(`model requested: ${r.model} · model in response: ${r.responseModel}`);
  console.log('severity/urgency/medical/confidence:', final.severity, final.urgency_level, final.medical_attention, final.confidence_score, '· review:', final.requires_human_review);
  console.log('image observations:', JSON.stringify(final.image_observations, null, 1));
  console.log('evidence comparison:', JSON.stringify(final.evidence_comparison));
  console.log('conflicts:', JSON.stringify(final.evidence_conflicts), '· safety adjustments:', JSON.stringify(final.safety_adjustments));
  console.log('RESCUER SUMMARY:\n' + final.incident_summary);
  if (chains.length > 1) await new Promise((res) => setTimeout(res, 5000)); // stay under free-model rate limits
}
