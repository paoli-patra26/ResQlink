/**
 * Two-stage reporter assessment (backend side; the UI is built by the frontend team).
 *
 *   Stage 1 — situation:  "What is the situation with this animal?" → welfare_status (abandoned | lost | community_animal | unknown).
 *                         Asked FIRST when the photo shows no visible warning sign ("appears healthy"); otherwise after stage 2.
 *   Stage 2 — medical:    yes / no / not sure questions about eating, drinking, mobility, weakness, vomiting/diarrhoea,
 *                         breathing, wounds/discharge, seizures, vet examination, plus optional free text.
 *                         Conditional follow-ups: "Can it stand up at all?" (if not walking normally) and
 *                         "Is its condition getting worse?" (if any concern).
 *   Already-answered questions are never asked again. "Not sure" counts as answered (uncertainty is kept, not guessed).
 *
 * Submitting answers stores them in incidents.reported_symptoms (jsonb) and RE-EVALUATES the deterministic rules on the
 * stored, validated AI output (model_raw) — no new AI call. The original AI assessment row is never changed; the
 * re-evaluation is a new ai_assessments row (provider "rules", derived_from_assessment_id). If no stored AI output
 * exists yet, the normal AI assessment is queued instead (it reads the new answers).
 */
import { z } from 'zod';
import { db } from '../supabase.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isAgent, isOperator } from '../lib/actor.js';
import { parse, uuid } from '../lib/validate.js';
import {
  ANSWER_OPTIONS, MEDICAL_QUESTIONS, OTHER_SYMPTOMS_QUESTION, POISON_SUBSTANCE_QUESTION, QUESTION_META_BY_KEY, ReportedSymptomsSchema, SITUATION_QUESTION, WELFARE_STATUSES,
  answersOnly, answersRevision,
} from '../lib/symptoms.js';
import { assessCompleteness, getIncidentRow } from './incidents.js';
import { finalizeAssessment } from '../agent/vision/finalize.js';
import { legacyUrgencyLevel, VISUAL_FLAG_KEYS } from '../agent/vision/schema.js';

const answered = (a, k) => a[k] !== undefined && a[k] !== null && a[k] !== '';

/** Does the latest completed assessment show the animal without any visible warning sign? */
export function appearsHealthy(assessmentOutput) {
  const o = assessmentOutput;
  if (!o || o.assessment_mode !== 'image_and_text') return false;
  const flags = o.visual_red_flags ?? {};
  return VISUAL_FLAG_KEYS.every((k) => flags[k] !== 'present') && ['good', 'limited'].includes(o.image_quality);
}

function alreadyVisuallyConfirmed(key, assessmentOutput) {
  const flags = assessmentOutput?.visual_red_flags ?? {};
  if (key === 'wounds_bleeding_swelling_discharge') {
    return ['heavy_bleeding', 'visible_bleeding', 'open_wound'].some((f) => flags[f] === 'present');
  }
  if (key === 'can_stand_independently') {
    return flags.unable_to_stand === 'present';
  }
  return false;
}

function formatQuestion(q, type = 'single_choice') {
  const options = q.options ?? (type === 'single_choice'
    ? (q.allowNotApplicable ? [...ANSWER_OPTIONS, { value: 'not_applicable', label: 'Not applicable' }] : ANSWER_OPTIONS)
    : undefined);
  return {
    key: q.key,
    question_id: q.key,
    text: q.text,
    question_text: q.text,
    parameter_id: q.parameter_id ?? QUESTION_META_BY_KEY[q.key]?.parameter_id ?? q.key,
    type,
    answer_type: type,
    why_this_information_is_needed: q.why_needed ?? QUESTION_META_BY_KEY[q.key]?.why_needed ?? null,
    ...(options ? { options } : {}),
    ...(q.max_length ? { max_length: q.max_length } : {}),
    ...(q.optional ? { optional: true } : {}),
  };
}

