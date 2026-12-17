/**
 * Human-in-the-loop triage: rescuer second opinions + operational priority.
 *
 * Kept SEPARATE (never overwritten):
 *   incidents (original report)  ·  ai_assessments (AI result, visual observations)  ·  rescuer_reviews (each opinion)
 *   incidents.operational_priority (current working priority)  ·  incident_priority_events (every change)
 *
 * Priority rules (hackathon scope):
 *   - Starts from the AI's severity (after the code-level floors). AI re-runs may only RAISE it.
 *   - Any verified rescuer can RAISE it immediately with a review (escalation). Equal = agreement, no change.
 *   - A review that is LOWER is stored but NOT applied ("downgrade_requires_admin"): nobody downgrades silently.
 *   - "unclear" stays "unclear" and sets needs_urgent_review; it is never auto-converted to high. A rescuer's
 *     medium/high/critical replaces "unclear"; "low" on an unclear case is not applied (admin decision).
 *   - Admins (MFA) can set any priority with a reason (the admin-confirmed severity).
 *   - Becoming critical sends one escalation alert to every eligible rescuer.
 *   - The AI agent can never submit reviews or set priority (and still cannot verify, accept, rescue or close).
 */
import { z } from 'zod';
import { db } from '../supabase.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isAdmin, isAgent, isOperator } from '../lib/actor.js';
import { parse, text, uuid } from '../lib/validate.js';
import { safeBroadcast } from './alerts.js';

export const PRIORITIES = ['critical', 'high', 'medium', 'low', 'unclear'];
export const URGENCIES = ['immediate', 'urgent', 'routine', 'uncertain'];
export const OPINIONS = ['agree', 'underestimated', 'overestimated', 'cannot_determine'];
const RANK = { low: 1, medium: 2, high: 3, critical: 4 };

// ---------------------------------------------------------------------------
// Pure decision rules (unit-tested)
// ---------------------------------------------------------------------------
/** Rescuer review → { apply, to, outcome, needsUrgentReview } */
export function decideFromReview(current, reviewSeverity) {
  if (reviewSeverity === 'unclear') {
    return { apply: false, outcome: 'urgent_review_requested', needsUrgentReview: true };
  }
  if (current == null) return { apply: true, to: reviewSeverity, outcome: 'set', needsUrgentReview: false };
  if (current === 'unclear') {
    return reviewSeverity === 'low'
      ? { apply: false, outcome: 'downgrade_requires_admin' }
      : { apply: true, to: reviewSeverity, outcome: 'escalated', needsUrgentReview: false };
  }
  if (RANK[reviewSeverity] > RANK[current]) return { apply: true, to: reviewSeverity, outcome: 'escalated' };
  if (RANK[reviewSeverity] === RANK[current]) return { apply: false, outcome: 'agreed' };
  return { apply: false, outcome: 'downgrade_requires_admin' };
}

/** AI assessment → { apply, to, needsUrgentReview } (AI may set an empty priority or raise; never lower). */
export function decideFromAi(current, aiSeverity) {
  if (current == null) return { apply: true, to: aiSeverity, needsUrgentReview: aiSeverity === 'unclear' };
  if (aiSeverity === 'unclear') return { apply: false, needsUrgentReview: current === 'unclear' ? true : undefined };
  // Same rule as rescuers: 'low' on an unclear case is a human decision, never an automatic downgrade.
  if (current === 'unclear' && aiSeverity === 'low') return { apply: false, needsUrgentReview: true };
  if (current === 'unclear' || RANK[aiSeverity] > RANK[current]) return { apply: true, to: aiSeverity, needsUrgentReview: false };
  return { apply: false };
}

