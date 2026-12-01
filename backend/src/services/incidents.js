import { z } from 'zod';
import { db } from '../supabase.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, forbidden, must, notFound } from '../lib/errors.js';
import { isAdmin, isAgent, isOperator, requireOperator, requireUser } from '../lib/actor.js';
import { coordsRefinement, lat, lng, optText, pageQuery, parse, precision, range, text, uuid } from '../lib/validate.js';
import { signedUrlsForMedia } from './uploads.js';

export const CATEGORIES = ['Suspected cruelty', 'Medical attention', 'Abandonment', 'Lost and found'];
export const RESCUE_STATUSES = ['Reported', 'Under review', 'Verified', 'Assigned', 'Attending', 'In progress', 'Rescued', 'Closed', 'Unknown'];
export const ACTIVE_STATUSES = ['Reported', 'Under review', 'Verified', 'Assigned', 'Attending', 'In progress', 'Unknown'];
export const VERIFICATION_STATUSES = ['Unverified', 'Reviewed', 'Verified', 'Flagged', 'Rejected'];

const COLS = `id, external_key, title, category, sub_category, description, species, breed_or_appearance,
  animal_count, age_group, injury_or_condition, location_text, area_locality, city, latitude, longitude,
  location_precision, location_is_sensitive, incident_occurred_at, incident_date, incident_time,
  incident_date_precision, reported_at, reporter_id, reporter_type, medical_attention_required,
  additional_information, rescue_status, completeness_status, missing_information, verification_status,
  verified_at, assigned_rescuer_id, assigned_facility_id, potential_duplicate_of, flag_for_review,
  review_notes, source_name, source_message_refs, image_reference, created_at, updated_at`;

// ---------------------------------------------------------------------------
// Shaping: what each audience may see
// ---------------------------------------------------------------------------
function round(n, dp) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/**
 * Public view: no reporter link, no internal review notes; sensitive locations
 * are coarsened to ~1 km and labelled Approximate.
 */
