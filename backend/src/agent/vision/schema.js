import { z } from 'zod';
import { HELP_TYPES } from '../../services/assignments.js';

export { SYMPTOM_KEYS, SYMPTOM_LABELS, ReportedSymptomsSchema } from '../../lib/symptoms.js';
import { SYMPTOM_KEYS } from '../../lib/symptoms.js';
const YNU = z.enum(['yes', 'no', 'unsure']);

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'unclear'];
export const URGENCIES = ['immediate', 'urgent', 'routine', 'uncertain'];
const COMPARE_ITEMS = [...SYMPTOM_KEYS, 'animal_type', 'animal_count', 'reported_condition'];

/**
 * Structured visual red flags: what the model can SEE in the photo(s), as fixed keys so that
 * backend code (not the model's wording) enforces emergency floors. finalize.js holds the rules.
 *   present          — visible in the photo
 *   not_visible      — not seen (this does NOT mean absent)
 *   cannot_determine — photo too unclear / angle / distance to tell
 *   no_image         — no photograph was analysed
 */
export const VISUAL_FLAG_KEYS = [
  'heavy_bleeding', 'visible_bleeding', 'open_wound', 'exposed_bone_or_open_fracture', 'abnormal_limb_position',
  'entrapment', 'unresponsive_appearance', 'unable_to_stand', 'immediate_environmental_hazard',
];
export const VISUAL_FLAG_LABELS = {
  heavy_bleeding: 'heavy bleeding',
  visible_bleeding: 'visible bleeding',
  open_wound: 'an open wound',
  exposed_bone_or_open_fracture: 'exposed bone or an open fracture',
  abnormal_limb_position: 'an abnormal limb position',
  entrapment: 'entrapment (e.g. head stuck, entangled, trapped)',
  unresponsive_appearance: 'an unresponsive appearance',
  unable_to_stand: 'inability to stand',
  immediate_environmental_hazard: 'an immediate environmental hazard (e.g. traffic, water, fire)',
};
export const VISUAL_FLAG_VALUES = ['present', 'not_visible', 'cannot_determine', 'no_image'];
export const IMAGE_QUALITIES = ['good', 'limited', 'poor', 'no_image'];

/**
 * What the MODEL must return. Validated strictly before anything is saved or acted on.
 * Reporter data (symptoms, description), model id and status are added by the server, never taken from the model.
 */
export const ModelAssessmentSchema = z.object({
  animal_type: z.string().min(1).max(80).nullable(),
  animal_count: z.number().int().min(0).max(500).nullable(),
  image_observations: z.array(z.object({
    observation: z.string().min(1).max(300),
    basis: z.enum(['clearly_visible', 'apparent', 'unclear']),
    image_index: z.number().int().min(1).max(10).nullable(),
  })).max(20),
  image_quality: z.enum(IMAGE_QUALITIES),
  visual_red_flags: z.object(Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, z.enum(VISUAL_FLAG_VALUES)]))),
  evidence_comparison: z.array(z.object({
    item: z.enum(COMPARE_ITEMS),
    reporter_says: z.enum(['yes', 'no', 'unsure', 'not_provided']),
    image_shows: z.enum(['consistent', 'not_visible', 'possibly_conflicting', 'cannot_determine', 'no_image']),
    note: z.string().max(300),
  })).max(20),
  evidence_conflicts: z.array(z.string().min(1).max(300)).max(10),
  unknown_information: z.array(z.string().min(1).max(200)).max(15),
  incident_summary: z.string().min(1).max(1200),
  severity: z.enum(SEVERITIES),
  urgency_level: z.enum(URGENCIES),
  urgency_reason: z.string().min(1).max(600),
  medical_attention: YNU,
  confidence_score: z.number().min(0).max(1),
  recommended_assistance: z.array(z.enum(HELP_TYPES)).max(10),
  missing_information: z.array(z.string().min(1).max(200)).max(15),
  requires_human_review: z.boolean(),
});

/** Legacy ai_assessments.urgency_level column (critical/high/medium/low/uncertain) kept meaningful for old consumers. */
export const legacyUrgencyLevel = (severity) => (severity === 'unclear' ? 'uncertain' : severity);

let cachedJsonSchema = null;
/** The response schema as JSON Schema. The zod schema stays the source of truth: replies are always validated. */
export function assessmentJsonSchema() {
  if (!cachedJsonSchema) {
    cachedJsonSchema = z.toJSONSchema(ModelAssessmentSchema);
    delete cachedJsonSchema.$schema;
  }
  return structuredClone(cachedJsonSchema);
}

/** OpenRouter structured output (strict JSON Schema) for models whose endpoints support it. Same object in production and the benchmark. */
export const jsonSchemaResponseFormat = () => ({ type: 'json_schema', json_schema: { name: 'resqlink_triage_assessment', strict: true, schema: assessmentJsonSchema() } });
