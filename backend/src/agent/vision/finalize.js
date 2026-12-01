import { SYMPTOM_KEYS, SYMPTOM_LABELS, VISUAL_FLAG_KEYS, VISUAL_FLAG_LABELS } from './schema.js';
import { concernKeys, concernLabel, definitiveAnswers, normalAnswers, WELFARE_STATUSES } from '../../lib/symptoms.js';

export const AI_DISCLAIMER = 'AI-generated triage summary, not a veterinary diagnosis. Requires confirmation by a rescuer or veterinarian.';

const SEV_RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const URG_RANK = { routine: 1, urgent: 2, immediate: 3 };

// ---- Deterministic rules (code-enforced; the model can raise but never lower below a floor) ----
// Reporter answers → MEDICAL floors (see reporterMedicalFloors below; documented in docs/AI_ASSESSMENT.md).
// Welfare status (abandoned / lost / community / unknown) is NEVER a medical input.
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
  // 1) Reporter-answered medical signs (the photo failing to confirm them never lowers severity).
  const med = reporterMedicalFloors(symptoms);
  for (const fl of med.floors) applyFloor(fl.severity, fl.urgency, `reporter: ${fl.reason}`);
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
  // "No condition information" = no definitive (yes/no) answer about the animal's condition, no stated condition,
  // and the reporter has not said that no medical help is needed. "Not sure" answers preserve uncertainty.
  const noConditionInfo = definitiveAnswers(symptoms).length === 0 && !(inc.injury_or_condition ?? '').trim() && inc.medical_attention_required !== 'No';
  const lowBlockers = [
    textOnly && 'no photograph',
    !textOnly && imageQuality !== 'good' && `image quality ${imageQuality}`,
    present.length && 'visual red flags present',
    undetermined.length && `visual signs could not be determined (${undetermined.map((k) => k.replace(/_/g, ' ')).join(', ')})`,
    concernKeys(symptoms).length && `reported concerns (${concernKeys(symptoms).map(concernLabel).join(', ')})`,
    (symptoms.other_symptoms ?? '').trim() && 'other symptoms reported',
    med.needsFollowUp.length && `follow-up needed (${med.needsFollowUp.join(', ')})`,
    conflicts && 'conflicting evidence',
    inc.medical_attention_required === 'Yes' && 'reporter says medical attention is required',
    // LOW needs some information about the animal's condition from the report: an answered symptom question,
    // a stated condition, or the reporter saying no medical help is needed. Otherwise "low" is just absence of data.
    noConditionInfo && 'no condition information in the report',
    inc.completeness_status === 'Insufficient' && 'report marked incomplete',
    a.confidence_score < LOW_MIN_CONFIDENCE && `confidence ${a.confidence_score} < ${LOW_MIN_CONFIDENCE}`,
  ].filter(Boolean);
  // Mild, definitively reported concerns (reduced appetite/drinking, small wounds, limping…) → medium rather than unclear.
  if (a.severity === 'low' && med.mildConcerns.length && !med.needsFollowUp.length) {
    a.severity = 'medium';
    adjustments.push(`Severity "low" changed to "medium": reporter indicated ${med.mildConcerns.join(', ')}.`);
  }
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
    reporter_other_symptoms: (symptoms.other_symptoms ?? '').trim() || null,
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
    // ---- additive: welfare vs medical (never derived from each other) ----
    medical_severity: a.severity,
    medical_emergency: ['high', 'critical'].includes(a.severity),
    follow_up_questions: med.needsFollowUpKeys,
    // Validated model output before rules, kept so new reporter answers can be re-evaluated without another AI call.
    model_raw: structuredClone(model),
  };
  const welfare = welfareFor(inc, symptoms);
  const danger = environmentalDanger(symptoms, flags);
  Object.assign(result, {
    welfare_status: welfare.status,
    welfare_source: welfare.source,
    environmental_danger: danger,
    rescue_requirement: rescueRequirement(welfare.status, a.severity, danger),
    assessment_metrics: assessmentMetrics({ symptoms, flags, textOnly, imageQuality, inc, conflicts, noConditionInfo, needsFollowUp: med.needsFollowUp.length > 0 }),
  });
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

  if (r.welfare_status && r.welfare_status !== 'unknown') parts.push(`Situation: ${{ abandoned: 'appears abandoned', lost: 'appears lost or separated from its owner', community_animal: 'community/street animal' }[r.welfare_status]} (${r.welfare_source === 'reporter' ? 'reporter' : 'from the report category'}; not a medical finding).`);
  const yes = concernKeys(r.reporter_reported_symptoms).map(concernLabel);
  const normal = normalAnswers(r.reporter_reported_symptoms).map((k) => SYMPTOM_LABELS[k]);
  const unsure = SYMPTOM_KEYS.filter((k) => r.reporter_reported_symptoms[k] === 'unsure').map((k) => SYMPTOM_LABELS[k]);
  if (yes.length) parts.push(`The reporter indicates ${list(yes)}.`);
  if (r.reporter_other_symptoms) parts.push(`Other symptoms reported: ${clip(r.reporter_other_symptoms, 160)}.`);
  if (normal.length) parts.push(`The reporter answered normally for: ${clip(list(normal), 200)}.`);
  if (unsure.length) parts.push(`The reporter is unsure about ${clip(list(unsure), 200)}.`);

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
  if (r.environmental_danger) parts.push('Immediate environmental danger reported or visible: rescue response needed regardless of medical severity.');
  if (r.follow_up_questions?.length) parts.push(`Follow-up questions pending: ${r.follow_up_questions.map((k) => SYMPTOM_LABELS[k] ?? k).join('; ')}.`);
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

