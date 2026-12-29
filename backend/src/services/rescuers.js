import { z } from 'zod';
import { db } from '../supabase.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, forbidden, must, notFound } from '../lib/errors.js';
import { isAdmin, isOperator, requireAdmin, requireOperator, requireUser } from '../lib/actor.js';
import { boolParam, coordsRefinement, lat, lng, optText, pageQuery, parse, range, text, uuid } from '../lib/validate.js';

export const RESCUER_TYPES = ['Animal welfare activist', 'Medical rescuer', 'Feeder', 'Transport volunteer', 'General volunteer', 'Rescue organisation'];
export const SKILLS = ['medical_rescue', 'first_aid', 'animal_rescue', 'transport', 'feeding', 'fostering', 'cruelty_response', 'large_animal', 'wildlife', 'lost_and_found', 'blood_donor_coordination'];

/** Default skills implied by a rescuer type (rescuers can edit them). */
export const TYPE_DEFAULT_SKILLS = {
  'Medical rescuer': ['medical_rescue', 'first_aid', 'animal_rescue'],
  'Animal welfare activist': ['cruelty_response', 'animal_rescue'],
  Feeder: ['feeding'],
  'Transport volunteer': ['transport'],
  'General volunteer': ['animal_rescue'],
  'Rescue organisation': ['animal_rescue', 'medical_rescue', 'fostering', 'transport'],
};

const PUBLIC_COLS = 'id, name, role, organization_name, area_locality, city, species_focus, skills, is_available, availability_notes, public_contact_note, verification_status, latitude, longitude, location_precision, service_radius_km';
const OWN_COLS = `${PUBLIC_COLS}, user_id, capacity, is_active, incident_alerts_opt_in, notes, created_at, updated_at`;

/** Public rescuer locations are coarsened (~1 km): a rescuer's home is sensitive. */
export function toPublicRescuer(r, viewer) {
  const coarse = (n) => (n == null ? null : Math.round(n * 100) / 100);
  const own = viewer?.userId && r.user_id === viewer.userId;
  const full = own || isOperator(viewer);
  return {
    id: r.id, name: r.name, rescuer_type: r.role, organization_name: r.organization_name,
    area_locality: r.area_locality, city: r.city, species_focus: r.species_focus, skills: r.skills,
    is_available: r.is_available, availability_notes: r.availability_notes,
    public_contact_note: r.public_contact_note, verification_status: r.verification_status,
    latitude: full ? r.latitude : coarse(r.latitude),
    longitude: full ? r.longitude : coarse(r.longitude),
    location_precision: r.latitude == null ? r.location_precision : full ? r.location_precision : 'Approximate',
    service_radius_km: r.service_radius_km != null ? Number(r.service_radius_km) : null,
    ...(full ? { capacity: r.capacity, is_active: r.is_active } : {}),
    ...(own ? { incident_alerts_opt_in: r.incident_alerts_opt_in } : {}),
  };
}

export const listRescuerQuery = pageQuery.extend({
  rescuer_type: z.enum([...RESCUER_TYPES, 'Rescuer', 'Volunteer', 'Activist', 'Foster', 'Transporter', 'Coordinator']).optional(),
  skill: z.enum(SKILLS).optional(),
  available: boolParam.optional(),
  locality: z.string().max(80).optional(),
  verification_status: z.string().max(20).optional(),
});

export async function listRescuers(actor, query) {
  const q = parse(listRescuerQuery, query);
  const [from, to] = range(q);
  let req = db().from('rescuers').select(OWN_COLS, { count: 'exact' }).eq('is_active', true).order('name');
  // Public directory shows verified rescuers only; admins can filter by any status.
  if (isAdmin(actor) && q.verification_status) req = req.eq('verification_status', q.verification_status);
  else if (!isAdmin(actor)) req = req.eq('verification_status', 'Verified');
  if (q.rescuer_type) req = req.eq('role', q.rescuer_type);
  if (q.skill) req = req.contains('skills', [q.skill]);
  if (q.available !== undefined) req = req.eq('is_available', q.available);
  if (q.locality) req = req.ilike('area_locality', `%${q.locality.replace(/[%_,()]/g, '')}%`);
  const { data, error, count } = await req.range(from, to);
  if (error) must({ error }, 'Could not list rescuers');
  return { data: data.map((r) => toPublicRescuer(r, actor)), page: q.page, page_size: q.page_size, total: count };
}

