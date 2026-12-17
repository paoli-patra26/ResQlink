import { z } from 'zod';
import { categoryLabel } from '../lib/categories.js';
import { db } from '../supabase.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { AppError, badRequest, conflict, forbidden, must, notFound } from '../lib/errors.js';
import { isAdmin, isAgent, isOperator, requireUser } from '../lib/actor.js';
import { optText, parse, uuid } from '../lib/validate.js';
import { findEligibleRescuers, SKILLS } from './rescuers.js';
import { getIncidentRow } from './incidents.js';

/** Help types (from the AI / a human) -> rescuer skills used for matching. */
export const HELP_TYPE_SKILLS = {
  medical_rescuer: ['medical_rescue', 'first_aid'],
  animal_rescuer: ['animal_rescue'],
  transport: ['transport'],
  feeder: ['feeding'],
  foster_support: ['fostering'],
  cruelty_response: ['cruelty_response'],
  lost_and_found: ['lost_and_found', 'animal_rescue'],
};
export const HELP_TYPES = [...Object.keys(HELP_TYPE_SKILLS), 'veterinary_clinic', 'shelter', 'community_support'];

export function skillsForHelpTypes(helpTypes = []) {
  return [...new Set(helpTypes.flatMap((h) => HELP_TYPE_SKILLS[h] ?? []))];
}

export const notifySchema = z.object({
  incident_id: uuid,
  help_types: z.array(z.enum(HELP_TYPES)).max(10).default([]),
  skills: z.array(z.enum(SKILLS)).max(SKILLS.length).optional(),
  radius_km: z.number().min(0.5).max(100).optional(),
  max_rescuers: z.number().int().min(1).max(20).optional(),
  message: optText(500),
});

/**
 * Finds eligible rescuers and creates real assignment offers + in-app notifications
 * (Supabase Realtime pushes them to the rescuer's open app). Returns exactly what was
 * written — never claims a notification that was not stored.
 *
 * Who may call: admins, verified rescuers, and the AI agent (capped, once per incident).
 */