// ---------------------------------------------------------------------------
// Persistence (swappable for tests)
// ---------------------------------------------------------------------------
export function createTriageRepo(client = () => db()) {
  return {
    async incident(id) {
      const { data, error } = await client().from('incidents')
        .select('id, reporter_id, operational_priority, operational_priority_source, operational_priority_updated_at, needs_urgent_review')
        .eq('id', id).maybeSingle();
      if (error) throw new Error(`Could not load incident priority: ${error.code ?? 'db error'}`);
      return data;
    },
    /** Optimistic update: only if the priority is still `expected`. Returns true if it changed. */
    async setPriority(id, expected, patch) {
      let q = client().from('incidents').update(patch).eq('id', id);
      q = expected == null ? q.is('operational_priority', null) : q.eq('operational_priority', expected);
      const { data, error } = await q.select('id');
      if (error) throw new Error(`Could not update priority: ${error.code ?? 'db error'}`);
      return (data?.length ?? 0) > 0;
    },
    async setNeedsUrgentReview(id, value) {
      const { error } = await client().from('incidents').update({ needs_urgent_review: value }).eq('id', id);
      if (error) throw new Error('Could not update review flag');
    },
    async insertEvent(ev) {
      const { error } = await client().from('incident_priority_events').insert(ev);
      if (error) throw new Error(`Could not record priority change: ${error.code ?? 'db error'}`);
    },
    async events(id) {
      const { data } = await client().from('incident_priority_events')
        .select('id, from_priority, to_priority, source, actor_id, rescuer_review_id, ai_assessment_id, reason, created_at')
        .eq('incident_id', id).order('created_at');
      return data ?? [];
    },
    async insertReview(row) {
      const { data, error } = await client().from('rescuer_reviews').insert(row).select('*').single();
      if (error) throw new Error(`Could not save review: ${error.code ?? 'db error'}`);
      return data;
    },
    async reviews(id) {
      const { data } = await client().from('rescuer_reviews')
        .select('id, incident_id, ai_assessment_id, reviewer_user_id, rescuer_id, severity, urgency, opinion, explanation, created_at')
        .eq('incident_id', id).order('created_at');
      return data ?? [];
    },
    async latestCompletedAssessmentId(id) {
      const { data } = await client().from('ai_assessments').select('id')
        .eq('incident_id', id).in('status', ['completed', 'succeeded']).order('created_at', { ascending: false }).limit(1);
      return data?.[0]?.id ?? null;
    },
  };
}

let deps = { repo: createTriageRepo(), broadcast: safeBroadcast, audit, now: () => new Date().toISOString() };
export function setTriageDepsForTests(patch) { deps = { ...deps, ...patch }; }

/** Apply one priority change (optimistic, recorded, escalation alert on → critical). Retries once on a race. */
async function changePriority(incidentId, decide, { source, actorId = null, reviewId = null, aiAssessmentId = null, reason = null }) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const inc = await deps.repo.incident(incidentId);
    if (!inc) throw notFound('Incident not found');
    const d = decide(inc.operational_priority);
    if (!d.apply) {
      if (d.needsUrgentReview !== undefined && d.needsUrgentReview !== inc.needs_urgent_review) await deps.repo.setNeedsUrgentReview(incidentId, d.needsUrgentReview);
      return { changed: false, from: inc.operational_priority, to: inc.operational_priority, ...d };
    }
    const patch = {
      operational_priority: d.to, operational_priority_source: source, operational_priority_updated_at: deps.now(),
      needs_urgent_review: d.needsUrgentReview ?? (d.to === 'unclear' ? true : inc.needs_urgent_review && source === 'ai'),
    };
    if (!(await deps.repo.setPriority(incidentId, inc.operational_priority, patch))) continue; // changed meanwhile: re-decide
    await deps.repo.insertEvent({
      incident_id: incidentId, from_priority: inc.operational_priority, to_priority: d.to, source,
      actor_id: actorId, rescuer_review_id: reviewId, ai_assessment_id: aiAssessmentId, reason,
    });
    if (d.to === 'critical' && inc.operational_priority !== 'critical') await deps.broadcast(incidentId, { kind: 'escalation' });
    return { changed: true, from: inc.operational_priority, to: d.to, ...d };
  }
  throw conflict('Priority was changed by someone else; reload and try again');
}