export async function getRescuer(actor, id) {
  parse(uuid, id);
  const r = must(await db().from('rescuers').select(OWN_COLS).eq('id', id).maybeSingle(), 'Could not load rescuer');
  if (!r || (!(r.verification_status === 'Verified' && r.is_active) && r.user_id !== actor?.userId && !isAdmin(actor))) {
    throw notFound('Rescuer not found');
  }
  const out = toPublicRescuer(r, actor);
  // Private contact details: admins, or verified rescuers coordinating a shared case.
  if (isAdmin(actor) || (isOperator(actor) && r.verification_status === 'Verified')) {
    const { data: c } = await db().from('rescuers').select('private_contacts(phone, whatsapp_number, email)').eq('id', id).maybeSingle();
    out.private_contact = c?.private_contacts ?? null;
    await audit(actor, 'rescuer.view_contact', 'rescuer', id);
  }
  return out;
}

const rescuerProfileBase = z.object({
    name: text(120).pipe(z.string().min(2)),
    rescuer_type: z.enum(RESCUER_TYPES),
    organization_name: optText(160),
    skills: z.array(z.enum(SKILLS)).max(SKILLS.length).optional(),
    species_focus: z.array(text(30)).max(10).optional(),
    area_locality: optText(120),
    latitude: lat.optional().nullable(),
    longitude: lng.optional().nullable(),
    service_radius_km: z.number().min(0.5).max(100).optional(),
    capacity: z.number().int().min(0).max(50).optional(),
    is_available: z.boolean().optional(),
    availability_notes: optText(500),
    public_contact_note: optText(300),
    phone: z.string().regex(/^\+?[0-9 ()-]{7,20}$/).optional().nullable(),
  });
export const rescuerProfileSchema = rescuerProfileBase.superRefine(coordsRefinement);

/** A signed-in user applies to become a rescuer. Status = Pending; role stays 'user' until an admin approves. */
export async function applyAsRescuer(actor, input) {
  requireUser(actor);
  const v = parse(rescuerProfileSchema, input);
  if (actor.rescuer) throw conflict('You already have a rescuer profile');
  let contactId = null;
  if (v.phone) {
    const c = must(await db().from('private_contacts').insert({
      display_label: v.name, full_name: v.name, phone: v.phone, email: actor.email ?? null,
      source_platform: 'ResQLink app', consent_to_publish: false,
    }).select('id').single(), 'Could not save contact');
    contactId = c.id;
  }
  const hasCoords = v.latitude != null;
  const row = must(await db().from('rescuers').insert({
    user_id: actor.userId, name: v.name, role: v.rescuer_type, organization_name: v.organization_name ?? null,
    skills: v.skills ?? TYPE_DEFAULT_SKILLS[v.rescuer_type] ?? [], species_focus: v.species_focus ?? [],
    area_locality: v.area_locality ?? null,
    latitude: hasCoords ? v.latitude : null, longitude: hasCoords ? v.longitude : null,
    location_precision: hasCoords ? 'Exact' : v.area_locality ? 'Approximate' : 'Unknown',
    service_radius_km: v.service_radius_km ?? 5, capacity: v.capacity ?? 1, is_available: v.is_available ?? false,
    availability_notes: v.availability_notes ?? null, public_contact_note: v.public_contact_note ?? null,
    private_contact_id: contactId, verification_status: 'Pending', is_active: true, source_name: 'ResQLink app',
  }).select(OWN_COLS).single(), 'Could not create rescuer profile');
  await audit(actor, 'rescuer.apply', 'rescuer', row.id);
  // tell admins
  const { data: admins } = await db().from('profiles').select('id').eq('role', 'admin');
  if (admins?.length) {
    await db().from('notifications').insert(admins.map((a) => ({
      recipient_id: a.id, type: 'rescuer_verification', title: 'New rescuer application',
      body: `${v.name} (${v.rescuer_type}) applied to become a rescuer.`,
    })));
  }
  return toPublicRescuer(row, actor);
}

/** Rescuer edits their OWN operational fields only. Verification can never be changed here. */
export const ownUpdateSchema = rescuerProfileBase.omit({ phone: true }).partial().superRefine(coordsRefinement);

export async function updateOwnRescuer(actor, input) {
  requireUser(actor);
  if (!actor.rescuer) throw notFound('You do not have a rescuer profile');
  const v = parse(ownUpdateSchema, input);
  const patch = {};
  for (const k of ['name', 'organization_name', 'skills', 'species_focus', 'area_locality', 'service_radius_km', 'capacity', 'is_available', 'availability_notes', 'public_contact_note']) {
    if (v[k] !== undefined) patch[k] = v[k];
  }
  if (v.rescuer_type) patch.role = v.rescuer_type;
  if (v.latitude !== undefined) {
    patch.latitude = v.latitude; patch.longitude = v.longitude;
    patch.location_precision = v.latitude == null ? (v.area_locality ? 'Approximate' : 'Unknown') : 'Exact';
  }
  if (!Object.keys(patch).length) throw badRequest('Nothing to update');
  const row = must(await db().from('rescuers').update(patch).eq('id', actor.rescuer.id).eq('user_id', actor.userId).select(OWN_COLS).single(), 'Could not update profile');
  await audit(actor, 'rescuer.update_self', 'rescuer', row.id, { fields: Object.keys(patch) });
  return toPublicRescuer(row, actor);
}