export async function notifyEligibleRescuers(actor, input) {
  if (!isAgent(actor) && !isOperator(actor)) {
    throw forbidden('Only verified rescuers, administrators or the coordination agent can dispatch notifications');
  }
  const v = parse(notifySchema, input);
  const inc = await getIncidentRow(v.incident_id);
  if (['Rescued', 'Closed'].includes(inc.rescue_status)) throw conflict(`Incident is already ${inc.rescue_status}`);
  if (inc.latitude == null || inc.longitude == null) {
    return {
      notified: 0, offers_created: 0, results: [],
      reason: 'NO_COORDINATES',
      message: 'This incident has no coordinates, so a proximity search cannot be done. Ask the reporter for a landmark or pin, or coordinate manually.',
    };
  }
  const { count: accepted } = await db().from('rescue_assignments').select('id', { count: 'exact', head: true })
    .eq('incident_id', inc.id).eq('status', 'Accepted');
  if (accepted) throw conflict('A rescuer has already accepted this incident', 'ALREADY_ASSIGNED');

  if (isAgent(actor)) {
    const { count: prior } = await db().from('rescue_assignments').select('id', { count: 'exact', head: true })
      .eq('incident_id', inc.id).eq('offered_via', 'agent');
    if (prior) return { notified: 0, offers_created: 0, results: [], reason: 'ALREADY_DISPATCHED', message: 'The agent already dispatched offers for this incident; a human must widen the search.' };
  }

  const skills = v.skills ?? skillsForHelpTypes(v.help_types);
  const cap = Math.min(v.max_rescuers ?? config.maxNotifyPerIncident, config.maxNotifyPerIncident);
  const search = await findEligibleRescuers({ ...actor, role: actor.role === 'system' ? 'system' : actor.role }, {
    latitude: inc.latitude, longitude: inc.longitude, skills, radius_km: v.radius_km, limit: 20,
  });

  const { data: existing } = await db().from('rescue_assignments').select('rescuer_id').eq('incident_id', inc.id);
  const already = new Set((existing ?? []).map((e) => e.rescuer_id));
  const targets = search.results.filter((r) => r.user_id && !already.has(r.rescuer_id)).slice(0, cap);

  if (!targets.length) {
    await audit(actor, 'assignment.notify_none', 'incident', inc.id, { radii: search.radii_searched, skills });
    return {
      notified: 0, offers_created: 0, results: [], radius_km: search.radius_km, radii_searched: search.radii_searched,
      reason: search.results.length ? 'ALL_ALREADY_OFFERED' : 'NO_ELIGIBLE_RESCUERS',
      message: search.results.length
        ? 'Every eligible rescuer in range already has an offer for this incident.'
        : `No verified, available rescuers with matching skills within ${search.radius_km} km. Escalate to a human coordinator or widen the search.`,
    };
  }

  const expires = new Date(Date.now() + config.assignmentOfferMinutes * 60_000).toISOString();
  const offers = must(await db().from('rescue_assignments').insert(targets.map((t) => ({
    incident_id: inc.id, rescuer_id: t.rescuer_id, status: 'Offered', distance_km: t.distance_km,
    match_reason: `Skills: ${(t.skills ?? []).filter((s) => !skills.length || skills.includes(s)).join(', ') || 'general'}; ${t.distance_km} km away`,
    offered_by: actor.userId ?? null, offered_via: actor.channel === 'agent' ? 'agent' : actor.channel === 'mcp' ? 'mcp' : 'api',
    expires_at: expires,
  }))).select('id, rescuer_id'), 'Could not create assignment offers');

  const byRescuer = new Map(offers.map((o) => [o.rescuer_id, o.id]));
  const notes = must(await db().from('notifications').insert(targets.map((t) => ({
    recipient_id: t.user_id, type: 'rescue_request', incident_id: inc.id, assignment_id: byRescuer.get(t.rescuer_id),
    title: `Rescue request: ${categoryLabel(inc.category)}${inc.species ? ` (${inc.species})` : ''} — ${t.distance_km} km away`,
    body: [v.message, inc.area_locality ? `Near ${inc.area_locality}.` : null,
      inc.medical_attention_required === 'Yes' ? 'Medical attention reported.' : null,
      'Open ResQLink to accept or decline.'].filter(Boolean).join(' '),
  }))).select('id'), 'Could not store notifications');

  if (inc.rescue_status === 'Reported') {
    await db().from('incidents').update({ rescue_status: 'Under review' }).eq('id', inc.id).eq('rescue_status', 'Reported');
    await db().from('incident_status_history').insert({
      incident_id: inc.id, field: 'rescue_status', from_value: 'Reported', to_value: 'Under review',
      note: `Offers sent to ${targets.length} rescuer(s)`, actor_id: actor.userId ?? null, channel: actor.channel,
    });
  }
  await audit(actor, 'assignment.notify', 'incident', inc.id, { rescuers: targets.map((t) => t.rescuer_id), radius_km: search.radius_km, skills });
  return {
    notified: notes.length,
    offers_created: offers.length,
    delivery: 'in_app (stored in notifications table, pushed via Supabase Realtime)',
    radius_km: search.radius_km,
    radii_searched: search.radii_searched,
    expires_at: expires,
    results: targets.map((t) => ({ rescuer_id: t.rescuer_id, name: t.name, distance_km: t.distance_km, assignment_id: byRescuer.get(t.rescuer_id) })),
  };
}