// ---------------------------------------------------------------------------
// Reporter medical rules (deterministic). Signs are REPORTED, never diagnosed: e.g. "not drinking normally" is
// recorded as a reported concern; dehydration is never inferred from a photo.
// ---------------------------------------------------------------------------
/**
 * Returns { floors: [{severity, urgency, reason}], mildConcerns: [label], needsFollowUp: [label], needsFollowUpKeys: [key] }.
 *  CRITICAL: collapse/unresponsive.
 *  HIGH:     unable to stand; weakness + (worsening | unable to stand | vomiting/diarrhoea); reduced drinking + another
 *            concerning sign (weakness, vomiting/diarrhoea, worsening, unable to stand); vomiting/diarrhoea + worsening;
 *            difficulty breathing (legacy question); coughing/breathing difficulty + weakness or worsening; seizures;
 *            suspected fracture; trapped; immediate environmental danger.
 *  MEDIUM (floor with urgency): bleeding, limping / not walking normally (legacy difficulty_walking).
 *  MILD (no floor; a model "low" becomes "medium"): reduced appetite, reduced drinking, vomiting/diarrhoea,
 *            coughing, small wounds/discharge, mild tiredness (weak but walking normally and not worsening).
 *  WEAKNESS ALONE (mobility / worsening unknown): no floor; LOW blocked → unclear + follow-up questions + review.
 */
