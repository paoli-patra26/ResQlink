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
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { isAgent, isOperator } from '../lib/actor.js';
import { parse, uuid } from '../lib/validate.js';
import {
  ANSWER_OPTIONS, MEDICAL_QUESTIONS, OTHER_SYMPTOMS_QUESTION, ReportedSymptomsSchema, SITUATION_QUESTION, WELFARE_STATUSES,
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

/** Pure: which stage and which questions come next, given the reporter's answers and the latest AI output. */
export function nextAssessmentStep(answers = {}, assessmentOutput = null, { aiStatus = assessmentOutput ? 'available' : 'pending' } = {}) {
  const healthy = appearsHealthy(assessmentOutput);
  const situationPending = !answered(answers, 'welfare_status');
  const medicalPending = MEDICAL_QUESTIONS.filter((q) => !answered(answers, q.key) && (!q.askIf || q.askIf(answers)));
  const situation = situationPending ? [{ ...SITUATION_QUESTION, type: 'single_choice' }] : [];
  const medical = medicalPending.map((q) => ({ key: q.key, text: q.text, type: 'single_choice', options: ANSWER_OPTIONS }));
  if (medical.length && !answered(answers, 'other_symptoms')) medical.push({ ...OTHER_SYMPTOMS_QUESTION, optional: true });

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
    async saveAnswers(id, patch) {
      const { error } = await client().from('incidents').update(patch).eq('id', id);
      if (error) throw new Error(`Could not save answers: ${error.code ?? 'db error'}`);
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
  return { incident_id: incidentId, ...nextAssessmentStep(inc.reported_symptoms ?? {}, output, { aiStatus }), answers: inc.reported_symptoms ?? {} };
}

export const answersSchema = z.object({ answers: ReportedSymptomsSchema }).strict();

export async function submitAnswers(actor, incidentId, input) {
  parse(uuid, incidentId);
  const v = parse(answersSchema, input);
  if (!Object.keys(v.answers).length) throw badRequest('No answers given');
  const inc = await deps.repo.incident(incidentId);
  if (!inc) throw notFound('Incident not found');
  requireReporterOrOperator(actor, inc);
  if (v.answers.welfare_status && !WELFARE_STATUSES.includes(v.answers.welfare_status)) throw badRequest('Invalid welfare_status');

  const before = inc.reported_symptoms ?? {};
  const merged = { ...before, ...v.answers };
  const changed = Object.keys(v.answers).filter((k) => before[k] !== v.answers[k]);
  const updatedInc = { ...inc, reported_symptoms: merged };
  const completeness = assessCompleteness(updatedInc);
  await deps.repo.saveAnswers(incidentId, { reported_symptoms: merged, ...completeness });
  Object.assign(updatedInc, completeness);
  await deps.audit(actor, 'incident.answers', 'incident', incidentId, { changed }).catch(() => {});

  // Re-evaluate: deterministic rules on the stored validated AI output (no AI call); otherwise queue the AI.
  let reevaluation = { mode: 'none' };
  if (changed.length) {
    const last = await deps.repo.latestCompleted(incidentId);
    const raw = last?.output?.model_raw;
    if (raw) {
      const images = (last.output.analysed_media_ids ?? []).map((id) => ({ media_id: id }));
      const final = finalizeAssessment(raw, updatedInc, { images, modelId: last.model, responseModel: last.output.response_model });
      final.derived_from_assessment_id = last.id;
      final.reevaluation_reason = `reporter answered: ${changed.join(', ')}`;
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
      await deps.afterAssessment(incidentId, { status: 'completed', severity: final.severity, assessmentId: id }).catch(() => {});
      reevaluation = { mode: 'rules_only', assessment_id: id, derived_from_assessment_id: last.id, severity: final.severity, welfare_status: final.welfare_status, ai_calls: 0 };
    } else {
      const q = await deps.queueAssessment(incidentId, actor).catch(() => ({ status: 'not_queued' }));
      reevaluation = { mode: 'ai_queued', status: q.status };
    }
  }
  const next = nextAssessmentStep(merged, null);
  return { incident_id: incidentId, saved: Object.keys(v.answers), changed, reevaluation, next: await getNextQuestionsSafe(actor, incidentId, next) };
}

async function getNextQuestionsSafe(actor, incidentId, fallback) {
  try { return await getNextQuestions(actor, incidentId); } catch { return fallback; }
}