/** Accept — concurrency-safe: the database function locks the incident row. */
export async function acceptAssignment(actor, assignmentId) {
  if (isAgent(actor)) throw forbidden('The AI agent cannot accept assignments on behalf of rescuers');
  requireUser(actor);
  parse(uuid, assignmentId);
  if (!actor.isVerifiedRescuer) throw forbidden('Only verified rescuers can accept assignments');
  const { data, error } = await db().rpc('accept_rescue_assignment', { p_assignment_id: assignmentId, p_user_id: actor.userId });
  if (error) {
    if (error.code === '23505') throw conflict('Another rescuer already accepted this case', 'ALREADY_ASSIGNED');
    must({ error }, 'Could not accept assignment');
  }
  if (!data.ok) {
    const status = { NOT_FOUND: 404, FORBIDDEN: 403 }[data.code] ?? 409;
    throw new AppError(status, data.code, data.message ?? 'Could not accept assignment');
  }
  const inc = await getIncidentRow(data.incident_id);
  if (inc.reporter_id) {
    await db().from('notifications').insert({
      recipient_id: inc.reporter_id, type: 'incident_update', incident_id: inc.id,
      title: 'A rescuer has accepted your report', body: `A verified rescuer accepted "${inc.title}".`,
    });
  }
  await audit(actor, 'assignment.accept', 'rescue_assignment', assignmentId, { incident_id: data.incident_id });
  return data;
}

/**
 * Verified rescuer accepts an available (released) incident or their own open offer.
 * Reuses accept_rescue_assignment so row locking and the partial unique index enforce first-accept-wins.
 */
export async function acceptIncident(actor, incidentId) {
  if (isAgent(actor)) throw forbidden('The AI agent cannot accept assignments on behalf of rescuers');
  requireUser(actor);
  parse(uuid, incidentId);
  if (!actor.isVerifiedRescuer || !actor.rescuer?.id) {
    throw forbidden('Only verified, active rescuers can accept cases');
  }

  const inc = await getIncidentRow(incidentId);
  if (['Rescued', 'Closed'].includes(inc.rescue_status)) {
    throw conflict(`Incident is already ${inc.rescue_status}`);
  }
  if (inc.assigned_rescuer_id === actor.rescuer.id) {
    throw conflict('You have already accepted this case', 'ALREADY_ASSIGNED');
  }
  if (inc.assigned_rescuer_id) {
    throw conflict('Another rescuer has already accepted this case', 'ALREADY_ASSIGNED');
  }

  let existing = must(
    await db().from('rescue_assignments').select('id, status')
      .eq('incident_id', inc.id).eq('rescuer_id', actor.rescuer.id)
      .order('offered_at', { ascending: false }).limit(1).maybeSingle(),
    'Could not check assignment',
  );

  if (existing?.status === 'Accepted') {
    throw conflict('You have already accepted this case', 'ALREADY_ASSIGNED');
  }

  let assignmentId = existing?.id;
  if (!existing || existing.status !== 'Offered') {
    if (inc.rescue_status !== 'Verified') {
      throw conflict('This case has not been released to rescuers yet', 'NOT_RELEASED');
    }
    const expires = new Date(Date.now() + config.assignmentOfferMinutes * 60_000).toISOString();
    if (existing) {
      const updated = must(
        await db().from('rescue_assignments')
          .update({ status: 'Offered', expires_at: expires, responded_at: null, match_reason: 'Self-accepted by verified rescuer' })
          .eq('id', existing.id).in('status', ['Declined', 'Expired', 'Cancelled'])
          .select('id').maybeSingle(),
        'Could not prepare assignment',
      );
      if (!updated) throw conflict('Assignment state changed; please reload and try again');
      assignmentId = updated.id;
    } else {
      const { data: created, error: insErr } = await db().from('rescue_assignments').insert({
        incident_id: inc.id, rescuer_id: actor.rescuer.id, status: 'Offered',
        offered_by: actor.userId, offered_via: 'api',
        match_reason: 'Self-accepted by verified rescuer', expires_at: expires,
      }).select('id').single();
      if (insErr) {
        if (insErr.code === '23505') {
          existing = must(
            await db().from('rescue_assignments').select('id, status')
              .eq('incident_id', inc.id).eq('rescuer_id', actor.rescuer.id)
      .order('offered_at', { ascending: false }).limit(1).maybeSingle(),
            'Could not check assignment',
          );
          if (!existing || existing.status !== 'Offered') {
            throw conflict('Assignment is already in progress; please reload');
          }
          assignmentId = existing.id;
        } else {
          must({ error: insErr }, 'Could not create assignment');
        }
      } else {
        assignmentId = created.id;
      }
    }
  }

  return acceptAssignment(actor, assignmentId);
}

