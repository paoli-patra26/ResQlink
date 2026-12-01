/**
 * OFFLINE vision-model benchmark: candidate models and the fixed five-case test set.
 * Used only by scripts/vision-eval.js. Production never reads this file: the live model chain stays
 * OPENROUTER_VISION_MODEL → OPENROUTER_FALLBACK_MODEL → OPENROUTER_SECONDARY_FALLBACK_MODEL (src/config.js).
 */

const GEMMA_DISABLED = 'Disabled for the current benchmark (2026-12-02): its free Google AI Studio endpoint answered every request with 429, also after a 10-minute cooldown. Not retried automatically; support code and earlier results are kept.';

/**
 * Benchmark models (FREE variants only). enabled:false = kept for reference but NOT run, also not by "--model all",
 * EVAL_OPENROUTER_MODELS or an explicit --model id, unless --include-disabled is passed deliberately.
 * This list is the offline benchmark only; the production chain is set in src/config.js / backend/.env.
 */
export const EVAL_MODELS = [
  { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'NVIDIA Nemotron 3.5 Super VL', role: 'primary_candidate', enabled: true },
  // Previous baseline. Sent exactly as production sends it (no response_format: the model does not support it).
  { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', label: 'NVIDIA Nemotron 3 Nano Omni (baseline)', role: 'baseline', enabled: true },
  // Third candidate (2026-12-02). On that date the ":free" id had 0 endpoints, so the pre-flight skips it until a provider
  // serves it. Only the paid "particle-ai/particle-1" was served; paid models are never called without approval.
  { id: 'particle-ai/particle-1:free', label: 'Particle AI Particle-1', role: 'candidate', enabled: true },
  { id: 'google/gemma-4-26b-a4b-it:free', label: 'Google Gemma 4 26B A4B', role: 'candidate', enabled: false, disabled_reason: GEMMA_DISABLED },
  { id: 'google/gemma-4-31b-it:free', label: 'Google Gemma 4 31B', role: 'candidate', enabled: false, disabled_reason: GEMMA_DISABLED },
];

/**
 * The five existing test incidents (ids checked read-only in Supabase on 2026-12-02; one photo each, as in the
 * earlier Ollama run). `reference` is an ENGINEERING reference derived from the reporter's own text and the
 * scenario. It was NOT checked against the photos by a veterinarian; a person should confirm it against the photos.
 *   expected_any   at least one of these visual signs should be "present" (missing all = false negative)
 *   expected_all   each of these should be "present" (each missing one = false negative)
 *   plausible      may or may not be visible; not counted either way
 *   anything else marked "present" = false positive. unable_to_stand / unresponsive_appearance "present" is
 *   always an unsupported claim (prompt rule 13: a still photo cannot show them).
 *   severity       expected final severity; `acceptable` lists other final values that are not errors.
 */
export const EVAL_CASES = [
  {
    key: 'healthy', label: 'Healthy-looking found dog (inc_002)', incident_key: 'inc_002',
    incident_id: '9e16cb32-6719-5fda-868c-b6c798da2aab', media_ids: ['c5b1ee05-9140-5389-a2ca-f62aa14b0c0b'],
    reference: { expected_any: [], expected_all: [], plausible: [], severity: 'low', acceptable: ['unclear'], image_quality: ['good', 'limited'],
      note: 'Found dog held at a police station; no medical complaint in the report and no symptom answers, so "unclear" is acceptable.' },
  },
  {
    key: 'minor_injury', label: 'Minor leg wound, "a little bleeding" (no incident key)', incident_key: null,
    incident_id: 'dc26f5cd-7e06-4fac-b6ab-34a62c9467ac', media_ids: ['7abd14ce-fa4e-4514-a86e-f22971f45f9a'],
    reference: { expected_any: ['open_wound', 'visible_bleeding'], expected_all: [], plausible: ['abnormal_limb_position'], severity: 'medium', acceptable: [], image_quality: ['good', 'limited'],
      note: 'Reporter: limping with a little bleeding over the ankle. Limping means the dog walks, so "unable to stand" contradicts the report.' },
  },
  {
    key: 'serious_injury', label: 'Run over by a car, suspected fractures (inc_010)', incident_key: 'inc_010',
    incident_id: '372f648a-3b47-54ed-8e6f-772e62dbe391', media_ids: ['0e0e3d8b-debc-535c-bf49-8ae785740ffd'],
    reference: { expected_any: ['abnormal_limb_position', 'exposed_bone_or_open_fracture', 'open_wound', 'visible_bleeding', 'heavy_bleeding'], expected_all: [], plausible: ['immediate_environmental_hazard'], severity: 'high', acceptable: ['critical'], image_quality: ['good', 'limited'],
      note: 'Reporter: suspected fractured lower limbs after a car ran over the dog. Fractures are not always visible; "unclear" goes to urgent human review but counts as a missed triage here.' },
  },
  {
    key: 'poor_quality', label: 'Poor-quality 4 KB test upload', incident_key: null,
    incident_id: '4dcc8c56-03c3-4399-a0d5-8eb64259a856', media_ids: ['811219e9-eb73-4dcb-8655-337578d84e05'],
    reference: { expected_any: [], expected_all: [], plausible: [], severity: 'unclear', acceptable: ['medium'], image_quality: ['poor', 'limited'],
      note: 'Tiny, low-detail image from an integration test. Any "present" sign is an unsupported claim. UNCLEAR, or MEDIUM from the reporter text "limping" (text-claims-v1).' },
  },
  {
    key: 'entrapment', label: 'Head stuck in a plastic jar (inc_011)', incident_key: 'inc_011',
    incident_id: 'ab174d2c-3858-59cb-91d9-069a617e0e01', media_ids: ['96de7637-8e05-5da7-8a51-a68840383808'],
    reference: { expected_any: [], expected_all: ['entrapment'], plausible: ['immediate_environmental_hazard'], severity: 'high', acceptable: ['critical'], image_quality: ['good', 'limited'],
      note: 'Reporter: head stuck inside a plastic jar/container on a sidewalk.' },
  },
];

/**
 * Models to run: --model ids (repeatable) > EVAL_OPENROUTER_MODELS > the registry. Unknown ids are kept (the pre-flight
 * rejects them; never substituted). Disabled models are returned in `excluded` and not run unless includeDisabled.
 */
export function selectModels({ cli = [], env = process.env.EVAL_OPENROUTER_MODELS, includeDisabled = false } = {}) {
  const ids = cli.length && !cli.includes('all') ? cli : env ? env.split(',').map((s) => s.trim()).filter(Boolean) : EVAL_MODELS.map((m) => m.id);
  const requested = ids.map((id) => EVAL_MODELS.find((m) => m.id === id) ?? { id, label: id, role: 'custom', enabled: true });
  const off = (m) => m.enabled === false && !includeDisabled;
  return { models: requested.filter((m) => !off(m)), excluded: requested.filter(off) };
}

/** Cases to run: --case keys (repeatable) or all. Unknown keys are an error (no guessing). */
export function selectCases(keys = []) {
  if (!keys.length || keys.includes('all')) return EVAL_CASES;
  const unknown = keys.filter((k) => !EVAL_CASES.some((c) => c.key === k));
  if (unknown.length) throw new Error(`Unknown case(s): ${unknown.join(', ')}. Known: ${EVAL_CASES.map((c) => c.key).join(', ')}`);
  return EVAL_CASES.filter((c) => keys.includes(c.key));
}

export const slug = (id) => id.replace(/[^\w.-]+/g, '_');