/** Pure: which stage and which questions come next, given the reporter's answers and the latest AI output. */
export function nextAssessmentStep(answers = {}, assessmentOutput = null, { aiStatus = assessmentOutput ? 'available' : 'pending' } = {}) {
  const healthy = appearsHealthy(assessmentOutput);
  const situationPending = !answered(answers, 'welfare_status');
  const medicalPending = MEDICAL_QUESTIONS.filter(
    (q) => !answered(answers, q.key) && (!q.askIf || q.askIf(answers)) && !alreadyVisuallyConfirmed(q.key, assessmentOutput),
  );
  const situation = situationPending ? [formatQuestion(SITUATION_QUESTION, 'single_choice')] : [];
  const medical = medicalPending.map((q) => formatQuestion(q, 'single_choice'));
  if (POISON_SUBSTANCE_QUESTION.askIf(answers) && !answered(answers, 'poison_substance')) {
    const { askIf, ...q } = POISON_SUBSTANCE_QUESTION;
    medical.push(formatQuestion({ ...q, optional: true }, 'text'));
  }
  if (medical.length && !answered(answers, 'other_symptoms')) {
    medical.push(formatQuestion({ ...OTHER_SYMPTOMS_QUESTION, optional: true }, 'text'));
  }

  // Healthy-looking animal: understand the situation first. Visible warning signs (or AI pending): medical first.
  const order = healthy ? ['situation', 'medical'] : ['medical', 'situation'];
  const stages = { situation, medical };
  const stage = order.find((s) => stages[s].length) ?? 'complete';
  return {
    stage,
    questions: stage === 'complete' ? [] : stages[stage],
    remaining_stages: order.filter((s) => s !== stage && stages[s].length),
    appears_healthy: healthy,
    ai_status: aiStatus,
    note: 'Never ask the reporter to approach, touch or move an injured animal. "Not sure / unable to observe" is always a valid answer.',
  };
}

// ---------------------------------------------------------------------------
// Persistence (swappable for tests)
// ---------------------------------------------------------------------------
export function createQuestionsRepo(client = () => db()) {
  return {
    incident: (id) => getIncidentRow(id),
    async latestAssessment(id) {
      const { data } = await client().from('ai_assessments').select('id, status, model, provider, output, images_analysed, assessment_mode')
        .eq('incident_id', id).order('created_at', { ascending: false }).limit(1);
      return data?.[0] ?? null;
    },
    async latestCompleted(id) {
      const { data } = await client().from('ai_assessments').select('id, status, model, provider, output, images_analysed')
        .eq('incident_id', id).in('status', ['completed', 'succeeded']).order('created_at', { ascending: false }).limit(1);
      return data?.[0] ?? null;
    },
    /**
     * Optimistic concurrency: write only if the stored answers are still at `expectedRev` (missing _rev = 0).
     * Returns true if written, false if someone else changed the answers in the meantime.
     */
    async saveAnswersIfRevision(id, expectedRev, patch) {
      let q = client().from('incidents').update(patch).eq('id', id);
      q = expectedRev === 0 ? q.or('reported_symptoms->_rev.is.null,reported_symptoms->>_rev.eq.0') : q.eq('reported_symptoms->>_rev', String(expectedRev));
      const { data, error } = await q.select('id');
      if (error) throw new Error(`Could not save answers: ${error.code ?? 'db error'}`);
      return (data?.length ?? 0) > 0;
    },
    async insertDerived(row) {
      const { data, error } = await client().from('ai_assessments').insert(row).select('id').single();
      if (error) throw new Error(`Could not save re-evaluation: ${error.code ?? 'db error'}`);
      return data.id;
    },
  };
}

let deps = {
  repo: createQuestionsRepo(),
  audit,
  // Lazy imports avoid a module cycle (workflow ↔ incidents).
  queueAssessment: async (...args) => (await import('../agent/workflow.js')).queueAssessment(...args),
  afterAssessment: async (...args) => (await import('./triage.js')).applyAiOutcome(...args),
};
export function setQuestionDepsForTests(patch) { deps = { ...deps, ...patch }; }

function requireReporterOrOperator(actor, inc) {
  if (isAgent(actor)) throw forbidden('Not available to the AI agent');
  if (!(actor?.userId && inc.reporter_id === actor.userId) && !isOperator(actor)) {
    throw forbidden('Only the reporter of this incident (or a verified rescuer/admin) can answer its questions');
  }
}

export async function getNextQuestions(actor, incidentId) {
  parse(uuid, incidentId);
  const inc = await deps.repo.incident(incidentId);
  requireReporterOrOperator(actor, inc);
  const latest = await deps.repo.latestAssessment(incidentId);
  const aiStatus = !latest ? 'pending' : ['pending', 'processing'].includes(latest.status) ? 'pending'
    : ['completed', 'succeeded'].includes(latest.status) ? 'available' : 'unavailable';
  const output = ['completed', 'succeeded'].includes(latest?.status) ? latest.output : null;
  const stored = inc.reported_symptoms ?? {};
  const cleanAnswers = answersOnly(stored);
  const meta = stored._answer_meta ?? {};
  const answerRecords = Object.entries(cleanAnswers).map(([k, val]) => (
    meta[k] ?? {
      report_id: incidentId,
      question_id: k,
      parameter_id: QUESTION_META_BY_KEY[k]?.parameter_id ?? k,
      answer: val,
      answered_at: null,
      source: 'reporter',
    }
  ));
  return {
    incident_id: incidentId,
    ...nextAssessmentStep(cleanAnswers, output, { aiStatus }),
    answers: cleanAnswers,
    answer_records: answerRecords,
    answers_revision: answersRevision(stored),
  };
}

