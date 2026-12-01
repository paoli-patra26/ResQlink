import { SYMPTOM_KEYS, SYMPTOM_LABELS, VISUAL_FLAG_KEYS, VISUAL_FLAG_LABELS } from './schema.js';

export const AI_DISCLAIMER = 'AI-generated triage summary, not a veterinary diagnosis. Requires confirmation by a rescuer or veterinarian.';

const SEV_RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const URG_RANK = { routine: 1, urgent: 2, immediate: 3 };

// ---- Deterministic rules (code-enforced; the model can raise but never lower below a floor) ----
// Reporter answers ("yes") → floors.
export const REPORTER_CRITICAL_FLAGS = ['unresponsive', 'difficulty_breathing'];                 // ≥ high / urgent
// unusual_weakness added after the synthetic-dataset rule tests (weakness / dehydration could otherwise end as LOW).
export const REPORTER_SERIOUS_FLAGS = ['visible_bleeding', 'possible_fracture', 'trapped', 'environmental_danger', 'difficulty_walking', 'unusual_weakness']; // ≥ medium / urgent
// Visual red flags seen in the photo ("present") → floors.
export const VISUAL_CRITICAL = ['heavy_bleeding', 'unresponsive_appearance'];                     // ≥ critical / immediate
export const VISUAL_HIGH = ['entrapment', 'exposed_bone_or_open_fracture', 'abnormal_limb_position', 'unable_to_stand', 'immediate_environmental_hazard']; // ≥ high / urgent
export const VISUAL_MEDIUM = ['visible_bleeding', 'open_wound'];                                  // ≥ medium / urgent
// Reporter "no" but the photo shows the matching sign → conflict (human review).
const REPORT_VS_PHOTO = {
  visible_bleeding: ['visible_bleeding', 'heavy_bleeding'],
  visible_wounds: ['open_wound', 'exposed_bone_or_open_fracture'],
  possible_fracture: ['exposed_bone_or_open_fracture', 'abnormal_limb_position'],
  trapped: ['entrapment'],
  unresponsive: ['unresponsive_appearance'],
  difficulty_walking: ['unable_to_stand'],
  environmental_danger: ['immediate_environmental_hazard'],
};
// A "present" sign that logically implies another (heavy bleeding ⇒ bleeding; exposed bone ⇒ open wound).
const VISUAL_IMPLIES = [['heavy_bleeding', 'visible_bleeding'], ['exposed_bone_or_open_fracture', 'open_wound']];
// Severities/urgencies that ALWAYS need human review in the pilot (never lowered because of it).
export const REVIEW_SEVERITIES = ['critical', 'high', 'unclear'];
// LOW severity / ROUTINE urgency are only allowed with positive evidence.
export const LOW_MIN_CONFIDENCE = 0.7;
// Below this, human review is always required.
export const REVIEW_BELOW_CONFIDENCE = 0.6;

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

  // Visual flags: without a photo they can only be "no_image"; with a photo "no_image" is meaningless → "cannot_determine".
  const flags = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => {
    const v = a.visual_red_flags[k];
    if (textOnly) return [k, 'no_image'];
    return [k, v === 'no_image' ? 'cannot_determine' : v];
  }));
  if (textOnly && VISUAL_FLAG_KEYS.some((k) => a.visual_red_flags[k] === 'present')) adjustments.push('Removed visual red flags: no photograph was analysed.');
  const imageQuality = textOnly ? 'no_image' : a.image_quality === 'no_image' ? 'poor' : a.image_quality;
  const present = VISUAL_FLAG_KEYS.filter((k) => flags[k] === 'present');
  const undetermined = VISUAL_FLAG_KEYS.filter((k) => flags[k] === 'cannot_determine');

  // Internally contradictory flags from the model → recorded as a conflict (human review); floors still apply.
  for (const [strong, weak] of VISUAL_IMPLIES) {
    if (flags[strong] === 'present' && flags[weak] !== 'present') {
      a.evidence_conflicts.push(`AI visual flags are inconsistent: ${VISUAL_FLAG_LABELS[strong]} marked present but ${VISUAL_FLAG_LABELS[weak]} marked ${flags[weak].replace(/_/g, ' ')}.`);
    }
  }

  // Reporter answered "no" but the photo appears to show the matching sign → conflict (never an accusation).
  for (const [symptom, visual] of Object.entries(REPORT_VS_PHOTO)) {
    const seen = visual.filter((v) => flags[v] === 'present');
    if (said(symptom) === 'no' && seen.length) {
      a.evidence_conflicts.push(`Reporter answered "no" to ${SYMPTOM_LABELS[symptom]}; the photo appears to show ${seen.map((v) => VISUAL_FLAG_LABELS[v]).join(' and ')}.`);
    }
  }

  // Floors. Each applied floor is recorded and forces human review.
  const applyFloor = (sev, urg, why) => {
    const s = floorSeverity(a.severity, sev);
    const u = floorUrgency(a.urgency_level, urg);
    if (s !== a.severity || u !== a.urgency_level) adjustments.push(`Raised to at least ${sev}/${urg}: ${why}.`);
    a.severity = s; a.urgency_level = u;
  };
  // 1) Reporter red flags (the photo failing to confirm them never lowers urgency).
  const yes = SYMPTOM_KEYS.filter((k) => said(k) === 'yes');
  const crit = yes.filter((k) => REPORTER_CRITICAL_FLAGS.includes(k));
  const serious = yes.filter((k) => REPORTER_SERIOUS_FLAGS.includes(k));
  if (crit.length) applyFloor('high', 'urgent', `reporter indicated ${crit.map((k) => SYMPTOM_LABELS[k]).join(', ')}`);
  else if (serious.length) applyFloor('medium', 'urgent', `reporter indicated ${serious.map((k) => SYMPTOM_LABELS[k]).join(', ')}`);
  // 2) Visual red flags seen in the photo (code-enforced; does not depend on the model's severity wording).
  const vCrit = present.filter((k) => VISUAL_CRITICAL.includes(k));
  const vHigh = present.filter((k) => VISUAL_HIGH.includes(k));
  const vMed = present.filter((k) => VISUAL_MEDIUM.includes(k));
  const labels = (ks) => ks.map((k) => VISUAL_FLAG_LABELS[k]).join(', ');
  if (vCrit.length) applyFloor('critical', 'immediate', `photo appears to show ${labels(vCrit)}`);
  if (vHigh.length) applyFloor('high', 'urgent', `photo appears to show ${labels(vHigh)}`);
  if (vMed.length) applyFloor('medium', 'urgent', `photo appears to show ${labels(vMed)}`);
  if (a.severity === 'critical' && a.urgency_level !== 'immediate') { a.urgency_level = 'immediate'; adjustments.push('Critical severity: urgency set to immediate.'); }

  // 3) Medical attention cannot be ruled out by the AI when the reporter or the photo indicates a problem.
  if (a.medical_attention === 'no' && (inc.medical_attention_required === 'Yes' || present.length)) {
    a.medical_attention = 'unsure';
    if (inc.medical_attention_required === 'Yes') a.evidence_conflicts.push('Reporter says medical attention is required; the AI assessment did not indicate it.');
    adjustments.push(`Medical attention "no" changed to "unsure" because ${inc.medical_attention_required === 'Yes' ? 'the reporter indicated it is required' : `the photo appears to show ${labels(present)}`}.`);
  }

  // 4) LOW / ROUTINE need positive evidence: a good photo, no red flags (reported or visual), no conflicts,
  //    reporter not asking for medical help, and confidence ≥ LOW_MIN_CONFIDENCE. Otherwise → unclear / uncertain.
  const conflicts = a.evidence_conflicts.length > 0 || a.evidence_comparison.some((c) => c.image_shows === 'possibly_conflicting');
  const noConditionInfo = Object.keys(symptoms).length === 0 && !(inc.injury_or_condition ?? '').trim() && inc.medical_attention_required !== 'No';
  const lowBlockers = [
    textOnly && 'no photograph',
    !textOnly && imageQuality !== 'good' && `image quality ${imageQuality}`,
    present.length && 'visual red flags present',
    undetermined.length && `visual signs could not be determined (${undetermined.map((k) => k.replace(/_/g, ' ')).join(', ')})`,
    yes.some((k) => REPORTER_CRITICAL_FLAGS.includes(k) || REPORTER_SERIOUS_FLAGS.includes(k)) && 'reported red flags',
    conflicts && 'conflicting evidence',
    inc.medical_attention_required === 'Yes' && 'reporter says medical attention is required',
    // LOW needs some information about the animal's condition from the report: an answered symptom question,
    // a stated condition, or the reporter saying no medical help is needed. Otherwise "low" is just absence of data.
    noConditionInfo && 'no condition information in the report',
    inc.completeness_status === 'Insufficient' && 'report marked incomplete',
    a.confidence_score < LOW_MIN_CONFIDENCE && `confidence ${a.confidence_score} < ${LOW_MIN_CONFIDENCE}`,
  ].filter(Boolean);
  if (lowBlockers.length) {
    if (a.severity === 'low') { a.severity = 'unclear'; adjustments.push(`Severity "low" changed to "unclear" (${lowBlockers.join('; ')}).`); }
    if (a.urgency_level === 'routine') { a.urgency_level = 'uncertain'; adjustments.push(`Urgency "routine" changed to "uncertain" (${lowBlockers.join('; ')}).`); }
  }

  // 5) Human review triggers.
  const review = a.requires_human_review || textOnly || conflicts || adjustments.length > 0
    || a.confidence_score < REVIEW_BELOW_CONFIDENCE || ['poor', 'limited'].includes(imageQuality) || present.length > 0
    || REVIEW_SEVERITIES.includes(a.severity) || a.urgency_level === 'uncertain';
  if (review && !a.requires_human_review) adjustments.push('Human review required by policy (text-only, conflict, safety adjustment, visual red flag, image quality, low confidence, or high/critical/unclear severity / uncertain urgency).');
  a.requires_human_review = review;

  const result = {
    animal_type: a.animal_type,
    animal_count: a.animal_count,
    image_observations: a.image_observations,
    image_quality: imageQuality,
    visual_red_flags: flags,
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
    const flagged = VISUAL_FLAG_KEYS.filter((k) => r.visual_red_flags?.[k] === 'present').map((k) => VISUAL_FLAG_LABELS[k]);
    if (flagged.length) parts.push(`AI-observed red flags in the photo: ${list(flagged)}.`);
    if (r.image_quality === 'poor') parts.push('Photo quality is poor; the animal\'s condition cannot be judged from it.');
    else if (r.image_quality === 'limited') parts.push('Photo quality is limited.');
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
  const flagged = VISUAL_FLAG_KEYS.filter((k) => r.visual_red_flags?.[k] === 'present').map((k) => humanise(k));
  const msg = `Priority: ${r.severity.toUpperCase()} / ${r.urgency_level}. ${flagged.length ? `Photo red flags: ${clip(flagged.join(', '), 120)}. ` : ''}${r.medical_attention === 'yes' ? 'Vet care likely needed. ' : ''}`
    + `${r.requires_human_review ? 'AI triage needs human review. ' : ''}${clip(r.urgency_reason, 220)} (AI-generated, not a diagnosis.)`;
  return clip(msg, 500);
}
