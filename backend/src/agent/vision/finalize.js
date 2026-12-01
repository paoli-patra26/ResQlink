import { SYMPTOM_KEYS, SYMPTOM_LABELS } from './schema.js';

export const AI_DISCLAIMER = 'AI-generated triage summary, not a veterinary diagnosis. Requires confirmation by a rescuer or veterinarian.';

const SEV_RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const URG_RANK = { routine: 1, urgent: 2, immediate: 3 };
// Reporter red flags set a severity/urgency FLOOR. The AI may raise but never lower below it.
const CRITICAL_FLAGS = ['unresponsive', 'difficulty_breathing'];
const SERIOUS_FLAGS = ['visible_bleeding', 'possible_fracture', 'trapped', 'environmental_danger', 'difficulty_walking'];

const floorSeverity = (sev, min) => (sev === 'unclear' ? min : SEV_RANK[sev] < SEV_RANK[min] ? min : sev);
const floorUrgency = (urg, min) => (urg === 'uncertain' ? min : URG_RANK[urg] < URG_RANK[min] ? min : urg);

/**
 * Apply deterministic safety rules to VALIDATED model output and build the stored assessment.
 * Reporter data (symptoms, description) comes from the incident row, never from the model.
 */
export function finalizeAssessment(model, inc, { images = [], modelId, responseModel }) {
  const a = structuredClone(model);
  const adjustments = [];
  const symptoms = inc.reported_symptoms ?? {};
  const said = (k) => symptoms[k] ?? 'not_provided';
  const textOnly = images.length === 0;

  // The report's own answers override whatever the model claimed the reporter said.
  for (const c of a.evidence_comparison) {
    if (SYMPTOM_KEYS.includes(c.item)) c.reporter_says = said(c.item);
    if (textOnly) c.image_shows = 'no_image';
  }
  if (textOnly && a.image_observations.length) {
    a.image_observations = [];
    adjustments.push('Removed image observations: no photograph was analysed.');
  }
  if (!textOnly) a.image_observations = a.image_observations.map((o) => ({ ...o, image_index: o.image_index && o.image_index <= images.length ? o.image_index : null }));

  // Severity/urgency floors from reporter red flags (the photo failing to confirm them never lowers urgency).
  const yes = SYMPTOM_KEYS.filter((k) => said(k) === 'yes');
  const crit = yes.filter((k) => CRITICAL_FLAGS.includes(k));
  const serious = yes.filter((k) => SERIOUS_FLAGS.includes(k));
  if (crit.length) {
    const s = floorSeverity(a.severity, 'high'); const u = floorUrgency(a.urgency_level, 'urgent');
    if (s !== a.severity || u !== a.urgency_level) adjustments.push(`Raised to at least high/urgent: reporter indicated ${crit.map((k) => SYMPTOM_LABELS[k]).join(', ')}.`);
    a.severity = s; a.urgency_level = u;
  } else if (serious.length) {
    const s = floorSeverity(a.severity, 'medium'); const u = floorUrgency(a.urgency_level, 'urgent');
    if (s !== a.severity || u !== a.urgency_level) adjustments.push(`Raised to at least medium/urgent: reporter indicated ${serious.map((k) => SYMPTOM_LABELS[k]).join(', ')}.`);
    a.severity = s; a.urgency_level = u;
  }
  if (a.severity === 'critical' && a.urgency_level !== 'immediate') { a.urgency_level = 'immediate'; adjustments.push('Critical severity: urgency set to immediate.'); }

  // Low confidence is never treated as low urgency.
  if (a.confidence_score < 0.5) {
    if (a.severity === 'low') { a.severity = 'unclear'; adjustments.push('Low confidence: severity "low" changed to "unclear".'); }
    if (a.urgency_level === 'routine') { a.urgency_level = 'uncertain'; adjustments.push('Low confidence: urgency "routine" changed to "uncertain".'); }
  }
  // Reporter says medical help is needed: the AI cannot rule it out.
  if (inc.medical_attention_required === 'Yes' && a.medical_attention === 'no') {
    a.medical_attention = 'unsure';
    a.evidence_conflicts.push('Reporter says medical attention is required; the AI assessment did not indicate it.');
    adjustments.push('Medical attention "no" changed to "unsure" because the reporter indicated it is required.');
  }
  // Human review triggers.
  const conflicts = a.evidence_conflicts.length > 0 || a.evidence_comparison.some((c) => c.image_shows === 'possibly_conflicting');
  const review = a.requires_human_review || textOnly || conflicts || adjustments.length > 0 || a.confidence_score < 0.6
    || ['unclear', 'critical'].includes(a.severity) || a.urgency_level === 'uncertain';
  if (review && !a.requires_human_review) adjustments.push('Human review required by policy (text-only, conflict, safety adjustment, low confidence, unclear or critical).');
  a.requires_human_review = review;

  const result = {
    animal_type: a.animal_type,
    animal_count: a.animal_count,
    image_observations: a.image_observations,
    reporter_reported_symptoms: Object.fromEntries(SYMPTOM_KEYS.filter((k) => symptoms[k]).map((k) => [k, symptoms[k]])),
    reported_description: inc.description ?? '',
    evidence_comparison: a.evidence_comparison,
    evidence_conflicts: a.evidence_conflicts,
    unknown_information: a.unknown_information,
    model_incident_summary: a.incident_summary,
    severity: a.severity,
    urgency_level: a.urgency_level,
    urgency_reason: a.urgency_reason,
    medical_attention: a.medical_attention,
    confidence_score: a.confidence_score,
    recommended_assistance: a.recommended_assistance,
    missing_information: [...new Set([...a.missing_information, ...(inc.latitude == null ? ['exact location (map pin)'] : [])])],
    requires_human_review: a.requires_human_review,
    assessment_mode: textOnly ? 'text_only' : 'image_and_text',
    images_analysed: images.length,
    analysed_media_ids: images.map((i) => i.media_id),
    safety_adjustments: adjustments,
    model_used: modelId,
    response_model: responseModel ?? null,
    assessment_status: 'completed',
    disclaimer: AI_DISCLAIMER,
  };
  result.incident_summary = buildRescuerSummary(result, inc);
  return result;
}

