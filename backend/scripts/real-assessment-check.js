#!/usr/bin/env node
/**
 * Controlled REAL assessment of one incident through the actual workflow (OpenRouter, free models only).
 * Writes ONE new ai_assessments row (history); never changes the incident. Coordination runs as usual
 * (an incident without coordinates triggers no searches and no notifications).
 *
 *   node scripts/real-assessment-check.js --incident inc_011 --only-model nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free
 *   node scripts/real-assessment-check.js --incident inc_011            # normal chain, as production runs it
 *
 * Prints the request budget first, then PASS/FAIL checks. Never prints the key or image data.
 */
import 'dotenv/config';
import { config, isFreeModel } from '../src/config.js';
import { db } from '../src/supabase.js';
import { drainAgentQueue, queueAssessment } from '../src/agent/workflow.js';
import { ASSESSMENT_COLUMNS, presentAssessment } from '../src/agent/vision/view.js';
import { cooldownSnapshot } from '../src/agent/vision/cooldown.js';
import { VISUAL_FLAG_KEYS } from '../src/agent/vision/schema.js';

const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const key = arg('--incident') ?? 'inc_011';
const only = arg('--only-model');
if (!config.openrouterApiKey) { console.error('OPENROUTER_API_KEY missing'); process.exit(1); }
if (only) {
  if (!isFreeModel(only) || !config.visionModels.includes(only)) { console.error(`--only-model must be one of the configured :free models`); process.exit(1); }
  config.visionModels = [only]; // this process only
}
if (!config.visionModels.every(isFreeModel)) { console.error('Refusing: a non-free model is configured'); process.exit(1); }
config.visionMinIntervalMs = 0;

const INC_FIELDS = 'id, external_key, category, incident_subtype, description, rescue_status, verification_status, reported_symptoms, latitude, longitude, updated_at';
const { data: before, error } = await db().from('incidents').select(INC_FIELDS).eq('external_key', key).maybeSingle();
if (error || !before) { console.error(`Incident ${key} not found`); process.exit(1); }

console.log(`Incident ${key} (${before.id})`);
console.log(`Models, in order: ${config.visionModels.join(' → ')}`);
console.log(`Active cooldowns in this process: ${JSON.stringify(cooldownSnapshot())}`);
console.log(`Request cap: ${config.visionMaxHttpCalls}\n`);

const q = await queueAssessment(before.id, null);
if (q.status !== 'pending') { console.error(`Not queued: ${q.status} (another assessment is active)`); process.exit(1); }
await drainAgentQueue();

const { data: row } = await db().from('ai_assessments').select(`${ASSESSMENT_COLUMNS}, incident_id`).eq('id', q.assessment_id).single();
const { data: after } = await db().from('incidents').select(`${INC_FIELDS}, species, animal_count, age_group, injury_or_condition, medical_attention_required, someone_helping`).eq('id', before.id).single();
const view = presentAssessment(row, after, { operatorView: true });

console.log('assessment status:', view.assessment_status, view.failure_reason ? `(${view.failure_reason})` : '');
console.log('model used:', view.model_used, '| images analysed:', view.images_analysed, '| image quality:', view.image_quality);
console.log('visual red flags:', JSON.stringify(view.ai_visual_red_flags));
console.log('severity/urgency/medical:', view.severity, view.urgency, view.medical_attention, '| confidence (model self-report):', view.confidence, '| review:', view.requires_human_review);
console.log('photo observations:', JSON.stringify(view.ai_image_observations.map((o) => o.observation)));
console.log('safety adjustments:', JSON.stringify(view.ai_conclusions.safety_adjustments));
console.log('usage:', JSON.stringify({ total_calls: view.usage.total_calls, per_model: Object.fromEntries(Object.entries(view.usage.calls_per_model).map(([m, v]) => [m, v.calls])), rate_limited_429: view.usage.rate_limited_429, repairs: view.usage.repair_requests, skipped_cooldown: view.usage.skipped_for_cooldown, duration_ms: view.usage.duration_ms }));
console.log('coordination:', view.coordination.status, '-', view.coordination.summary);
console.log('\nRESCUER SUMMARY:\n' + view.rescuer_summary + '\n');

let publicHidden = 'not checked (backend not running on :4000)';
try {
  const pub = await (await fetch(`http://localhost:${config.port}/api/incidents/${before.id}`)).json();
  publicHidden = !('ai_assessment' in pub);
} catch { /* server not running */ }

const sameIncident = ['category', 'incident_subtype', 'description', 'rescue_status', 'verification_status', 'updated_at']
  .every((k) => JSON.stringify(before[k]) === JSON.stringify(after[k])) && JSON.stringify(before.reported_symptoms) === JSON.stringify(after.reported_symptoms);
const checks = [
  ['assessment completed and linked to the incident', view.assessment_status === 'completed' && row.incident_id === before.id],
  ['image sent and analysed (image_and_text, ≥1 image)', view.assessment_mode === 'image_and_text' && view.images_analysed >= 1],
  ['model returned image_quality + all 9 visual_red_flags', !!view.image_quality && VISUAL_FLAG_KEYS.every((k) => view.ai_visual_red_flags?.[k])],
  ['entrapment identified (present)', view.ai_visual_red_flags?.entrapment === 'present'],
  ['backend enforces ≥ high / ≥ urgent', ['high', 'critical'].includes(view.severity) && ['urgent', 'immediate'].includes(view.urgency)],
  ['human review required', view.requires_human_review === true],
  ['incident record unchanged', sameIncident],
  ['only free models called', Object.keys(view.usage.calls_per_model).every(isFreeModel)],
  ['public API hides the assessment', publicHidden],
];
for (const [name, okv] of checks) console.log(`${okv === true ? 'PASS' : okv === false ? 'FAIL' : 'INFO'}  ${name}${typeof okv === 'string' ? `: ${okv}` : ''}`);
process.exit(0);