// expected_revision (optional): the answers_revision the client saw. If the answers changed since then → 409.
export const answersSchema = z.object({ answers: ReportedSymptomsSchema, expected_revision: z.number().int().min(0).optional() }).strict();

const isDefinite = (k, val) => val !== undefined && val !== null && val !== '' && !(val === 'unsure' && k !== 'welfare_status') && !(k === 'welfare_status' && val === 'unknown');

/**
 * Merge submitted answers into the stored ones (pure). Policy (answers are never lost):
 *  - new keys are added; "not sure" may be refined to yes/no;
 *  - a definite answer is never replaced by "not sure" / empty;
 *  - changing a definite answer: verified rescuers/admins only, recorded in _corrections (old → new, who, when);
 *    a reporter's attempt is returned in not_changed and not applied;
 *  - identical values are no-ops.
 */
export function mergeAnswers(before, submitted, actor, now = new Date().toISOString(), incidentId = null) {
  const merged = { ...before };
  const answerMeta = { ...(before._answer_meta ?? {}) };
  const changed = [];
  const notChanged = [];
  const corrections = [];
  const source = isOperator(actor) ? (actor.role || 'rescuer') : 'reporter';
  for (const [k, val] of Object.entries(submitted)) {
    const old = before[k];
    if (old === val) continue;
    if (isDefinite(k, old)) {
      if (!isDefinite(k, val)) { notChanged.push({ key: k, kept: old, submitted: val, reason: 'a definite answer is never replaced by "not sure"' }); continue; }
      if (!isOperator(actor)) { notChanged.push({ key: k, kept: old, submitted: val, reason: 'already answered; a rescuer or admin can correct it' }); continue; }
      corrections.push({ key: k, from: old, to: val, by: actor.userId ?? null, role: actor.role ?? null, at: now });
    }
    merged[k] = val;
    answerMeta[k] = {
      report_id: incidentId,
      question_id: k,
      parameter_id: QUESTION_META_BY_KEY[k]?.parameter_id ?? k,
      answer: val,
      answered_at: now,
      source,
    };
    changed.push(k);
  }
  if (changed.length) {
    merged._rev = answersRevision(before) + 1;
    merged._answer_meta = answerMeta;
    if (corrections.length) merged._corrections = [...(before._corrections ?? []), ...corrections].slice(-100);
  }
  return { merged, changed, notChanged, corrections };
}

/** Keys that another writer changed between `seen` and `now` to a definite value different from what we submit. */
function conflictingKeys(seen, now, submitted) {
  return Object.keys(submitted).filter((k) => now[k] !== seen[k] && isDefinite(k, now[k]) && now[k] !== submitted[k]);
}

