import { SYMPTOM_KEYS } from '../../lib/symptoms.js';
import { attemptsForOperators, usageFromAttempts } from './usage.js';

export const ASSESSMENT_COLUMNS = 'id, status, provider, model, severity, urgency, urgency_level, medical_attention, urgency_reason, confidence, requires_human_review, recommended_help_types, missing_information, rescuer_summary, assessment_mode, images_analysed, output, error, coordination_status, coordination_summary, tool_calls, attempts, started_at, completed_at, created_at, updated_at';

const STATUS = { succeeded: 'completed' }; // legacy value

/**
 * API shape of one assessment for the incident detail / admin views.
 * Sections keep provenance visible:
 *   reporter_provided    → what the reporter submitted (original report, unchanged)
 *   ai_image_observations→ what the model says it sees in the photo(s)
 *   ai_conclusions       → AI-generated triage (provisional)
 *   admin_confirmed      → only human decisions (verification / rescue status) — never AI
 * operatorView adds coordination details and attempt diagnostics.
 */
export function presentAssessment(row, inc, { operatorView = false } = {}) {
  if (!row) return null;
  const o = row.output ?? {};
  const status = STATUS[row.status] ?? row.status;
  const out = {
    id: row.id,
    assessment_status: status,
    label: 'AI-generated, provisional — not a veterinary diagnosis and not admin-verified',
    model_used: row.model ?? null,
    provider: row.provider ?? null,
    assessment_mode: row.assessment_mode ?? o.assessment_mode ?? null,
    images_analysed: row.images_analysed ?? o.images_analysed ?? 0,
    assessed_at: row.completed_at ?? row.created_at,
    created_at: row.created_at,
    rescuer_summary: row.rescuer_summary ?? o.incident_summary ?? null,
    severity: row.severity ?? o.severity ?? null,
    severity_category: row.severity ?? o.severity ?? null,
    urgency: row.urgency ?? o.urgency_level ?? null,
    medical_attention: row.medical_attention ?? o.medical_attention ?? null,
    confidence: row.confidence == null ? null : Number(row.confidence),
    requires_human_review: row.requires_human_review ?? true,
    reporter_provided: {
      description: inc.description ?? null,
      animal_type: inc.species ?? inc.animal_type ?? null,
      animal_count: inc.animal_count ?? null,
      approximate_age: inc.age_group ?? inc.approximate_age ?? null,
      reported_condition: inc.injury_or_condition ?? null,
      medical_attention_required: inc.medical_attention_required ?? null,
      reported_symptoms: Object.fromEntries(SYMPTOM_KEYS.map((k) => [k, inc.reported_symptoms?.[k] ?? null])),
      someone_helping: inc.someone_helping ?? null,
      welfare_status: inc.reported_symptoms?.welfare_status ?? null,
      other_symptoms: inc.reported_symptoms?.other_symptoms ?? null,
      poison_substance: inc.reported_symptoms?.poison_substance ?? null,
    },
    ai_image_observations: o.image_observations ?? [],
    // Structured photo signs (AI-observed): present | not_visible | cannot_determine | no_image. Drive code-level floors.
    ai_visual_red_flags: o.visual_red_flags ?? null,
    image_quality: o.image_quality ?? null,
    // Welfare vs medical (independent). medical_severity === severity.
    welfare_status: o.welfare_status ?? null,
    welfare_source: o.welfare_source ?? null,
    rescue_requirement: o.rescue_requirement ?? null,
    medical_severity: o.medical_severity ?? row.severity ?? null,
    // Older rows predate these fields: derive them from the stored severity / review flag so the four fields never contradict.
    medical_emergency: o.medical_emergency ?? ((row.severity ?? o.severity) ? ['high', 'critical'].includes(row.severity ?? o.severity) : null),
    environmental_danger: o.environmental_danger ?? null,
    assessment_metrics: o.assessment_metrics ?? null,
    follow_up_questions: o.follow_up_questions ?? [],
    derived_from_assessment_id: o.derived_from_assessment_id ?? null,
    // 'ai' = an AI model call; 'rules_reevaluation' = the same AI output re-checked after new reporter answers (no AI call).
    assessment_kind: o.derived_from_assessment_id || row.provider === 'rules' && row.status === 'completed' ? 'rules_reevaluation' : 'ai',
    review_queue: o.review_queue ?? (row.requires_human_review === false ? 'none' : 'urgent'),
    review_reasons: o.review_reasons ?? [],
    poisoning_suspected: o.poisoning_suspected ?? null,
    // Reporter evidence with provenance; never visually detected.
    poisoning_evidence: o.poisoning_evidence ?? null,
    seizure_evidence: o.seizure_evidence ?? null,
    // AI INSIGHT (composed from validated evidence + the final rule-checked result; no extra model call) and the
    // 12 evidence parameters. Null when the assessment did not complete.
    ai_insight: status === 'completed' ? (o.ai_insight ?? null) : null,
    observed_conditions: status === 'completed' ? (o.image_observations ?? []) : [],
    description_evidence: {
      description: inc.description ?? null,
      reported_text_claims: status === 'completed' ? (o.reported_text_claims ?? []) : [],
      reporter_information: status === 'completed' ? (o.ai_insight?.reporter_information ?? []) : [],
    },
    missing_information: row.missing_information ?? o.missing_information ?? [],
    recommended_attention: {
      urgency: row.urgency ?? o.urgency_level ?? null,
      medical_attention: row.medical_attention ?? o.medical_attention ?? null,
      recommended_assistance: row.recommended_help_types ?? o.recommended_assistance ?? [],
      urgency_reason: row.urgency_reason ?? o.urgency_reason ?? null,
    },
    evidence_provenance: {
      assessment_mode: row.assessment_mode ?? o.assessment_mode ?? null,
      assessment_kind: o.derived_from_assessment_id || (row.provider === 'rules' && status === 'completed') ? 'rules_reevaluation' : 'ai',
      provider: row.provider ?? null,
      model_used: row.model ?? null,
      images_analysed: row.images_analysed ?? o.images_analysed ?? 0,
      sources: {
        visual: status === 'completed' && (o.image_observations ?? []).length > 0,
        reporter_description: Boolean(inc.description),
        reporter_answers: Object.keys(inc.reported_symptoms ?? {}).length > 0,
      },
    },
    evidence_parameters: o.evidence_parameters ?? null,
    severity_basis: o.severity_basis ?? null,
    // Reporter free-text claims (field, exact words, offsets, status). Reported, never visual. Null for older rows.
    reported_text_claims: o.reported_text_claims ?? null,
    text_follow_ups: o.text_follow_ups ?? null,
    ai_conclusions: {
      animal_type: o.animal_type ?? null,
      animal_count: o.animal_count ?? null,
      evidence_comparison: o.evidence_comparison ?? [],
      evidence_conflicts: o.evidence_conflicts ?? [],
      unknown_information: o.unknown_information ?? [],
      urgency_reason: row.urgency_reason ?? o.urgency_reason ?? null,
      recommended_assistance: row.recommended_help_types ?? o.recommended_assistance ?? [],
      missing_information: row.missing_information ?? o.missing_information ?? [],
      safety_adjustments: o.safety_adjustments ?? [],
    },
    admin_confirmed: {
      verification_status: inc.verification_status ?? null,
      verified_at: inc.verified_at ?? null,
      rescue_status: inc.rescue_status ?? null,
    },
    can_retry: ['failed', 'skipped'].includes(status),
  };
  if (status === 'failed' || status === 'skipped') out.failure_reason = row.error ?? null;
  if (operatorView) {
    out.coordination = { status: row.coordination_status ?? null, summary: row.coordination_summary ?? null, tool_calls: row.tool_calls ?? [] };
    out.attempts = attemptsForOperators(row.attempts ?? []);
    out.usage = usageFromAttempts(row.attempts ?? [], { startedAt: row.started_at, completedAt: row.completed_at });
    out.skipped_media = o.skipped_media ?? [];
  }
  return out;
}