export async function declineAssignment(actor, assignmentId, input = {}) {
  requireUser(actor);
  parse(uuid, assignmentId);
  const { note } = parse(z.object({ note: optText(500) }), input);
  const a = must(await db().from('rescue_assignments').select('id, status, rescuer_id, incident_id').eq('id', assignmentId).maybeSingle(), 'Could not load assignment');
  if (!a) throw notFound('Assignment not found');
  if (!actor.rescuer || a.rescuer_id !== actor.rescuer.id) throw forbidden('This assignment is not yours');
  if (a.status !== 'Offered') throw conflict(`Assignment is ${a.status}`);
  must(await db().from('rescue_assignments').update({ status: 'Declined', responded_at: new Date().toISOString(), note: note ?? null })
    .eq('id', a.id).eq('status', 'Offered'), 'Could not decline');
  await audit(actor, 'assignment.decline', 'rescue_assignment', a.id, { incident_id: a.incident_id });
  return { id: a.id, status: 'Declined' };
}

export async function listAssignments(actor, query) {
  requireUser(actor);
  const q = parse(z.object({
    status: z.enum(['Offered', 'Accepted', 'Declined', 'Expired', 'Cancelled', 'Completed']).optional(),
    incident_id: uuid.optional(),
  }), query);
  let req = db().from('rescue_assignments')
    .select('id, incident_id, rescuer_id, status, distance_km, match_reason, offered_via, offered_at, responded_at, expires_at, incidents(title, category, species, area_locality, rescue_status, medical_attention_required, latitude, longitude, location_precision)')
    .order('offered_at', { ascending: false }).limit(100);
  if (!isAdmin(actor)) {
    if (!actor.rescuer) return { data: [] };
    req = req.eq('rescuer_id', actor.rescuer.id);
  }
  if (q.status) req = req.eq('status', q.status);
  if (q.incident_id) req = req.eq('incident_id', q.incident_id);
  const data = must(await req, 'Could not list assignments');
  return { data: data.map(({ incidents, ...a }) => ({ ...a, incident: incidents })) };
}

/** Admin can manually offer a specific rescuer (still goes through accept). */
export async function offerToRescuer(actor, input) {
  if (!isAdmin(actor)) throw forbidden('Administrator role required');
  const v = parse(z.object({ incident_id: uuid, rescuer_id: uuid, message: optText(500) }), input);
  const inc = await getIncidentRow(v.incident_id);
  const r = must(await db().from('rescuers').select('id, user_id, name, verification_status, is_active').eq('id', v.rescuer_id).maybeSingle(), 'Could not load rescuer');
  if (!r || r.verification_status !== 'Verified' || !r.is_active) throw badRequest('Rescuer is not verified/active');
  if (!r.user_id) throw badRequest('This rescuer has no ResQLink account, so they cannot receive in-app offers');
  const { count: open } = await db().from('rescue_assignments').select('id', { count: 'exact', head: true })
    .eq('incident_id', inc.id).eq('rescuer_id', r.id).in('status', ['Offered', 'Accepted']);
  if (open) throw conflict('This rescuer already has an open offer or accepted assignment for this incident', 'ALREADY_OFFERED');
  const offer = must(await db().from('rescue_assignments').insert({
    incident_id: inc.id, rescuer_id: r.id, status: 'Offered', offered_by: actor.userId, offered_via: 'api',
    match_reason: 'Manually offered by administrator',
    expires_at: new Date(Date.now() + config.assignmentOfferMinutes * 60_000).toISOString(),
  }).select('id').single(), 'Could not create offer');
  await db().from('notifications').insert({
    recipient_id: r.user_id, type: 'rescue_request', incident_id: inc.id, assignment_id: offer.id,
    title: `Rescue request: ${categoryLabel(inc.category)}`, body: v.message ?? 'An administrator asked you to take this case.',
  });
  await audit(actor, 'assignment.offer_manual', 'rescue_assignment', offer.id, { incident_id: inc.id, rescuer_id: r.id });
  return { assignment_id: offer.id, notified: 1 };
}