export function toPublicIncident(i, viewer) {
  const own = viewer?.userId && i.reporter_id === viewer.userId;
  const operator = isOperator(viewer);
  const coarsen = i.location_is_sensitive && !operator && !own && i.latitude != null;
  const out = {
    id: i.id,
    title: i.title,
    category: i.category,
    sub_category: i.sub_category,
    description: i.description,
    animal_type: i.species,
    breed_or_appearance: i.breed_or_appearance,
    animal_count: i.animal_count,
    injury_or_condition: i.injury_or_condition,
    medical_attention_required: i.medical_attention_required,
    location_text: coarsen ? i.area_locality : i.location_text,
    area_locality: i.area_locality,
    city: i.city,
    latitude: i.latitude == null ? null : coarsen ? round(i.latitude, 2) : i.latitude,
    longitude: i.longitude == null ? null : coarsen ? round(i.longitude, 2) : i.longitude,
    location_precision: coarsen ? 'Approximate' : i.location_precision,
    location_coarsened: coarsen,
    incident_date: i.incident_date,
    incident_time: i.incident_time,
    reported_at: i.reported_at,
    reporter_type: i.reporter_type,
    additional_information: i.additional_information,
    rescue_status: i.rescue_status,
    verification_status: i.verification_status,
    completeness_status: i.completeness_status,
    missing_information: i.missing_information ?? [],
    is_active: ACTIVE_STATUSES.includes(i.rescue_status),
    is_own_report: !!own,
    created_at: i.created_at,
    updated_at: i.updated_at,
  };
  if (operator) {
    Object.assign(out, {
      external_key: i.external_key,
      source_name: i.source_name,
      source_message_refs: i.source_message_refs,
      assigned_rescuer_id: i.assigned_rescuer_id,
      assigned_facility_id: i.assigned_facility_id,
      potential_duplicate_of: i.potential_duplicate_of,
      flag_for_review: i.flag_for_review,
      review_notes: i.review_notes,
      verified_at: i.verified_at,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Completeness: flag what's missing, never invent it
// ---------------------------------------------------------------------------
export function assessCompleteness(i) {
  const missing = [];
  if (i.latitude == null && !i.location_text && !i.area_locality) missing.push('location');
  else if (i.latitude == null) missing.push('exact_coordinates');
  if (!i.species || i.species === 'Unknown') missing.push('animal_type');
  if (i.animal_count == null) missing.push('animal_count');
  if (i.medical_attention_required === 'Unsure') missing.push('medical_condition');
  if (!i.description || i.description.length < 20) missing.push('description_detail');
  if (!i.incident_date) missing.push('incident_date');
  const critical = ['location', 'description_detail'];
  return {
    missing_information: missing,
    completeness_status: missing.some((m) => critical.includes(m)) ? 'Insufficient' : 'Sufficient',
  };
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------
export const createIncidentSchema = z
  .object({
    category: z.enum(CATEGORIES),
    title: optText(140),
    description: text(5000).pipe(z.string().min(5, 'Please describe what you saw')),
    animal_type: optText(60),
    animal_count: z.number().int().min(1).max(500).optional().nullable(),
    medical_attention_required: z.enum(['Yes', 'No', 'Unsure']).default('Unsure'),
    location_text: optText(500),
    area_locality: optText(120),
    latitude: lat.optional().nullable(),
    longitude: lng.optional().nullable(),
    location_precision: precision.optional(),
    location_is_sensitive: z.boolean().default(false),
    incident_date: z.iso.date().optional().nullable(),
    incident_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional().nullable(),
    reporter_type: z.enum(['Community member', 'Rescuer', 'Organisation', 'Other']).default('Community member'),
    additional_information: optText(3000),
    media_ids: z.array(uuid).max(5).default([]),
  })
  .superRefine(coordsRefinement);

export async function createIncident(actor, input) {
  requireUser(actor);
  const v = parse(createIncidentSchema, input);
  const hasCoords = v.latitude != null && v.longitude != null;
  // Precision is honest: without coordinates it can never be Exact.
  let locPrecision = v.location_precision ?? (hasCoords ? 'Exact' : v.location_text || v.area_locality ? 'Approximate' : 'Unknown');
  if (!hasCoords && locPrecision === 'Exact') locPrecision = v.location_text || v.area_locality ? 'Approximate' : 'Unknown';

  const row = {
    title: v.title || `${v.category}${v.animal_type ? ` – ${v.animal_type}` : ''}${v.area_locality ? `, ${v.area_locality}` : ''}`,
    category: v.category,
    description: v.description,
    species: v.animal_type ?? null,
    animal_count: v.animal_count ?? null,
    medical_attention_required: v.medical_attention_required,
    location_text: v.location_text ?? null,
    area_locality: v.area_locality ?? null,
    latitude: hasCoords ? v.latitude : null,
    longitude: hasCoords ? v.longitude : null,
    location_precision: locPrecision,
    location_is_sensitive: v.location_is_sensitive,
    incident_date: v.incident_date ?? null,
    incident_time: v.incident_time ?? null,
    incident_date_precision: v.incident_time ? 'Exact' : v.incident_date ? 'DateOnly' : 'Unknown',
    reported_at: new Date().toISOString(),
    reporter_id: actor.userId,
    reporter_type: v.reporter_type,
    additional_information: v.additional_information ?? null,
    rescue_status: 'Reported',
    verification_status: 'Unverified',
    source_name: actor.channel === 'mcp' ? 'ResQLink MCP' : 'ResQLink app',
  };
  Object.assign(row, assessCompleteness(row));

  const incident = must(await db().from('incidents').insert(row).select(COLS).single(), 'Could not save incident');

  if (v.media_ids.length) {
    const { data: media } = await db()
      .from('incident_media')
      .update({ incident_id: incident.id })
      .in('id', v.media_ids)
      .eq('uploaded_by', actor.userId)
      .is('incident_id', null)
      .select('id, storage_path');
    if (media?.[0]) {
      await db().from('incidents').update({ image_reference: media[0].storage_path }).eq('id', incident.id);
      incident.image_reference = media[0].storage_path;
    }
  }
  await db().from('incident_status_history').insert({
    incident_id: incident.id, field: 'rescue_status', from_value: null, to_value: 'Reported',
    actor_id: actor.userId, channel: actor.channel,
  });
  await audit(actor, 'incident.create', 'incident', incident.id, { category: v.category, has_coords: hasCoords });
  return incident;
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------
export const listQuerySchema = pageQuery.extend({
  category: z.enum(CATEGORIES).optional(),
  rescue_status: z.enum(RESCUE_STATUSES).optional(),
  verification_status: z.enum(VERIFICATION_STATUSES).optional(),
  medical_attention_required: z.enum(['Yes', 'No', 'Unsure']).optional(),
  scope: z.enum(['active', 'history', 'all']).default('active'),
  mine: z.coerce.boolean().optional(),
  locality: z.string().max(80).optional(),
  has_coordinates: z.coerce.boolean().optional(),
});

export async function listIncidents(actor, query) {
  const q = parse(listQuerySchema, query);
  if (q.mine) requireUser(actor);
  const [from, to] = range(q);
  let req = db().from('incidents').select(COLS, { count: 'exact' }).order('reported_at', { ascending: false, nullsFirst: false });
  if (q.mine) req = req.eq('reporter_id', actor.userId);
  if (q.scope === 'active') req = req.in('rescue_status', ACTIVE_STATUSES);
  if (q.scope === 'history') req = req.in('rescue_status', ['Rescued', 'Closed']);
  if (q.category) req = req.eq('category', q.category);
  if (q.rescue_status) req = req.eq('rescue_status', q.rescue_status);
  if (q.verification_status) req = req.eq('verification_status', q.verification_status);
  if (q.medical_attention_required) req = req.eq('medical_attention_required', q.medical_attention_required);
  if (q.locality) req = req.ilike('area_locality', `%${q.locality.replace(/[%_,()]/g, '')}%`);
  if (q.has_coordinates === true) req = req.not('latitude', 'is', null);
  if (q.has_coordinates === false) req = req.is('latitude', null);
  const { data, error, count } = await req.range(from, to);
  if (error) throw must({ error }, 'Could not list incidents');
  return { data: data.map((i) => toPublicIncident(i, actor)), page: q.page, page_size: q.page_size, total: count };
}

export async function getIncidentRow(id) {
  parse(uuid, id);
  const row = must(await db().from('incidents').select(COLS).eq('id', id).maybeSingle(), 'Could not load incident');
  if (!row) throw notFound('Incident not found');
  return row;
}

export async function getIncident(actor, id) {
  const row = await getIncidentRow(id);
  const out = toPublicIncident(row, actor);
  const own = actor?.userId && row.reporter_id === actor.userId;
  if (own || isOperator(actor)) {
    const [{ data: history }, { data: ai }, { data: media }] = await Promise.all([
      db().from('incident_status_history').select('field, from_value, to_value, note, channel, created_at')
        .eq('incident_id', id).order('created_at'),
      db().from('ai_assessments').select('id, status, model, urgency_level, urgency_reason, confidence, requires_human_review, recommended_help_types, missing_information, follow_up_question, output, created_at')
        .eq('incident_id', id).order('created_at', { ascending: false }).limit(1),
      db().from('incident_media').select('id, storage_bucket, storage_path, media_type, mime_type, contains_pii, contains_sensitive_content')
        .eq('incident_id', id),
    ]);
    out.status_history = history ?? [];
    out.ai_assessment = ai?.[0] ? { ...ai[0], label: 'AI-generated, provisional — not a veterinary diagnosis' } : null;
    out.media = await signedUrlsForMedia(media ?? []);
  }
  if (isOperator(actor)) {
    const { data: assignments } = await db()
      .from('rescue_assignments')
      .select('id, rescuer_id, status, distance_km, offered_at, responded_at, rescuers(name)')
      .eq('incident_id', id);
    out.assignments = (assignments ?? []).map((a) => ({ ...a, rescuer_name: a.rescuers?.name, rescuers: undefined }));
  }
  return out;
}

/** GeoJSON for the map. Only records with real coordinates become features. */
export async function incidentsGeoJSON(actor, query) {
  const q = parse(
    z.object({
      scope: z.enum(['active', 'history', 'all']).default('active'),
      category: z.enum(CATEGORIES).optional(),
      bbox: z.string().regex(/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/).optional(),
    }),
    query,
  );
  let req = db().from('incidents').select(COLS).not('latitude', 'is', null).limit(2000);
  if (q.scope === 'active') req = req.in('rescue_status', ACTIVE_STATUSES);
  if (q.scope === 'history') req = req.in('rescue_status', ['Rescued', 'Closed']);
  if (q.category) req = req.eq('category', q.category);
  if (q.bbox) {
    const [minLng, minLat, maxLng, maxLat] = q.bbox.split(',').map(Number);
    req = req.gte('longitude', minLng).lte('longitude', maxLng).gte('latitude', minLat).lte('latitude', maxLat);
  }
  const rows = must(await req, 'Could not load map data');
  const { count: withoutCoords } = await db().from('incidents').select('id', { count: 'exact', head: true })
    .is('latitude', null).in('rescue_status', q.scope === 'history' ? ['Rescued', 'Closed'] : q.scope === 'all' ? RESCUE_STATUSES : ACTIVE_STATUSES);
  return {
    type: 'FeatureCollection',
    features: rows.map((r) => {
      const p = toPublicIncident(r, actor);
      return {
        type: 'Feature',
        id: p.id,
        geometry: { type: 'Point', coordinates: [p.longitude, p.latitude] },
        properties: {
          layer: 'incidents',
          id: p.id, title: p.title, category: p.category, animal_type: p.animal_type,
          rescue_status: p.rescue_status, verification_status: p.verification_status,
          medical_attention_required: p.medical_attention_required,
          location_precision: p.location_precision, area_locality: p.area_locality,
          reported_at: p.reported_at,
        },
      };
    }),
    meta: { records_without_coordinates: withoutCoords ?? 0 },
  };
}

// ---------------------------------------------------------------------------
// Status changes
// ---------------------------------------------------------------------------
const RESCUER_SETTABLE = ['Attending', 'In progress', 'Rescued'];

export const statusSchema = z.object({
  rescue_status: z.enum(RESCUE_STATUSES),
  note: optText(1000),
});

export async function updateIncidentStatus(actor, id, input) {
  if (isAgent(actor)) throw forbidden('The AI agent cannot change rescue status');
  requireOperator(actor);
  const v = parse(statusSchema, input);
  const inc = await getIncidentRow(id);
  if (inc.rescue_status === v.rescue_status) return toPublicIncident(inc, actor);

  if (!isAdmin(actor)) {
    // Verified rescuers: field statuses only on incidents assigned to them; may mark 'Under review' on any.
    const assignedToMe = actor.rescuer && inc.assigned_rescuer_id === actor.rescuer.id;
    const allowed = (assignedToMe && RESCUER_SETTABLE.includes(v.rescue_status)) ||
      (v.rescue_status === 'Under review' && inc.rescue_status === 'Reported');
    if (!allowed) {
      throw forbidden(
        assignedToMe
          ? `Rescuers can set: ${RESCUER_SETTABLE.join(', ')}`
          : 'Only the assigned rescuer or an administrator can change this incident\'s status',
      );
    }
  }
  if (['Rescued', 'Closed'].includes(inc.rescue_status) && !isAdmin(actor)) {
    throw conflict(`Incident is already ${inc.rescue_status}`);
  }

  const updated = must(
    await db().from('incidents').update({ rescue_status: v.rescue_status }).eq('id', id).eq('rescue_status', inc.rescue_status).select(COLS).maybeSingle(),
    'Could not update status',
  );
  if (!updated) throw conflict('Incident was changed by someone else; reload and try again');
  await db().from('incident_status_history').insert({
    incident_id: id, field: 'rescue_status', from_value: inc.rescue_status, to_value: v.rescue_status,
    note: v.note ?? null, actor_id: actor.userId, channel: actor.channel,
  });
  if (v.rescue_status === 'Rescued' || v.rescue_status === 'Closed') {
    await db().from('rescue_assignments').update({ status: 'Completed' }).eq('incident_id', id).eq('status', 'Accepted');
    await db().from('rescue_assignments').update({ status: 'Cancelled' }).eq('incident_id', id).eq('status', 'Offered');
  }
  if (inc.reporter_id) {
    await db().from('notifications').insert({
      recipient_id: inc.reporter_id, type: 'incident_update', incident_id: id,
      title: `Your report is now: ${v.rescue_status}`,
      body: `Status of "${inc.title}" changed from ${inc.rescue_status} to ${v.rescue_status}.`,
    });
  }
  await audit(actor, 'incident.status', 'incident', id, { from: inc.rescue_status, to: v.rescue_status });
  return toPublicIncident(updated, actor);
}

export const verifySchema = z.object({
  verification_status: z.enum(['Reviewed', 'Verified', 'Flagged', 'Rejected']),
  note: optText(1000),
});

export async function verifyIncident(actor, id, input) {
  if (isAgent(actor)) throw forbidden('The AI agent cannot verify incidents');
  requireOperator(actor);
  const v = parse(verifySchema, input);
  const inc = await getIncidentRow(id);
  if (inc.reporter_id && inc.reporter_id === actor.userId) throw forbidden('You cannot verify your own report');
  const patch = { verification_status: v.verification_status };
  if (v.verification_status === 'Verified') Object.assign(patch, { verified_by: actor.userId, verified_at: new Date().toISOString() });
  if (v.verification_status === 'Flagged') patch.flag_for_review = true;
  if (v.note) patch.review_notes = [inc.review_notes, `[${new Date().toISOString()}] ${v.note}`].filter(Boolean).join('\n');
  const updated = must(await db().from('incidents').update(patch).eq('id', id).select(COLS).single(), 'Could not verify');
  await db().from('incident_status_history').insert({
    incident_id: id, field: 'verification_status', from_value: inc.verification_status, to_value: v.verification_status,
    note: v.note ?? null, actor_id: actor.userId, channel: actor.channel,
  });
  await audit(actor, 'incident.verify', 'incident', id, { from: inc.verification_status, to: v.verification_status });
  return toPublicIncident(updated, actor);
}

/** Reporter (or operator) appends follow-up info; the original description is never overwritten. */
export const appendInfoSchema = z
  .object({
    additional_information: optText(3000),
    latitude: lat.optional().nullable(),
    longitude: lng.optional().nullable(),
    location_text: optText(500),
    area_locality: optText(120),
    animal_count: z.number().int().min(1).max(500).optional(),
    medical_attention_required: z.enum(['Yes', 'No', 'Unsure']).optional(),
  })
  .superRefine(coordsRefinement);

export async function appendIncidentInfo(actor, id, input) {
  requireUser(actor);
  const v = parse(appendInfoSchema, input);
  const inc = await getIncidentRow(id);
  if (inc.reporter_id !== actor.userId && !isOperator(actor)) throw forbidden('Only the reporter can add information to this report');
  const patch = {};
  if (v.additional_information) {
    patch.additional_information = [inc.additional_information, `[${new Date().toISOString()}] ${v.additional_information}`]
      .filter(Boolean).join('\n');
  }
  if (v.latitude != null) Object.assign(patch, { latitude: v.latitude, longitude: v.longitude, location_precision: 'Exact' });
  if (v.location_text && !inc.location_text) patch.location_text = v.location_text;
  if (v.area_locality && !inc.area_locality) patch.area_locality = v.area_locality;
  if (v.animal_count && inc.animal_count == null) patch.animal_count = v.animal_count;
  if (v.medical_attention_required && inc.medical_attention_required === 'Unsure') patch.medical_attention_required = v.medical_attention_required;
  if (!Object.keys(patch).length) throw badRequest('Nothing new to add');
  Object.assign(patch, assessCompleteness({ ...inc, ...patch }));
  const updated = must(await db().from('incidents').update(patch).eq('id', id).select(COLS).single(), 'Could not update incident');
  await audit(actor, 'incident.append_info', 'incident', id, { fields: Object.keys(patch) });
  return toPublicIncident(updated, actor);
}