export function reporterMedicalFloors(a = {}) {
  const yes = (k) => a[k] === 'yes';
  const no = (k) => a[k] === 'no';
  const weak = yes('weak_or_lethargic') || yes('unusual_weakness');
  const unableToStand = no('able_to_stand');
  const notWalkingNormally = no('standing_walking_normally') || yes('difficulty_walking');
  const worsening = yes('condition_worsening');
  const vomit = yes('vomiting_or_diarrhoea');
  const drinkLess = no('drinking_normally');
  const eatLess = no('eating_normally');
  const cough = yes('coughing_or_breathing_difficulty');
  const floors = [];
  const add = (severity, urgency, reason) => floors.push({ severity, urgency, reason });

  if (yes('unresponsive')) add('critical', 'immediate', 'collapsed or unresponsive');
  if (unableToStand) add('high', 'urgent', 'unable to stand');
  if (weak && (worsening || unableToStand || vomit)) add('high', 'urgent', `weakness with ${[worsening && 'worsening condition', unableToStand && 'inability to stand', vomit && 'vomiting/diarrhoea'].filter(Boolean).join(' and ')}`);
  if (drinkLess && (weak || vomit || worsening || unableToStand)) add('high', 'urgent', 'reduced drinking with other concerning signs (suspected significant dehydration, reported — not diagnosed)');
  if (vomit && worsening) add('high', 'urgent', 'vomiting/diarrhoea with worsening condition');
  if (yes('difficulty_breathing')) add('high', 'urgent', 'difficulty breathing');
  if (cough && (weak || worsening)) add('high', 'urgent', 'coughing/breathing difficulty with weakness or worsening');
  if (yes('seizures')) add('high', 'urgent', 'seizures (repeated seizures without recovery would be critical — confirm)');
  if (yes('possible_fracture')) add('high', 'urgent', 'suspected fracture');
  if (yes('trapped')) add('high', 'urgent', 'trapped / entrapment');
  if (yes('environmental_danger')) add('high', 'urgent', 'immediate environmental danger');
  if (yes('visible_bleeding')) add('medium', 'urgent', 'bleeding');
  if (notWalkingNormally && !unableToStand) add('medium', 'urgent', 'not walking normally (limping or difficulty walking)');

  const mild = [];
  if (eatLess) mild.push('reduced appetite');
  if (drinkLess) mild.push('reduced drinking (suspected mild dehydration, reported)');
  if (vomit) mild.push('vomiting or diarrhoea');
  if (cough) mild.push('coughing or difficulty breathing');
  if (yes('wounds_bleeding_swelling_discharge') || yes('visible_wounds')) mild.push('wounds, swelling or discharge');
  if (weak && a.standing_walking_normally === 'yes' && a.condition_worsening === 'no') mild.push('unusual tiredness without collapse');

  // Weakness with unknown mobility/progression: ask, do not guess.
  const followKeys = [];
  if (weak && !floors.some((f) => ['high', 'critical'].includes(f.severity))) {
    if (!['yes', 'no'].includes(a.standing_walking_normally) && !unableToStand) followKeys.push('standing_walking_normally');
    if (!['yes', 'no'].includes(a.condition_worsening)) followKeys.push('condition_worsening');
  }
  if (no('standing_walking_normally') && !['yes', 'no'].includes(a.able_to_stand)) followKeys.push('able_to_stand');
  return { floors, mildConcerns: mild, needsFollowUp: followKeys.map((k) => SYMPTOM_LABELS[k] ?? k), needsFollowUpKeys: followKeys };
}

/** Welfare status: the reporter's answer, else the report category; never guessed from "outdoors / alone". */
export function welfareFor(inc, a = {}) {
  if (WELFARE_STATUSES.includes(a.welfare_status)) return { status: a.welfare_status, source: 'reporter' };
  if (inc.category === 'abandonment_lost_found') {
    if (inc.incident_subtype === 'abandonment') return { status: 'abandoned', source: 'report_category' };
    if (inc.incident_subtype === 'lost' || inc.incident_subtype === 'found') return { status: 'lost', source: 'report_category' };
  }
  return { status: 'unknown', source: 'none' };
}

export function environmentalDanger(a = {}, flags = {}) {
  return a.environmental_danger === 'yes' || a.trapped === 'yes' || flags.immediate_environmental_hazard === 'present' || flags.entrapment === 'present';
}

/** Whether a rescue / welfare response is needed — independent of medical severity. */
export function rescueRequirement(welfare, severity, danger) {
  if (danger || ['abandoned', 'lost'].includes(welfare) || ['medium', 'high', 'critical'].includes(severity)) return 'yes';
  if (welfare === 'unknown' || severity === 'unclear') return 'assess';
  return 'community_support'; // e.g. a healthy community animal: routine welfare help only
}

/**
 * Twelve independent assessment metrics. status ∈ present | not_reported | not_visible | cannot_determine | not_applicable.
 * "reporter" holds the raw answer (yes/no/unsure/null) and "image" the photo status, so "no" answers are not lost.
 */