const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const humanise = (s) => s.replace(/_/g, ' ');
const lowerFirst = (s) => (/^[A-Z](?![A-Z])/.test(s) ? s[0].toLowerCase() + s.slice(1) : s); // keep acronyms
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * Professional rescuer summary built ONLY from the validated structured assessment + the original report fields.
 * Reporter statements and photo observations are kept apart; nothing unverified is stated as fact.
 */
export function buildRescuerSummary(r, inc) {
  const parts = [];
  const animal = (inc.species || r.animal_type || 'animal').toLowerCase();
  const count = inc.animal_count ?? r.animal_count;
  const where = inc.area_locality ? ` in ${inc.area_locality}` : '';
  parts.push(count && count > 1
    ? `${count <= 10 ? NUM[count] : count} ${animal}s reported${where}.`
    : `A ${animal} has been reported${where}.`);
  if (!inc.species && r.animal_type) parts.push(`The animal type was not stated by the reporter; the photo appears to show a ${r.animal_type.toLowerCase()}.`);
  if (inc.injury_or_condition) parts.push(`Reported condition: ${clip(inc.injury_or_condition, 160)}.`);

  const yes = SYMPTOM_KEYS.filter((k) => r.reporter_reported_symptoms[k] === 'yes').map((k) => SYMPTOM_LABELS[k]);
  const unsure = SYMPTOM_KEYS.filter((k) => r.reporter_reported_symptoms[k] === 'unsure').map((k) => SYMPTOM_LABELS[k]);
  if (yes.length) parts.push(`The reporter indicates ${list(yes)}.`);
  if (unsure.length) parts.push(`The reporter is unsure about ${list(unsure)}.`);

  if (r.assessment_mode === 'text_only') {
    parts.push('No photograph was analysed; this is a text-only assessment.');
  } else {
    const seen = r.image_observations.filter((o) => o.basis !== 'unclear').slice(0, 3).map((o) => lowerFirst(o.observation.replace(/\.$/, '')));
    parts.push(seen.length
      ? `The photo${r.images_analysed > 1 ? 's' : ''} appear${r.images_analysed > 1 ? '' : 's'} to show: ${clip(list(seen), 260)}.`
      : 'The photo does not clearly show the animal\'s condition.');
    const notConfirmed = r.evidence_comparison
      .filter((c) => SYMPTOM_KEYS.includes(c.item) && c.reporter_says === 'yes' && ['not_visible', 'cannot_determine'].includes(c.image_shows))
      .map((c) => SYMPTOM_LABELS[c.item]);
    if (notConfirmed.length) parts.push(`The photo does not clearly confirm ${list(notConfirmed)}; this does not mean ${notConfirmed.length > 1 ? 'they are' : 'it is'} absent.`);
  }
  if (r.evidence_conflicts.length) parts.push(`Possible discrepancies: ${clip(r.evidence_conflicts.join('; '), 220)}.`);
  parts.push(`Provisional severity: ${r.severity.toUpperCase()}; urgency: ${r.urgency_level}${r.urgency_reason ? ` (${clip(r.urgency_reason.replace(/\.$/, ''), 160)})` : ''}.`);
  if (r.medical_attention !== 'no') parts.push(r.medical_attention === 'yes' ? 'Veterinary assessment is recommended.' : 'The need for veterinary care cannot be established from the available information.');
  if (r.recommended_assistance.length) parts.push(`Recommended assistance: ${list(r.recommended_assistance.map(humanise))}.`);
  if (r.missing_information.length) parts.push(`${cap('missing information')}: ${clip(r.missing_information.join(', '), 200)}.`);
  if (r.requires_human_review) parts.push('Human review required.');
  parts.push(AI_DISCLAIMER);
  return parts.join(' ');
}

/** Short version for rescuer notifications (≤ 500 chars, the notify tool's limit). */
export function notificationMessage(r) {
  const msg = `Priority: ${r.severity.toUpperCase()} / ${r.urgency_level}. ${r.medical_attention === 'yes' ? 'Vet care likely needed. ' : ''}`
    + `${r.requires_human_review ? 'AI triage needs human review. ' : ''}${clip(r.urgency_reason, 220)} (AI-generated, not a diagnosis.)`;
  return clip(msg, 500);
}
