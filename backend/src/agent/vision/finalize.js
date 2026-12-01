import { SYMPTOM_KEYS, SYMPTOM_LABELS, VISUAL_FLAG_KEYS, VISUAL_FLAG_LABELS } from './schema.js';
import { concernKeys, concernLabel, definitiveAnswers, normalAnswers, WELFARE_STATUSES } from '../../lib/symptoms.js';
import { activeLabels, evaluateTextClaims, textClaimSentence } from '../../lib/reportedTextClaims.js';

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

  // Reporter-only signs (seizures, poisoning, eating/drinking, vomiting…) can never be "seen" in a photo.
  for (const c of a.evidence_comparison) {
    if (REPORTER_ONLY_ITEMS.includes(c.item) && ['consistent', 'possibly_conflicting'].includes(c.image_shows)) {
      adjustments.push(`Photo comparison for "${c.item}" changed from "${c.image_shows}" to "cannot_determine": this sign is reporter-only and cannot be seen in a photo.`);
      c.image_shows = textOnly ? 'no_image' : 'cannot_determine';
    }
  }
  const claimed = a.image_observations.filter((o) => REPORTER_ONLY_TEXT.test(o.observation));
  if (claimed.length) {
    a.image_observations = a.image_observations.filter((o) => !REPORTER_ONLY_TEXT.test(o.observation));
    adjustments.push(`Removed ${claimed.length} photo observation(s) claiming a sign that cannot be seen in a photo (seizures, poisoning, dehydration, fever).`);
  }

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
  const severityBasis = []; // every safety rule that matched (whether or not it raised the model's proposal)
  const applyFloor = (sev, urg, why, source) => {
    severityBasis.push({ severity: sev, urgency: urg, reason: why, source });
    const s = floorSeverity(a.severity, sev);
    const u = floorUrgency(a.urgency_level, urg);
    if (s !== a.severity || u !== a.urgency_level) adjustments.push(`Raised to at least ${sev}/${urg}: ${why}.`);
    a.severity = s; a.urgency_level = u;
  };
  // 1) Reporter-answered medical signs (the photo failing to confirm them never lowers severity).
  const med = reporterMedicalFloors(symptoms);
  for (const fl of med.floors) applyFloor(fl.severity, fl.urgency, `reporter: ${fl.reason}`, 'reporter_answer');
  // 2) Visual red flags seen in the photo (code-enforced; does not depend on the model's severity wording).
  const vCrit = present.filter((k) => VISUAL_CRITICAL.includes(k));
  const vHigh = present.filter((k) => VISUAL_HIGH.includes(k));
  const vMed = present.filter((k) => VISUAL_MEDIUM.includes(k));
  const labels = (ks) => ks.map((k) => VISUAL_FLAG_LABELS[k]).join(', ');
  if (vCrit.length) applyFloor('critical', 'immediate', `photo appears to show ${labels(vCrit)}`, 'photo');
  if (vHigh.length) applyFloor('high', 'urgent', `photo appears to show ${labels(vHigh)}`, 'photo');
  if (vMed.length) applyFloor('medium', 'urgent', `photo appears to show ${labels(vMed)}`, 'photo');
  // 2b) Reporter FREE TEXT (src/lib/reportedTextClaims.js), applied LAST because it is the weakest evidence: deterministic
  //     phrase rules, "reported, not visually confirmed". Capped at HIGH, never lowers anything, never sets a photo sign.
  //     A structured answer that contradicts a symptom claim wins; the disagreement is recorded as a conflict (review).
  const text = evaluateTextClaims(inc, symptoms, { flags });
  for (const fl of text.floors) applyFloor(fl.severity, fl.urgency, fl.reason, 'reporter_text');
  a.evidence_conflicts.push(...text.conflicts);
  if (a.severity === 'critical' && a.urgency_level !== 'immediate') { a.urgency_level = 'immediate'; adjustments.push('Critical severity: urgency set to immediate.'); }

  // 3) Medical attention cannot be ruled out by the AI when the reporter or the photo indicates a problem.
  if (a.medical_attention === 'no' && (inc.medical_attention_required === 'Yes' || present.length || text.floors.length)) {
    a.medical_attention = 'unsure';
    if (inc.medical_attention_required === 'Yes') a.evidence_conflicts.push('Reporter says medical attention is required; the AI assessment did not indicate it.');
    const because = inc.medical_attention_required === 'Yes' ? 'the reporter indicated it is required'
      : present.length ? `the photo appears to show ${labels(present)}` : `the report text describes ${list(activeLabels(text.claims))}`;
    adjustments.push(`Medical attention "no" changed to "unsure" because ${because}.`);
  }

  // 4) LOW / ROUTINE need positive evidence: a good photo, no red flags (reported or visual), no conflicts,
  //    reporter not asking for medical help, and confidence ≥ LOW_MIN_CONFIDENCE. Otherwise → unclear / uncertain.
  const conflicts = a.evidence_conflicts.length > 0 || a.evidence_comparison.some((c) => c.image_shows === 'possibly_conflicting');
  // "No condition information" = no definitive (yes/no) answer about the animal's condition, no stated condition,
  // and the reporter has not said that no medical help is needed. "Not sure" answers preserve uncertainty.
  // A concern described in the report text (an active text claim) also counts as condition information.
  const noConditionInfo = definitiveAnswers(symptoms).length === 0 && !(inc.injury_or_condition ?? '').trim() && inc.medical_attention_required !== 'No' && !text.active.length;
  const textFollowUp = text.followUps.length > 0 || text.followUpKeys.length > 0;
  const lowBlockers = [
    textOnly && 'no photograph',
    !textOnly && imageQuality !== 'good' && `image quality ${imageQuality}`,
    present.length && 'visual red flags present',
    undetermined.length && `visual signs could not be determined (${undetermined.map((k) => k.replace(/_/g, ' ')).join(', ')})`,
    concernKeys(symptoms).length && `reported concerns (${concernKeys(symptoms).map(concernLabel).join(', ')})`,
    (symptoms.other_symptoms ?? '').trim() && 'other symptoms reported',
    med.needsFollowUp.length && `follow-up needed (${med.needsFollowUp.join(', ')})`,
    text.active.length && `reported concerns in the report text (${activeLabels(text.claims).join(', ')})`,
    textFollowUp && 'follow-up needed (report text)',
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
  if (a.severity === 'low' && text.mild.length && !textFollowUp) {
    a.severity = 'medium';
    adjustments.push(`Severity "low" changed to "medium": the report text mentions ${list(text.mild)} (reported, not visually confirmed).`);
  }
  if (lowBlockers.length) {
    if (a.severity === 'low') { a.severity = 'unclear'; adjustments.push(`Severity "low" changed to "unclear" (${lowBlockers.join('; ')}).`); }
    // A well-documented MILD medium case (reported mild concerns only, no floors, no follow-up needed) keeps "routine":
    // it needs timely, not urgent, attention. Any other blocker still turns "routine" into "uncertain".
    const onlyMildConcerns = a.severity === 'medium' && (med.mildConcerns.length > 0 || text.mild.length > 0) && med.floors.length === 0 && text.floors.length === 0 && !med.needsFollowUp.length
      && lowBlockers.every((b) => b.startsWith('reported concerns'));
    if (a.urgency_level === 'routine' && !onlyMildConcerns) { a.urgency_level = 'uncertain'; adjustments.push(`Urgency "routine" changed to "uncertain" (${lowBlockers.join('; ')}).`); }
  }

  // 5) Review queues (pilot). URGENT: critical/high/unclear, uncertain urgency, contradictions, suspected poisoning,
  //    immediate environmental danger, seizures. ROUTINE: everything else that needs a human look (medium cases,
  //    model-requested review, text-only, safety adjustments, image quality, low confidence, visible signs).
  //    NONE: a sufficiently documented low case. The queue is separate from medical_emergency.
  const dangerNow = environmentalDanger(symptoms, flags);
  const urgentReasons = [
    REVIEW_SEVERITIES.includes(a.severity) && `${a.severity} severity`,
    a.urgency_level === 'uncertain' && 'uncertain urgency',
    conflicts && 'contradictory evidence',
    med.signals.poisoning && (med.signals.poisoningEvidence.status === 'suspected' ? 'suspected poisoning' : med.signals.poisoningEvidence.status === 'witnessed_ingestion' ? 'witnessed potential toxic ingestion' : 'veterinarian-confirmed poisoning (relayed)'),
    med.signals.seizure && `seizure reported (${med.signals.seizureEvidence.status.replace(/_/g, ' ')})`,
    dangerNow && 'immediate environmental danger',
    text.floors.length && 'severity raised by the report text (not visually confirmed)',
  ].filter(Boolean);
  const routineReasons = [
    a.severity === 'medium' && 'medium severity',
    a.requires_human_review && 'model requested review',
    textOnly && 'text-only assessment',
    adjustments.length > 0 && 'safety rule adjusted the AI result',
    ['poor', 'limited'].includes(imageQuality) && `image quality ${imageQuality}`,
    a.confidence_score < REVIEW_BELOW_CONFIDENCE && 'low model confidence',
    present.length > 0 && 'visible warning sign',
    text.active.length > 0 && 'concern described in the report text',
  ].filter(Boolean);
  const reviewQueue = urgentReasons.length ? 'urgent' : routineReasons.length ? 'routine' : 'none';
  const review = reviewQueue !== 'none';
  if (review && !a.requires_human_review) adjustments.push(`Human review required (${reviewQueue} queue): ${(urgentReasons.length ? urgentReasons : routineReasons).join(', ')}.`);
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
    follow_up_questions: [...new Set([...med.needsFollowUpKeys, ...text.followUpKeys])],
    review_queue: reviewQueue,
    review_reasons: reviewQueue === 'urgent' ? urgentReasons : reviewQueue === 'routine' ? routineReasons : [],
    poisoning_suspected: med.signals.poisoning,
    poisoning_evidence: med.signals.poisoningEvidence,
    seizure_evidence: med.signals.seizureEvidence,
    // Validated model output before rules, kept so new reporter answers can be re-evaluated without another AI call.
    model_raw: structuredClone(model),
    model_proposed_severity: model.severity ?? null,
    severity_basis: severityBasis,
    // Reporter free-text claims with provenance (field, exact words, offsets, status). Reported, never visual.
    reported_text_claims: text.claims.map(({ sentence_start, ...c }) => c),
    text_claims_version: text.version,
    text_follow_ups: text.followUps,
  };
  const welfare = welfareFor(inc, symptoms);
  const danger = environmentalDanger(symptoms, flags);
  Object.assign(result, {
    welfare_status: welfare.status,
    welfare_source: welfare.source,
    environmental_danger: danger,
    rescue_requirement: rescueRequirement(welfare.status, a.severity, danger),
    assessment_metrics: assessmentMetrics({ symptoms, flags, textOnly, imageQuality, inc, conflicts, noConditionInfo, needsFollowUp: med.needsFollowUp.length > 0 || textFollowUp, textMetrics: text.metrics }),
  });
  const violations = reviewFieldViolations(result);
  if (violations.length) throw new Error(`Internal review-field inconsistency: ${violations.join('; ')}`); // never store a contradictory assessment
  result.evidence_parameters = evidenceParameters(result.assessment_metrics, result);
  result.ai_insight = buildAiInsight(result);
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
  const unconfirmedText = activeLabels(r.reported_text_claims, { photo: false });
  const consistentText = activeLabels(r.reported_text_claims, { photo: true });
  if (unconfirmedText.length) parts.push(`The report text mentions ${list(unconfirmedText)} (reporter's account, not confirmed by the photo).`);
  if (consistentText.length) parts.push(`The report text also mentions ${list(consistentText)}, consistent with the photo.`);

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
  if (r.requires_human_review) parts.push(r.review_queue === 'urgent' ? 'Urgent human review required.' : 'Human review required (routine).');
  if (r.poisoning_suspected) parts.push(`Poisoning: ${r.poisoning_evidence?.label ?? 'suspected by the reporter'} — urgent veterinary assessment (reporter account, not detected in the photo).`);
  if (r.seizure_evidence && r.seizure_evidence.status !== 'none') parts.push(`Seizures (reporter account, not visible in a photo): ${r.seizure_evidence.status.replace(/_/g, ' ')}.`);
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
 * Returns { floors, mildConcerns, needsFollowUp, needsFollowUpKeys, signals }.
 *  CRITICAL: collapsed/unresponsive · seizure happening now · repeated seizures WITHOUT recovery between episodes.
 *  HIGH:     cannot stand up independently · any reported seizure (single, or repeated with recovery) · suspected poisoning
 *            or seen consuming a potentially poisonous substance (urgent vet assessment even without visible symptoms) ·
 *            weakness + (worsening | cannot stand | vomiting/diarrhoea) · reduced drinking + another concerning sign ·
 *            vomiting/diarrhoea + worsening · difficulty breathing (legacy) · coughing + weakness or worsening ·
 *            suspected fracture · trapped · immediate environmental danger.
 *  MEDIUM (floor with urgency): bleeding; can stand but does not walk normally (limping) / legacy difficulty walking.
 *            Limping is never critical.
 *  MILD (no floor; a model "low" becomes "medium"): reduced appetite, reduced drinking, vomiting/diarrhoea, coughing,
 *            small wounds/discharge, unusual tiredness without collapse (stands, walks normally, not worsening).
 *  Unknown details that change the outcome → follow-up questions (and LOW is blocked); nothing is guessed.
 */