export async function getOwnRescuer(actor) {
  requireUser(actor);
  if (!actor.rescuer) return null;
  const r = must(await db().from('rescuers').select(OWN_COLS).eq('id', actor.rescuer.id).single(), 'Could not load profile');
  return toPublicRescuer(r, actor);
}

/** Admin approves/rejects/suspends a rescuer. Approval also grants the 'rescuer' role. */
export const verifyRescuerSchema = z.object({
  verification_status: z.enum(['Verified', 'Rejected', 'Suspended', 'Pending']),
  note: optText(500),
});

export async function verifyRescuer(actor, id, input) {
  requireAdmin(actor);
  const v = parse(verifyRescuerSchema, input);
  parse(uuid, id);
  const r = must(await db().from('rescuers').select('id, user_id, name, verification_status').eq('id', id).maybeSingle(), 'Could not load rescuer');
  if (!r) throw notFound('Rescuer not found');
  if (r.user_id && r.user_id === actor.userId) throw forbidden('You cannot verify your own rescuer profile');
  const patch = { verification_status: v.verification_status };
  if (v.verification_status === 'Verified') Object.assign(patch, { verified_by: actor.userId, verified_at: new Date().toISOString(), is_active: true });
  must(await db().from('rescuers').update(patch).eq('id', id), 'Could not update rescuer');
  if (r.user_id) {
    const { data: prof } = await db().from('profiles').select('role').eq('id', r.user_id).maybeSingle();
    if (prof && prof.role !== 'admin') {
      await db().from('profiles').update({ role: v.verification_status === 'Verified' ? 'rescuer' : 'user' }).eq('id', r.user_id);
    }
    await db().from('notifications').insert({
      recipient_id: r.user_id, type: 'rescuer_verification',
      title: `Rescuer application: ${v.verification_status}`,
      body: v.note ?? `Your rescuer profile is now ${v.verification_status}.`,
    });
  }
  await audit(actor, 'rescuer.verify', 'rescuer', id, { from: r.verification_status, to: v.verification_status });
  return { id, verification_status: v.verification_status };
}

// ---------------------------------------------------------------------------
// Proximity search with radius expansion (used by REST, MCP and the agent)
// ---------------------------------------------------------------------------
export const nearbySchema = z.object({
  latitude: lat,
  longitude: lng,
  skills: z.array(z.enum(SKILLS)).max(SKILLS.length).default([]),
  radius_km: z.number().min(0.5).max(100).optional(),
  require_available: z.boolean().default(true),
  limit: z.number().int().min(1).max(50).default(10),
});

export async function findEligibleRescuers(actor, input) {
  requireSearchAccess(actor);
  const v = parse(nearbySchema, input);
  const radii = v.radius_km ? [v.radius_km] : config.searchRadiiKm;
  const searched = [];
  for (const radius of radii) {
    searched.push(radius);
    const { data, error } = await db().rpc('find_eligible_rescuers', {
      p_lat: v.latitude, p_lng: v.longitude, p_radius_km: radius,
      p_skills: v.skills, p_roles: [], p_require_available: v.require_available, p_limit: v.limit,
    });
    if (error) must({ error }, 'Rescuer search failed');
    if (data.length) {
      return { radius_km: radius, radii_searched: searched, results: data.map((r) => shapeMatch(r, actor)) };
    }
  }
  return { radius_km: radii.at(-1), radii_searched: searched, results: [] };
}

function shapeMatch(r, actor) {
  return {
    rescuer_id: r.rescuer_id, name: r.name, rescuer_type: r.role, skills: r.skills, area_locality: r.area_locality,
    distance_km: r.distance_km, capacity: r.capacity, active_assignments: r.active_assignments,
    is_available: r.is_available, verification_status: r.verification_status,
    // user_id is needed internally to notify; only exposed to operators
    ...(isOperator(actor) || actor?.role === 'system' ? { user_id: r.user_id } : {}),
  };
}

/** Proximity search reveals operational data: operators and the agent only. */
function requireSearchAccess(actor) {
  if (actor?.role === 'system' && actor.channel === 'agent') return;
  requireOperator(actor);
}