export async function submitAnswers(actor, incidentId, input) {
  parse(uuid, incidentId);
  const v = parse(answersSchema, input);
  if (!Object.keys(v.answers).length) throw badRequest('No answers given');
  const inc = await deps.repo.incident(incidentId);
  if (!inc) throw notFound('Incident not found');
  requireReporterOrOperator(actor, inc);
  if (v.answers.welfare_status && !WELFARE_STATUSES.includes(v.answers.welfare_status)) throw badRequest('Invalid welfare_status');

  if (['Rescued', 'Closed'].includes(inc.rescue_status)) throw conflict(`Incident is ${inc.rescue_status}; answers can no longer be changed`);

  // Optimistic concurrency (no migration): the answers carry a revision (_rev) inside the jsonb. A write only succeeds
  // if the revision is unchanged since it was read. On a lost race we re-read once: identical answers become a no-op,
  // non-overlapping answers are merged, and a DIFFERENT definite answer written meanwhile → 409 (never overwritten).
  let current = inc.reported_symptoms ?? {};
  if (v.expected_revision !== undefined && v.expected_revision !== answersRevision(current)) {
    const keys = conflictingKeys({}, answersOnly(current), v.answers);
    const err = conflict(`The answers were changed (revision ${answersRevision(current)}, you saw ${v.expected_revision}). Reload the questions and try again.`);
    err.details = { current_revision: answersRevision(current), conflicting_keys: keys, current_answers: answersOnly(current) };
    throw err;
  }
  let result;
  let updatedInc;
  for (let attempt = 0; attempt < 2; attempt++) {
    result = mergeAnswers(current, v.answers, actor, new Date().toISOString(), incidentId);
    updatedInc = { ...inc, reported_symptoms: result.merged };
    const completeness = assessCompleteness(updatedInc);
    Object.assign(updatedInc, completeness);
    if (!result.changed.length) break;
    // Only the answers are written. Completeness depends on location/description fields that other endpoints may be
    // changing concurrently, so it is not rewritten here from a possibly stale read.
    if (await deps.repo.saveAnswersIfRevision(incidentId, answersRevision(current), { reported_symptoms: result.merged })) break;
    // Lost the race: someone else saved answers after we read them.
    const fresh = (await deps.repo.incident(incidentId)).reported_symptoms ?? {};
    const clash = conflictingKeys(current, fresh, v.answers);
    // A client that sent expected_revision asked for strict checking: never auto-merge onto a newer revision.
    if (clash.length || attempt === 1 || v.expected_revision !== undefined) {
      const err = conflict('These answers were changed by someone else at the same time. Nothing was overwritten; reload and review.');
      err.details = { current_revision: answersRevision(fresh), conflicting_keys: clash, current_answers: answersOnly(fresh) };
      throw err;
    }
    current = fresh;
  }
  const { changed, notChanged, corrections } = result;
  const merged = result.merged;
  if (changed.length) await deps.audit(actor, 'incident.answers', 'incident', incidentId, { changed, corrections, not_changed: notChanged.map((x) => x.key) }).catch(() => {});

  // Re-evaluate: deterministic rules on the stored validated AI output (no AI call); otherwise queue the AI.
  let reevaluation = { mode: 'none' };
  const myRev = answersRevision(merged);
  // If a newer answer revision was saved meanwhile, its writer re-evaluates (it merged on top of ours). Skipping here
  // avoids inserting an older re-evaluation after the newer one.
  const latestRev = changed.length ? answersRevision((await deps.repo.incident(incidentId).catch(() => null))?.reported_symptoms ?? {}) : myRev;
  if (changed.length && latestRev > myRev) {
    reevaluation = { mode: 'superseded', answers_revision: myRev, latest_revision: latestRev, ai_calls: 0 };
  } else if (changed.length) {
    const last = await deps.repo.latestCompleted(incidentId);
    const raw = last?.output?.model_raw;
    if (raw) {
      const images = (last.output.analysed_media_ids ?? []).map((id) => ({ media_id: id }));
      const final = finalizeAssessment(raw, updatedInc, { images, modelId: last.model, responseModel: last.output.response_model });
      final.derived_from_assessment_id = last.id;
      final.reevaluation_reason = `reporter answered: ${changed.join(', ')}`;
      final.answers_revision = myRev;
      const id = await deps.repo.insertDerived({
        incident_id: incidentId, status: 'completed', provider: 'rules', model: last.model,
        severity: final.severity, urgency: final.urgency_level, urgency_level: legacyUrgencyLevel(final.severity),
        medical_attention: final.medical_attention, urgency_reason: final.urgency_reason, confidence: final.confidence_score,
        requires_human_review: final.requires_human_review, recommended_help_types: final.recommended_assistance,
        missing_information: final.missing_information, rescuer_summary: final.incident_summary,
        assessment_mode: final.assessment_mode, images_analysed: final.images_analysed, attempts: [], output: final,
        coordination_status: 'skipped', coordination_summary: 'Re-evaluation of reporter answers (no new AI call; coordination unchanged).',
        completed_at: new Date().toISOString(),
      });
      await deps.afterAssessment(incidentId, { status: 'completed', severity: final.severity, assessmentId: id, reason: 'Rules re-evaluation after reporter answers (no AI call)' }).catch(() => {});
      reevaluation = { mode: 'rules_only', assessment_id: id, derived_from_assessment_id: last.id, severity: final.severity, welfare_status: final.welfare_status, influenced_by: changed, ai_calls: 0 };
    } else {
      const q = await deps.queueAssessment(incidentId, actor).catch(() => ({ status: 'not_queued' }));
      reevaluation = { mode: 'ai_queued', status: q.status };
    }
  }
  const next = nextAssessmentStep(answersOnly(merged), null);
  return {
    incident_id: incidentId, saved: changed, changed, not_changed: notChanged, corrections,
    answers_revision: answersRevision(merged), reevaluation, next: await getNextQuestionsSafe(actor, incidentId, next),
  };
}

async function getNextQuestionsSafe(actor, incidentId, fallback) {
  try { return await getNextQuestions(actor, incidentId); } catch { return fallback; }
}