export function reporterMedicalFloors(a = {}) {
  const yes = (k) => a[k] === 'yes';
  const no = (k) => a[k] === 'no';
  const known = (k) => ['yes', 'no'].includes(a[k]);
  const weak = yes('weak_or_lethargic') || yes('unusual_weakness');
  const cannotStand = no('can_stand_independently');
  const limping = (yes('can_stand_independently') && no('walks_normally_once_standing')) || yes('difficulty_walking');
  const worsening = yes('condition_worsening');
  const vomit = yes('vomiting_or_diarrhoea');
  const drinkLess = no('drinking_normally');
  const eatLess = no('eating_normally');
  const cough = yes('coughing_or_breathing_difficulty');
  const seizure = yes('seizures') || yes('seizure_ongoing') || yes('multiple_seizures');
  const seizureEv = seizureEvidence(a);
  const poisonEv = poisoningEvidence(a);
  const poisoning = poisonEv.status !== 'none';
  const floors = [];
  const add = (severity, urgency, reason) => floors.push({ severity, urgency, reason });

  // Critical
  if (yes('unresponsive')) add('critical', 'immediate', 'collapsed or unresponsive');
  if (seizureEv.status === 'ongoing') add('critical', 'immediate', 'seizure happening now (reported)');
  if (seizureEv.status === 'repeated_without_recovery') add('critical', 'immediate', 'repeated seizures without recovery between episodes (reported)');
  if (seizureEv.status === 'single_without_recovery') add('critical', 'immediate', 'not regained consciousness / not back to normal after a seizure (reported)');
  // High
  if (cannotStand) add('high', 'urgent', 'cannot stand up independently');
  if (seizure) add('high', 'urgent', `seizure reported: ${seizureEv.status.replace(/_/g, ' ')} (urgent veterinary assessment)`);
  if (poisoning) add('high', 'urgent', `${poisonEv.label} (urgent veterinary assessment, even without visible symptoms)`);
  if (weak && (worsening || cannotStand || vomit)) add('high', 'urgent', `weakness with ${[worsening && 'worsening condition', cannotStand && 'inability to stand', vomit && 'vomiting/diarrhoea'].filter(Boolean).join(' and ')}`);
  if (drinkLess && (weak || vomit || worsening || cannotStand)) add('high', 'urgent', 'reduced drinking with other concerning signs (suspected significant dehydration, reported — not diagnosed)');
  if (vomit && worsening) add('high', 'urgent', 'vomiting/diarrhoea with worsening condition');
  if (yes('difficulty_breathing')) add('high', 'urgent', 'difficulty breathing');
  if (cough && (weak || worsening)) add('high', 'urgent', 'coughing/breathing difficulty with weakness or worsening');
  if (yes('possible_fracture')) add('high', 'urgent', 'suspected fracture');
  if (yes('trapped')) add('high', 'urgent', 'trapped / entrapment');
  if (yes('environmental_danger')) add('high', 'urgent', 'immediate environmental danger');
  // Medium
  if (yes('visible_bleeding')) add('medium', 'urgent', 'bleeding');
  if (limping && !cannotStand) add('medium', 'urgent', 'can stand but does not walk normally (e.g. limping)');

  const mild = [];
  if (eatLess) mild.push('reduced appetite');
  if (drinkLess) mild.push('reduced drinking (suspected mild dehydration, reported)');
  if (vomit) mild.push('vomiting or diarrhoea');
  if (cough) mild.push('coughing or difficulty breathing');
  if (yes('wounds_bleeding_swelling_discharge') || yes('visible_wounds')) mild.push('wounds, swelling or discharge');
  if (weak && yes('can_stand_independently') && yes('walks_normally_once_standing') && no('condition_worsening')) mild.push('unusual tiredness without collapse');

  // Unknown details that would change the outcome: ask, do not guess.
  const followKeys = [];
  const highOrWorse = floors.some((x) => ['high', 'critical'].includes(x.severity));
  if (weak && !highOrWorse) {
    if (!known('can_stand_independently')) followKeys.push('can_stand_independently');
    else if (yes('can_stand_independently') && !known('walks_normally_once_standing')) followKeys.push('walks_normally_once_standing');
    if (!known('condition_worsening')) followKeys.push('condition_worsening');
  }
  if (seizure && !floors.some((x) => x.severity === 'critical')) {
    if (!known('seizure_ongoing')) followKeys.push('seizure_ongoing');
    if (!known('multiple_seizures')) followKeys.push('multiple_seizures');
    else if (yes('multiple_seizures') && !known('recovered_between_seizures')) followKeys.push('recovered_between_seizures');
    else if (no('multiple_seizures') && !known('recovered_after_seizure')) followKeys.push('recovered_after_seizure');
  }
  return {
    floors, mildConcerns: mild,
    needsFollowUp: followKeys.map((k) => SYMPTOM_LABELS[k] ?? k), needsFollowUpKeys: followKeys,
    signals: { poisoning, seizure, cannotStand, limping, seizureEvidence: seizureEv, poisoningEvidence: poisonEv },
  };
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
export function assessmentMetrics({ symptoms: a, flags, textOnly, imageQuality, inc, conflicts, noConditionInfo, needsFollowUp, textMetrics = {} }) {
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
  // Report-text claims are kept in a separate `text` field ('present' | 'contradicted'); `status` stays photo + answers.
  const withText = (key, m) => (textMetrics[key] ? { ...m, text: textMetrics[key] } : m);
  return {
    visible_injury: withText('visible_injury', metric(['heavy_bleeding', 'visible_bleeding', 'open_wound', 'exposed_bone_or_open_fracture'], [['visible_bleeding', 'yes'], ['visible_wounds', 'yes'], ['wounds_bleeding_swelling_discharge', 'yes']])),
    mobility: withText('mobility', metric(['unable_to_stand', 'abnormal_limb_position'], [['can_stand_independently', 'no'], ['walks_normally_once_standing', 'no'], ['difficulty_walking', 'yes'], ['possible_fracture', 'yes']])),
    responsiveness: withText('responsiveness', metric(['unresponsive_appearance'], [['unresponsive', 'yes'], ['weak_or_lethargic', 'yes'], ['unusual_weakness', 'yes']])),
    hydration_concern: { ...metric([], [['drinking_normally', 'no']], { source: 'reporter_only' }), note: 'Reported or suspected only — never diagnosed from a photo.' },
    eating_drinking: metric([], [['eating_normally', 'no'], ['drinking_normally', 'no']], { source: 'reporter_only' }),
    vomiting_diarrhoea: metric([], [['vomiting_or_diarrhoea', 'yes']], { source: 'reporter_only' }),
    respiratory: withText('respiratory', metric([], [['coughing_or_breathing_difficulty', 'yes'], ['difficulty_breathing', 'yes']], { source: 'reporter_only' })),
    other_symptoms: withText('other_symptoms', { status: (a.other_symptoms ?? '').trim() ? 'present' : 'not_reported', source: 'reporter_only', note: 'Fever, internal disease etc. must be reporter-reported or vet-confirmed, never visually diagnosed.' }),
    seizures: { ...metric([], [['seizures', 'yes'], ['seizure_ongoing', 'yes'], ['multiple_seizures', 'yes']], { source: 'reporter_only' }), evidence: seizureEvidence(a).status, note: 'Reporter-reported only; never visually detected.' },
    poisoning: { ...metric([], [['poisoning_suspected', 'yes'], ['seen_consuming_poison', 'yes'], ['vet_confirmed_poisoning', 'yes']], { source: 'reporter_only' }), evidence: poisoningEvidence(a).status, substance: (a.poison_substance ?? '').trim() || null, note: 'Reporter account (or a vet confirmation relayed by the reporter); never visually detected. The reporter is never asked to diagnose poisoning.' },
    environmental_danger: withText('environmental_danger', metric(['immediate_environmental_hazard', 'entrapment'], [['environmental_danger', 'yes'], ['trapped', 'yes']])),
    image_quality: { status: textOnly ? 'not_applicable' : imageQuality === 'good' ? 'not_visible' : 'cannot_determine', value: imageQuality, source: 'image' },
    information_completeness: { status: noConditionInfo || inc.completeness_status === 'Insufficient' ? 'cannot_determine' : needsFollowUp ? 'cannot_determine' : 'present', value: noConditionInfo ? 'insufficient' : needsFollowUp ? 'follow_up_needed' : inc.completeness_status === 'Insufficient' ? 'insufficient' : 'sufficient', source: 'derived' },
    contradictions: { status: conflicts ? 'present' : 'not_reported', source: 'derived' },
  };
}

// ---------------------------------------------------------------------------
// Evidence provenance: seizures and poisoning are REPORTER evidence only (never visually detected).
// ---------------------------------------------------------------------------
/**
 * status: none | ongoing | single_with_recovery | single_without_recovery | repeated_with_recovery |
 *         repeated_without_recovery | repeated_recovery_unknown | single_recovery_unknown | details_unknown
 */
export function seizureEvidence(a = {}) {
  const yes = (k) => a[k] === 'yes';
  const no = (k) => a[k] === 'no';
  const reported = yes('seizures') || yes('seizure_ongoing') || yes('multiple_seizures');
  let status = 'none';
  if (reported) {
    if (yes('seizure_ongoing')) status = 'ongoing';
    else if (yes('multiple_seizures')) status = no('recovered_between_seizures') ? 'repeated_without_recovery' : yes('recovered_between_seizures') ? 'repeated_with_recovery' : 'repeated_recovery_unknown';
    else if (no('multiple_seizures')) status = no('recovered_after_seizure') ? 'single_without_recovery' : yes('recovered_after_seizure') ? 'single_with_recovery' : 'single_recovery_unknown';
    else status = 'details_unknown';
  }
  return { status, source: reported ? 'reporter' : null, visually_detected: false, note: 'Seizures cannot be detected from a photo; this is the reporter\'s account.' };
}

/**
 * Evidence strength (strongest first): vet_confirmed > witnessed_ingestion > suspected > none.
 * Every claim keeps its source; nothing is ever marked as visually detected.
 */
export function poisoningEvidence(a = {}) {
  const claims = [];
  if (a.seen_consuming_poison === 'yes') claims.push({ claim: 'seen consuming a potentially toxic substance', source: 'reporter', strength: 'witnessed' });
  if (a.poisoning_suspected === 'yes') claims.push({ claim: 'poisoning suspected', source: 'reporter', strength: 'suspicion' });
  const anyPoison = claims.length > 0;
  if (anyPoison && a.vet_confirmed_poisoning === 'yes') claims.push({ claim: 'poisoning confirmed by a veterinarian', source: 'reporter_relayed_veterinarian', strength: 'confirmed', note: 'Relayed by the reporter; not yet verified by ResQLink staff.' });
  const status = claims.some((c) => c.strength === 'confirmed') ? 'vet_confirmed'
    : claims.some((c) => c.strength === 'witnessed') ? 'witnessed_ingestion'
      : claims.length ? 'suspected' : 'none';
  const label = { vet_confirmed: 'poisoning confirmed by a veterinarian (relayed by the reporter)', witnessed_ingestion: 'reporter saw the animal consume a potentially toxic substance', suspected: 'poisoning suspected by the reporter (not witnessed)', none: null }[status];
  return { status, label, claims, substance: (a.poison_substance ?? '').trim() || null, visually_detected: false };
}

/** Reporter-only signs: the model may never claim to have seen them in a photo. */
export const REPORTER_ONLY_ITEMS = ['seizures', 'seizure_ongoing', 'multiple_seizures', 'recovered_after_seizure', 'recovered_between_seizures',
  'seen_consuming_poison', 'poisoning_suspected', 'vet_confirmed_poisoning', 'eating_normally', 'drinking_normally', 'vomiting_or_diarrhoea',
  'examined_by_vet', 'condition_worsening'];
const REPORTER_ONLY_TEXT = /seiz|convuls|epilep|poison|toxi[cn]|ingest|dehydrat|fever/i;

/**
 * Invariants between the review fields. Returns a list of violations (empty = consistent).
 *  medical_severity === severity · medical_emergency ⇔ high|critical · requires_human_review ⇔ review_queue ≠ none
 *  high|critical|unclear ⇒ urgent · medium ⇒ routine or urgent · none ⇒ low only
 */
export function reviewFieldViolations(r) {
  const v = [];
  if (r.medical_severity !== r.severity) v.push('medical_severity must equal severity');
  if (r.medical_emergency !== ['high', 'critical'].includes(r.severity)) v.push('medical_emergency must be true exactly for high/critical');
  if (r.requires_human_review !== (r.review_queue !== 'none')) v.push('requires_human_review must equal review_queue !== "none"');
  if (['high', 'critical', 'unclear'].includes(r.severity) && r.review_queue !== 'urgent') v.push('high/critical/unclear must be in the urgent queue');
  if (r.severity === 'medium' && r.review_queue === 'none') v.push('medium must be reviewed (routine or urgent)');
  if (r.review_queue === 'none' && r.severity !== 'low') v.push('only low cases may skip review');
  return v;
}

// ---------------------------------------------------------------------------
// The 12 assessment parameters, each classified as positive / negative / unknown / conflicting / not_visually_assessable.
// "positive" = evidence OF the concern; "negative" = evidence AGAINST it. Unknown is never treated as negative:
//  - a reporter "no" counts as negative; a GOOD photo with the sign "not visible" counts as negative (visual only);
//  - "not sure", no answer, a poor/limited photo or "cannot determine" are unknown;
//  - reporter-only signs (eating, vomiting, breathing...) with no answer are not_visually_assessable.
// ---------------------------------------------------------------------------
export const EVIDENCE_STATES = ['positive', 'negative', 'unknown', 'conflicting', 'not_visually_assessable'];
const PARAMETER_METRICS = [
  ['visible_injury', 'visible_injury'], ['mobility', 'mobility'], ['responsiveness', 'responsiveness'],
  ['hydration_indicators', 'hydration_concern'], ['eating_drinking', 'eating_drinking'], ['vomiting_diarrhoea', 'vomiting_diarrhoea'],
  ['breathing_difficulties', 'respiratory'], ['other_reported_symptoms', 'other_symptoms'], ['environmental_danger', 'environmental_danger'],
];

export function evidenceParameters(m, r) {
  // A sign "not visible" in a photo is NOT negative evidence, even in a good photo: camera angle, distance, fur, lighting
  // and internal injuries can all hide it (seen live: a dog run over by a car, no wound visible). Negative evidence comes
  // only from an explicit reporter "no". The raw photo value is kept in `image`.
  const visualOf = (img) => (img === 'present' ? 'positive'
    : ['not_visible', 'cannot_determine'].includes(img) ? 'unknown' : 'not_visually_assessable');
  const reporterOf = (rep) => (rep === 'present' ? 'positive' : rep === 'not_present_reported' ? 'negative' : rep === 'cannot_determine' ? 'unknown' : 'not_reported');
  const out = {};
  for (const [name, key] of PARAMETER_METRICS) {
    const x = m[key];
    const visual = x.source === 'reporter_only' ? 'not_visually_assessable' : visualOf(x.image);
    const reporter = key === 'other_symptoms' ? (x.status === 'present' ? 'positive' : 'not_reported') : reporterOf(x.reporter);
    // Report text: a third, separate source ("reported, not visually confirmed"). It never yields "negative".
    const reporterText = x.text === 'present' ? 'positive' : x.text === 'contradicted' ? 'contradicted_by_answer' : 'not_reported';
    let status;
    if ((visual === 'positive' && reporter === 'negative') || (visual === 'negative' && reporter === 'positive') || reporterText === 'contradicted_by_answer') status = 'conflicting';
    else if (visual === 'positive' || reporter === 'positive' || reporterText === 'positive') status = 'positive';
    else if (visual === 'negative' || reporter === 'negative') status = 'negative';
    else if (visual === 'not_visually_assessable' && reporter === 'not_reported') status = 'not_visually_assessable';
    else status = 'unknown';
    const textOnlyBasis = reporterText === 'positive' && visual !== 'positive' && reporter !== 'positive';
    out[name] = { status, visual, reporter, reporter_text: reporterText, ...(textOnlyBasis ? { basis: 'reporter_text_unconfirmed' } : {}), source: x.source, ...(x.image ? { image: x.image } : {}), ...(x.note ? { note: x.note } : {}) };
  }
  // Context parameters ("positive" = a concern about the evidence itself).
  out.image_quality = {
    status: r.assessment_mode === 'text_only' || r.image_quality === 'no_image' ? 'not_visually_assessable' : r.image_quality === 'good' ? 'negative' : 'positive',
    value: r.image_quality, source: 'image', note: 'positive = the photo is limited or poor',
  };
  // No structured reporter answers at all is never "sufficient" information, whatever the report text says.
  const answered = Object.keys(r.reporter_reported_symptoms ?? {}).length;
  const info = answered === 0 ? 'no_reporter_answers' : m.information_completeness.value;
  out.information_completeness = { status: info === 'sufficient' ? 'negative' : 'positive', value: info, answered_questions: answered, source: 'derived', note: 'positive = information is missing or follow-up is needed' };
  // Same definition the review rules use: stated conflicts OR any "possibly_conflicting" photo comparison.
  const conflictCount = r.evidence_conflicts.length + r.evidence_comparison.filter((c) => c.image_shows === 'possibly_conflicting').length;
  out.contradictions = {
    status: conflictCount ? 'conflicting' : r.assessment_mode === 'text_only' ? 'not_visually_assessable' : 'negative',
    count: conflictCount, source: 'derived',
  };
  return out;
}

// ---------------------------------------------------------------------------
// AI INSIGHT: a short paragraph composed from the VALIDATED evidence and the FINAL (rule-checked) assessment.
// No extra model call; it only mentions signs that were visibly flagged or reported by the reporter.
// ---------------------------------------------------------------------------
const URGENCY_TEXT = {
  immediate: 'Immediate response recommended.', urgent: 'Urgent response recommended (as soon as possible today).',
  routine: 'Routine follow-up is appropriate.', uncertain: 'Urgency is uncertain: a person should check this report soon.',
};

export function buildAiInsight(r) {
  const visible = VISUAL_FLAG_KEYS.filter((k) => r.visual_red_flags?.[k] === 'present').map((k) => VISUAL_FLAG_LABELS[k]);
  const observations = (r.image_observations ?? []).filter((o) => o.basis !== 'unclear').slice(0, 2).map((o) => lowerFirst(o.observation.replace(/\.$/, '')));
  let visualText;
  if (r.assessment_mode === 'text_only') visualText = 'No photo was analysed.';
  else if (visible.length) visualText = `The photo appears to show ${list(visible)}.`;
  else if (r.image_quality === 'good') visualText = `No warning signs are visible in the photo${observations.length ? ` (${clip(list(observations), 160)})` : ''}; this does not rule out conditions that cannot be seen.`;
  else visualText = `The photo is of ${r.image_quality === 'poor' ? 'poor' : 'limited'} quality, so the condition of the animal cannot be judged reliably from it.`;

  const reported = concernKeys(r.reporter_reported_symptoms).map(concernLabel);
  if (r.poisoning_evidence?.status && r.poisoning_evidence.status !== 'none') reported.push(r.poisoning_evidence.label);
  if (r.seizure_evidence?.status && r.seizure_evidence.status !== 'none') reported.push(`seizures (${r.seizure_evidence.status.replace(/_/g, ' ')})`);
  if (r.reporter_other_symptoms) reported.push(`other symptoms: "${clip(r.reporter_other_symptoms, 100)}"`);
  const reporterInfo = [...new Set(reported)];
  const reportText = String(r.reported_description ?? '').trim();
  const textClaims = activeLabels(r.reported_text_claims);
  const answered = Object.keys(r.reporter_reported_symptoms ?? {}).length;
  const reporterText = [
    reportText ? `Report text: "${clip(reportText, 160)}".` : '',
    textClaimSentence(r.reported_text_claims, (xs) => clip(list(xs), 200)),
    reporterInfo.length ? `The reporter's answers indicate: ${clip(list(reporterInfo), 260)}.`
      : answered ? 'The reporter\'s answers report no definite concern.' : 'The reporter has not answered the medical questions yet.',
  ].filter(Boolean).join(' ');

  const sev = r.severity;
  const top = [...new Set(r.severity_basis.filter((b) => b.severity === sev).map((b) => b.reason.replace(/^reporter: /, 'reported ')))];
  let why;
  if (top.length) why = `Severity is ${sev.toUpperCase()} because of: ${clip(top.join('; '), 260)} (backend safety rules).`;
  else if (sev === 'unclear') why = 'Severity is UNCLEAR: the available evidence is insufficient, contradictory or of poor quality.';
  else if (sev === 'low') why = 'Severity is LOW: the available evidence shows no warning signs or concerning symptoms.';
  else why = `Severity is ${sev.toUpperCase()} based on the assessed evidence.`;
  if (r.model_proposed_severity && r.model_proposed_severity !== sev) why += ` The model proposed ${r.model_proposed_severity}; the backend rules set the final value.`;

  const uncertainty = [];
  if (top.length && top.every((t) => /^photo appears to show/.test(t))) uncertainty.push('this severity rests only on the AI reading of the photo; confirm on site');
  if (top.length && top.every((t) => /^reporter text \(not visually confirmed\)/.test(t))) uncertainty.push('this severity rests on the reporter\'s description, which the photo does not confirm; confirm on site');
  if (r.text_follow_ups?.length) uncertainty.push(`ask the reporter: ${r.text_follow_ups.join(' ')}`);
  // Name the disagreement that exists: report text vs the reporter's own answers, or photo vs report.
  const textConflict = (r.reported_text_claims ?? []).some((c) => c.status === 'contradicted_by_answer');
  const otherConflicts = r.evidence_conflicts.filter((c) => !c.startsWith('The report text mentions')).length > 0
    || r.evidence_comparison.some((c) => c.image_shows === 'possibly_conflicting');
  if (otherConflicts) uncertainty.push('the photo and the report do not fully agree');
  if (textConflict) uncertainty.push('the report text and the reporter\'s answers disagree (the answers are used)');
  if (r.follow_up_questions?.length) uncertainty.push('follow-up answers are still missing');
  if (r.assessment_mode !== 'text_only' && r.image_quality !== 'good') uncertainty.push('photo quality is limited');
  if (r.confidence_score < 0.6) uncertainty.push('model confidence is low');
  const unknownParams = Object.entries(r.evidence_parameters ?? {}).filter(([, v]) => v.status === 'unknown').map(([k]) => k.replace(/_/g, ' '));
  if (unknownParams.length) uncertainty.push(`unknown: ${clip(unknownParams.join(', '), 140)}`);
  const uncertaintyText = uncertainty.length ? `Uncertainty: ${list(uncertainty)}.` : '';

  const rescue = r.rescue_requirement === 'yes' && ['low', 'medium'].includes(sev) ? ' Rescue is still needed for welfare or safety reasons, independent of medical severity.' : '';
  const urgencyText = `${URGENCY_TEXT[r.urgency_level] ?? ''}${rescue}`;
  return {
    label: 'AI INSIGHT',
    text: [visualText, reporterText, why, uncertaintyText, urgencyText].filter(Boolean).join(' '),
    visible_findings: visible, reporter_information: reporterInfo, reported_text: textClaims, severity: sev, severity_reasons: top,
    uncertainty, recommended_urgency: r.urgency_level, generated_by: 'rules_from_validated_evidence', model_calls: 0,
    note: 'AI-generated, provisional: not a veterinary diagnosis.',
  };
}