// ---------------------------------------------------------------------------
// Called by the AI workflow after an assessment ends (never throws into it)
// ---------------------------------------------------------------------------
export async function applyAiOutcome(incidentId, { status, severity = null, assessmentId = null, reason = null }) {
  try {
    if (status === 'completed') {
      await changePriority(incidentId, (cur) => decideFromAi(cur, severity), {
        source: 'ai', aiAssessmentId: assessmentId, reason: reason ?? `AI provisional severity ${severity}`,
      });
    } else {
      // AI failed / unavailable: a human must look at it.
      await deps.repo.setNeedsUrgentReview(incidentId, true);
    }
  } catch (e) {
    console.error('[triage] could not apply AI outcome:', e.message);
  }
  return deps.broadcast(incidentId, { kind: 'new' });
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
export const reviewSchema = z.object({
  severity: z.enum(PRIORITIES),
  urgency: z.enum(URGENCIES),
  opinion: z.enum(OPINIONS),
  explanation: text(2000).pipe(z.string().min(10, 'Please explain your assessment (at least 10 characters)')),
});

function requireReviewer(actor) {
  if (isAgent(actor)) throw forbidden('The AI agent cannot submit rescuer reviews');
  if (!isOperator(actor)) throw forbidden('Only verified rescuers (or admins) can review incidents');
}

export async function submitReview(actor, incidentId, input) {
  requireReviewer(actor);
  parse(uuid, incidentId);
  const v = parse(reviewSchema, input);
  const inc = await deps.repo.incident(incidentId);
  if (!inc) throw notFound('Incident not found');
  if (inc.reporter_id && inc.reporter_id === actor.userId) throw forbidden('You cannot give a second opinion on your own report');
  const review = await deps.repo.insertReview({
    incident_id: incidentId, ai_assessment_id: await deps.repo.latestCompletedAssessmentId(incidentId),
    reviewer_user_id: actor.userId, rescuer_id: actor.rescuer?.id ?? null, ...v,
  });
  const result = await changePriority(incidentId, (cur) => decideFromReview(cur, v.severity), {
    source: 'rescuer', actorId: actor.userId, reviewId: review.id, reason: `Rescuer review: ${v.opinion}`,
  });
  await deps.audit(actor, 'incident.review', 'incident', incidentId, { review_id: review.id, severity: v.severity, outcome: result.outcome }).catch(() => {});
  return {
    review: presentReview(review),
    priority: { from: result.from, to: result.to, changed: result.changed, outcome: result.outcome },
    message: {
      escalated: 'Priority raised.', set: 'Priority set.', agreed: 'Your opinion matches the current priority.',
      downgrade_requires_admin: 'Your lower assessment was recorded. Lowering the priority needs an administrator.',
      urgent_review_requested: 'Recorded as "unclear"; the incident is marked for urgent human review.',
    }[result.outcome],
  };
}

const presentReview = (r) => ({
  id: r.id, incident_id: r.incident_id, ai_assessment_id: r.ai_assessment_id, reviewer_user_id: r.reviewer_user_id,
  rescuer_id: r.rescuer_id, severity: r.severity, urgency: r.urgency, opinion: r.opinion, explanation: r.explanation, created_at: r.created_at,
});

/** Blind reviews: a rescuer sees other opinions only after submitting their own (admins always). */
export async function listReviews(actor, incidentId) {
  requireReviewer(actor);
  parse(uuid, incidentId);
  const all = await deps.repo.reviews(incidentId);
  const submitted = all.some((r) => r.reviewer_user_id === actor.userId);
  if (!isAdmin(actor) && !submitted) {
    return { data: [], hidden_count: all.length, note: 'Submit your own review to see other rescuers\' opinions.' };
  }
  return { data: all.map(presentReview), hidden_count: 0 };
}

export async function getPriority(actor, incidentId) {
  requireReviewer(actor);
  parse(uuid, incidentId);
  const inc = await deps.repo.incident(incidentId);
  if (!inc) throw notFound('Incident not found');
  return {
    incident_id: incidentId,
    operational_priority: inc.operational_priority, source: inc.operational_priority_source,
    updated_at: inc.operational_priority_updated_at, needs_urgent_review: inc.needs_urgent_review,
    note: 'Working priority for coordination. The AI severity stays in ai_assessments; rescuer opinions in reviews.',
    history: await deps.repo.events(incidentId),
  };
}

export const adminPrioritySchema = z.object({ priority: z.enum(PRIORITIES), reason: text(1000).pipe(z.string().min(5)) });

/** Admin-confirmed priority (any direction, recorded with the reason). */
export async function adminSetPriority(actor, incidentId, input) {
  if (isAgent(actor) || !isAdmin(actor)) throw forbidden('Only administrators can set the priority directly');
  parse(uuid, incidentId);
  const v = parse(adminPrioritySchema, input);
  const result = await changePriority(incidentId, (cur) => (cur === v.priority
    ? { apply: false, outcome: 'unchanged', needsUrgentReview: v.priority === 'unclear' }
    : { apply: true, to: v.priority, outcome: 'admin_set', needsUrgentReview: v.priority === 'unclear' }), {
    source: 'admin', actorId: actor.userId, reason: v.reason,
  });
  await deps.audit(actor, 'incident.priority_admin', 'incident', incidentId, { from: result.from, to: result.to }).catch(() => {});
  return { from: result.from, to: result.to, changed: result.changed };
}

/** Rescuer alert preference. Only verified, active rescuers actually receive alerts. */
export async function setAlertOptIn(actor, input) {
  if (isAgent(actor)) throw forbidden('Not available to the AI agent');
  if (!actor?.rescuer) throw notFound('You do not have a rescuer profile');
  const v = parse(z.object({ incident_alerts_opt_in: z.boolean() }), input);
  const { data, error } = await db().from('rescuers').update({ incident_alerts_opt_in: v.incident_alerts_opt_in })
    .eq('id', actor.rescuer.id).eq('user_id', actor.userId).select('id, incident_alerts_opt_in, verification_status, is_active').maybeSingle();
  if (error || !data) throw badRequest('Could not update alert preference');
  await deps.audit(actor, 'rescuer.alerts_opt_in', 'rescuer', data.id, v).catch(() => {});
  return {
    ...data,
    will_receive_alerts: data.incident_alerts_opt_in && data.verification_status === 'Verified' && data.is_active,
  };
}