export function assessmentMetrics({ symptoms: a, flags, textOnly, imageQuality, inc, conflicts, noConditionInfo, needsFollowUp }) {
  const img = (keys) => {
    if (!keys.length) return 'not_applicable';
    if (textOnly) return null;
    if (keys.some((k) => flags[k] === 'present')) return 'present';
    if (keys.some((k) => flags[k] === 'cannot_determine')) return 'cannot_determine';
    return 'not_visible';
  };
  const rep = (concernIf) => {
    const answers = concernIf.map(([k]) => a[k]).filter(Boolean);
    if (concernIf.some(([k, bad]) => a[k] === bad)) return 'present';
    if (answers.includes('unsure')) return 'cannot_determine';
    if (answers.length) return 'not_present_reported';
    return 'not_reported';
  };
  const metric = (imageKeys, reporterPairs, { source = 'image_and_reporter' } = {}) => {
    const i = img(imageKeys);
    const r = reporterPairs.length ? rep(reporterPairs) : null;
    let status;
    if (i === 'present' || r === 'present') status = 'present';
    else if (r === 'cannot_determine' || i === 'cannot_determine') status = 'cannot_determine';
    else if (i === 'not_visible') status = 'not_visible';
    else if (r === 'not_present_reported') status = 'not_visible'; // reporter observed and saw nothing — still not proof of absence
    else if (i === 'not_applicable' && !reporterPairs.length) status = 'not_applicable';
    else status = 'not_reported';
    return { status, image: i, reporter: r, source };
  };
  return {
    visible_injury: metric(['heavy_bleeding', 'visible_bleeding', 'open_wound', 'exposed_bone_or_open_fracture'], [['visible_bleeding', 'yes'], ['visible_wounds', 'yes'], ['wounds_bleeding_swelling_discharge', 'yes']]),
    mobility: metric(['unable_to_stand', 'abnormal_limb_position'], [['standing_walking_normally', 'no'], ['able_to_stand', 'no'], ['difficulty_walking', 'yes'], ['possible_fracture', 'yes']]),
    responsiveness: metric(['unresponsive_appearance'], [['unresponsive', 'yes'], ['weak_or_lethargic', 'yes'], ['unusual_weakness', 'yes']]),
    hydration_concern: { ...metric([], [['drinking_normally', 'no']], { source: 'reporter_only' }), note: 'Reported or suspected only — never diagnosed from a photo.' },
    eating_drinking: metric([], [['eating_normally', 'no'], ['drinking_normally', 'no']], { source: 'reporter_only' }),
    vomiting_diarrhoea: metric([], [['vomiting_or_diarrhoea', 'yes']], { source: 'reporter_only' }),
    respiratory: metric([], [['coughing_or_breathing_difficulty', 'yes'], ['difficulty_breathing', 'yes']], { source: 'reporter_only' }),
    other_symptoms: { status: (a.other_symptoms ?? '').trim() || a.seizures === 'yes' ? 'present' : a.seizures === 'unsure' ? 'cannot_determine' : 'not_reported', source: 'reporter_only', note: 'Fever, poisoning etc. must be reporter-reported or vet-confirmed, never visually diagnosed.' },
    environmental_danger: metric(['immediate_environmental_hazard', 'entrapment'], [['environmental_danger', 'yes'], ['trapped', 'yes']]),
    image_quality: { status: textOnly ? 'not_applicable' : imageQuality === 'good' ? 'not_visible' : 'cannot_determine', value: imageQuality, source: 'image' },
    information_completeness: { status: noConditionInfo || inc.completeness_status === 'Insufficient' ? 'cannot_determine' : needsFollowUp ? 'cannot_determine' : 'present', value: noConditionInfo ? 'insufficient' : needsFollowUp ? 'follow_up_needed' : inc.completeness_status === 'Insufficient' ? 'insufficient' : 'sufficient', source: 'derived' },
    contradictions: { status: conflicts ? 'present' : 'not_reported', source: 'derived' },
  };
}
