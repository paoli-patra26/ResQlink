import { z } from 'zod';
import { db } from '../supabase.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, forbidden, must, notFound } from '../lib/errors.js';
import { isAdmin, isAgent, isOperator, requireOperator, requireUser } from '../lib/actor.js';
import { coordsRefinement, lat, lng, optText, pageQuery, parse, precision, range, text, uuid } from '../lib/validate.js';
import { signedUrlsForMedia } from './uploads.js';
import { answersOnly, ReportedSymptomsSchema } from '../lib/symptoms.js';
import { ASSESSMENT_COLUMNS, presentAssessment } from '../agent/vision/view.js';
import { localityKey, verifiedLocalityIndex } from './localities.js';
import {
  CATEGORIES, CATEGORY_LABELS, SUBTYPES, SUBTYPE_LABELS, categoryInput, categoryLabel, resolveCategory, subtypeLabel,
} from '../lib/categories.js';

export { CATEGORIES, CATEGORY_LABELS, SUBTYPES, SUBTYPE_LABELS };
export const RESCUE_STATUSES = ['Reported', 'Under review', 'Verified', 'Assigned', 'Attending', 'In progress', 'Rescued', 'Closed', 'Unknown'];
export const ACTIVE_STATUSES = ['Reported', 'Under review', 'Verified', 'Assigned', 'Attending', 'In progress', 'Unknown'];
export const VERIFICATION_STATUSES = ['Unverified', 'Reviewed', 'Verified', 'Flagged', 'Rejected'];

const COLS = `id, external_key, title, category, incident_subtype, sub_category, description, species, breed_or_appearance,
  animal_count, age_group, injury_or_condition, location_text, area_locality, city, latitude, longitude,
  location_precision, location_uncertainty_m, location_is_sensitive, incident_occurred_at, incident_date, incident_time,
  incident_date_precision, reported_at, reporter_id, reporter_type, medical_attention_required,
  additional_information, rescue_status, completeness_status, missing_information, verification_status,
  verified_at, assigned_rescuer_id, assigned_facility_id, potential_duplicate_of, flag_for_review,
  review_notes, source_name, source_message_refs, image_reference, reported_symptoms, someone_helping, ai_photo_consent,
  operational_priority, created_at, updated_at`;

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
/**
 * Where (if anywhere) the incident can be drawn on a map. Computed at read time;
 * never stored on the incident.
 *  - exact:        the record's own coordinates, precision Exact
 *  - approximate:  the record's own coordinates with Approximate precision (or rounded
 *                  for privacy), or, with no coordinates, a VERIFIED locality centre
 *  - null:         unlocated: no marker; still listed
 */
export function mapPosition(p, raw, localities) {
  if (p.latitude != null && p.longitude != null) {
    if (p.location_precision === 'Exact' && !p.location_coarsened) {
      return { kind: 'exact', latitude: p.latitude, longitude: p.longitude, radius_m: raw.location_uncertainty_m ?? null, source: 'reported_coordinates' };
    }
    const r = raw.location_uncertainty_m ?? null;
    return {
      kind: 'approximate', latitude: p.latitude, longitude: p.longitude,
      radius_m: p.location_coarsened ? Math.max(1000, r ?? 0) : r,
      source: p.location_coarsened ? 'reported_coordinates_rounded_for_privacy' : 'reported_coordinates',
    };
  }
  const loc = localities?.get(localityKey(p.area_locality));
  if (loc) {
    return {
      kind: 'approximate', latitude: loc.latitude, longitude: loc.longitude, radius_m: loc.radius_m,
      source: 'verified_locality_centre', source_detail: `Centre of ${loc.name} (${loc.source})`,
    };
  }
  return null;
}

export function toPublicIncident(i, viewer, localities = null) {
  const own = viewer?.userId && i.reporter_id === viewer.userId;
  const operator = isOperator(viewer);
  const coarsen = i.location_is_sensitive && !operator && !own && i.latitude != null;
  const out = {
    id: i.id,
    title: i.title,
    category: i.category,
    category_label: categoryLabel(i.category),
    incident_subtype: i.incident_subtype ?? null,
    incident_subtype_label: subtypeLabel(i.incident_subtype),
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
    location_uncertainty_m: coarsen ? null : i.location_uncertainty_m ?? null,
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
    approximate_age: i.age_group ?? null,
    reported_condition: i.injury_or_condition ?? null,
    // Reporter answers (free text, poisoning claims, relayed vet statements) are not public: reporter + operators only.
    // Bookkeeping keys (_rev, _corrections) are stripped for everyone.
    ...(own || operator ? { reported_symptoms: answersOnly(i.reported_symptoms) } : {}),
    someone_helping: i.someone_helping ?? null,
    // Working priority: AI severity after the safety floors, raised by rescuers or set by admins. Null until assessed.
    operational_priority: i.operational_priority ?? null,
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
  out.map_position = mapPosition(out, i, localities);
  out.location_display = out.map_position?.kind ?? 'unlocated';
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
    category: categoryInput,
    incident_subtype: z.enum(SUBTYPES).optional().nullable(),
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
    location_uncertainty_m: z.number().int().min(1).max(100000).optional().nullable(),
    location_is_sensitive: z.boolean().default(false),
    incident_date: z.iso.date().optional().nullable(),
    incident_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional().nullable(),
    reporter_type: z.enum(['Community member', 'Rescuer', 'Organisation', 'Other']).default('Community member'),
    additional_information: optText(3000),
    // Optional observations. Never required; "unsure" is always allowed. Reporters must not approach the animal to answer.
    approximate_age: optText(60),
    reported_condition: optText(500),
    reported_symptoms: ReportedSymptomsSchema.default({}),
    // Stage-1 situation answer; stored inside reported_symptoms (jsonb). Never a medical input.
    welfare_status: z.enum(['abandoned', 'lost', 'community_animal', 'unknown']).optional(),
    someone_helping: z.enum(['yes', 'no', 'unsure']).optional().nullable(),
    // Reporter's answer to the AI photo disclosure (GET /api/meta → ai_photo_disclosure).
    ai_photo_consent: z.boolean().optional().nullable(),
    media_ids: z.array(uuid).max(5).default([]),
    reporter_name: optText(120),
    reporter_phone: z.string().regex(/^\+?[0-9 ()-]{7,20}$/).optional().nullable(),
  })
  .superRefine(coordsRefinement);

export async function createIncident(actor, input) {
  requireUser(actor);
  const v = parse(createIncidentSchema, input);
  const cat = resolveCategory(v.category, v.incident_subtype);
  if (cat.error) throw badRequest(cat.error);
  const hasCoords = v.latitude != null && v.longitude != null;
  // Precision is honest: without coordinates it can never be Exact.
  let locPrecision = v.location_precision ?? (hasCoords ? 'Exact' : v.location_text || v.area_locality ? 'Approximate' : 'Unknown');
  if (!hasCoords && locPrecision === 'Exact') locPrecision = v.location_text || v.area_locality ? 'Approximate' : 'Unknown';

  const row = {
    title: v.title || `${categoryLabel(cat.category)}${cat.incident_subtype ? ` (${subtypeLabel(cat.incident_subtype)})` : ''}${v.animal_type ? ` – ${v.animal_type}` : ''}${v.area_locality ? `, ${v.area_locality}` : ''}`,
    category: cat.category,
    incident_subtype: cat.incident_subtype,
    description: v.description,
    species: v.animal_type ?? null,
    animal_count: v.animal_count ?? null,
    medical_attention_required: v.medical_attention_required,
    location_text: v.location_text ?? null,
    area_locality: v.area_locality ?? null,
    latitude: hasCoords ? v.latitude : null,
    longitude: hasCoords ? v.longitude : null,
    location_precision: locPrecision,
    // An uncertainty radius only makes sense around real coordinates.
    location_uncertainty_m: hasCoords ? v.location_uncertainty_m ?? null : null,
    location_is_sensitive: v.location_is_sensitive,
    incident_date: v.incident_date ?? null,
    incident_time: v.incident_time ?? null,
    incident_date_precision: v.incident_time ? 'Exact' : v.incident_date ? 'DateOnly' : 'Unknown',
    reported_at: new Date().toISOString(),
    reporter_id: actor.userId,
    reporter_type: v.reporter_type,
    additional_information: v.additional_information ?? null,
    age_group: v.approximate_age ?? null,
    injury_or_condition: v.reported_condition ?? null,
    reported_symptoms: v.welfare_status ? { ...v.reported_symptoms, welfare_status: v.welfare_status } : v.reported_symptoms,
    someone_helping: v.someone_helping ?? null,
    ai_photo_consent: v.ai_photo_consent ?? null,
    rescue_status: 'Reported',
    verification_status: 'Unverified',
    source_name: actor.channel === 'mcp' ? 'ResQLink MCP' : 'ResQLink app',
  };
  Object.assign(row, assessCompleteness(row));

  const reporterName = v.reporter_name || actor.displayName || null;
  if (reporterName || v.reporter_phone) {
    const c = must(await db().from('private_contacts').insert({
      display_label: reporterName, full_name: reporterName, phone: v.reporter_phone ?? null, email: actor.email ?? null,
      source_platform: 'ResQLink app', consent_to_publish: false,
    }).select('id').single(), 'Could not save reporter contact');
    row.reporter_contact_id = c.id;
  }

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
  await audit(actor, 'incident.create', 'incident', incident.id, { category: cat.category, has_coords: hasCoords });
  return incident;
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------
/** "true"/"false" query flags (z.coerce.boolean() would turn "false" into true). */
const boolParam = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');
/** One status or a comma-separated list. */
const statusList = z.string().max(300).transform((v, ctx) => {
  const list = [...new Set(v.split(',').map((s) => s.trim()).filter(Boolean))];
  const bad = list.filter((s) => !RESCUE_STATUSES.includes(s));
  if (bad.length || !list.length) {
    ctx.addIssue({ code: 'custom', message: `rescue_status must be one or more of: ${RESCUE_STATUSES.join(', ')}` });
    return z.NEVER;
  }
  return list;
});

export const listQuerySchema = pageQuery.extend({
  category: categoryInput.optional(),
  incident_subtype: z.enum(SUBTYPES).optional(),
  rescue_status: statusList.optional(),
  verification_status: z.enum(VERIFICATION_STATUSES).optional(),
  medical_attention_required: z.enum(['Yes', 'No', 'Unsure']).optional(),
  scope: z.enum(['active', 'history', 'all']).default('active'),
  mine: boolParam.optional(),
  locality: z.string().max(80).optional(),
  has_coordinates: boolParam.optional(),
});

/** Photo counts per incident (counts only; images stay behind signed URLs). */
async function photoCounts(ids) {
  if (!ids.length) return new Map();
  const { data } = await db().from('incident_media').select('incident_id').in('incident_id', ids);
  const m = new Map();
  for (const r of data ?? []) m.set(r.incident_id, (m.get(r.incident_id) ?? 0) + 1);
  return m;
}

/** Apply the shared category / subtype / status filters to a query. */
function applyFilters(req, q) {
  if (q.scope === 'active') req = req.in('rescue_status', ACTIVE_STATUSES);
  if (q.scope === 'history') req = req.in('rescue_status', ['Rescued', 'Closed']);
  if (q.category) {
    req = req.eq('category', q.category.category);
    const sub = q.incident_subtype ?? q.category.subtype;
    if (sub) req = req.eq('incident_subtype', sub);
  } else if (q.incident_subtype) req = req.eq('incident_subtype', q.incident_subtype);
  if (q.rescue_status) req = req.in('rescue_status', q.rescue_status);
  return req;
}

export async function listIncidents(actor, query) {
  const q = parse(listQuerySchema, query);
  if (q.mine) requireUser(actor);
  const [from, to] = range(q);
  let req = db().from('incidents').select(COLS, { count: 'exact' }).order('reported_at', { ascending: false, nullsFirst: false });
  if (q.mine) req = req.eq('reporter_id', actor.userId);
  req = applyFilters(req, q);
  if (q.verification_status) req = req.eq('verification_status', q.verification_status);
  if (q.medical_attention_required) req = req.eq('medical_attention_required', q.medical_attention_required);
  if (q.locality) req = req.ilike('area_locality', `%${q.locality.replace(/[%_,()]/g, '')}%`);
  if (q.has_coordinates === true) req = req.not('latitude', 'is', null);
  if (q.has_coordinates === false) req = req.is('latitude', null);
  const { data, error, count } = await req.range(from, to);
  if (error) throw must({ error }, 'Could not list incidents');
  const [localities, photos, myAssignments] = await Promise.all([
    verifiedLocalityIndex(),
    photoCounts(data.map((i) => i.id)),
    actor?.isVerifiedRescuer && actor.rescuer?.id && data.length
      ? db().from('rescue_assignments').select('incident_id, status').eq('rescuer_id', actor.rescuer.id).in('incident_id', data.map((i) => i.id))
      : Promise.resolve({ data: null }),
  ]);
  const assignmentByIncident = new Map((myAssignments?.data ?? []).map((a) => [a.incident_id, a.status]));
  return {
    data: data.map((i) => ({
      ...toPublicIncident(i, actor, localities),
      photo_count: photos.get(i.id) ?? 0,
      ...(actor?.isVerifiedRescuer ? { my_assignment_status: assignmentByIncident.get(i.id) ?? null } : {}),
    })),
    page: q.page, page_size: q.page_size, total: count,
  };
}

export async function getIncidentRow(id) {
  parse(uuid, id);
  const row = must(await db().from('incidents').select(COLS).eq('id', id).maybeSingle(), 'Could not load incident');
  if (!row) throw notFound('Incident not found');
  return row;
}

export async function getIncident(actor, id) {
  const row = await getIncidentRow(id);
  const [localities, photos] = await Promise.all([verifiedLocalityIndex(), photoCounts([id])]);
  const out = toPublicIncident(row, actor, localities);
  out.photo_count = photos.get(id) ?? 0;
  const own = actor?.userId && row.reporter_id === actor.userId;
  if (own || isOperator(actor)) {
    const [{ data: history }, { data: ai }, { data: media }] = await Promise.all([
      db().from('incident_status_history').select('field, from_value, to_value, note, channel, created_at')
        .eq('incident_id', id).order('created_at'),
      db().from('ai_assessments').select(ASSESSMENT_COLUMNS)
        .eq('incident_id', id).order('created_at', { ascending: false }).limit(1),
      db().from('incident_media').select('id, storage_bucket, storage_path, media_type, mime_type, contains_pii, contains_sensitive_content')
        .eq('incident_id', id),
    ]);
    out.status_history = history ?? [];
    out.ai_assessment = presentAssessment(ai?.[0], row, { operatorView: isOperator(actor) });
    out.media = await signedUrlsForMedia(media ?? []);
  }
  const assignedToMe = Boolean(actor?.rescuer?.id && actor.isVerifiedRescuer && row.assigned_rescuer_id === actor.rescuer.id);
  if (own || isAdmin(actor) || assignedToMe) {
    out.reporter = await reporterContact(id, row.reporter_id);
    if (!own && out.reporter) await audit(actor, 'incident.reporter_contact_view', 'incident', id).catch(() => {});
  }
  if (isOperator(actor)) {
    const { data: assignments } = await db()
      .from('rescue_assignments')
      .select('id, rescuer_id, status, distance_km, offered_at, responded_at, rescuers(name)')
      .eq('incident_id', id);
    out.assignments = (assignments ?? []).map((a) => ({ ...a, rescuer_name: a.rescuers?.name, rescuers: undefined }));
    if (actor.rescuer?.id) {
      out.my_assignment_status = out.assignments.find((a) => a.rescuer_id === actor.rescuer.id)?.status ?? null;
    }
  }
  return out;
}

async function reporterContact(incidentId, reporterId) {
  const { data } = await db().from('incidents')
    .select('private_contacts(full_name, phone, whatsapp_number, email)').eq('id', incidentId).maybeSingle();
  const c = data?.private_contacts ?? null;
  let name = c?.full_name ?? null;
  let email = c?.email ?? null;
  if (reporterId && (!name || !email)) {
    const { data: profile } = await db().from('profiles').select('display_name').eq('id', reporterId).maybeSingle();
    name = name ?? profile?.display_name ?? null;
    if (!email) {
      const { data: u } = await db().auth.admin.getUserById(reporterId);
      email = u?.user?.email ?? null;
    }
  }
  const out = Object.fromEntries(Object.entries({ name, phone: c?.phone ?? null, whatsapp: c?.whatsapp_number ?? null, email }).filter(([, v]) => v));
  return Object.keys(out).length ? out : null;
}

/** Assessment history (operators): newest first. Never triggers a new assessment. */
export async function listAssessments(actor, id) {
  requireOperator(actor);
  const row = await getIncidentRow(id);
  const data = must(await db().from('ai_assessments').select(ASSESSMENT_COLUMNS).eq('incident_id', id)
    .order('created_at', { ascending: false }).limit(20), 'Could not load assessments');
  return { data: data.map((a) => presentAssessment(a, row, { operatorView: true })) };
}

/**
 * GeoJSON for the map. Features: incidents with their own coordinates (exact or
 * approximate) and incidents whose locality has a VERIFIED reference centre
 * (approximate, with radius_m). Unlocated incidents are counted in meta and
 * remain available from GET /api/incidents.
 */
export async function incidentsGeoJSON(actor, query) {
  const q = parse(
    z.object({
      scope: z.enum(['active', 'history', 'all']).default('active'),
      category: categoryInput.optional(),
      incident_subtype: z.enum(SUBTYPES).optional(),
      rescue_status: statusList.optional(),
      bbox: z.string().regex(/^-?d+(.d+)?(,-?d+(.d+)?){3}$/).optional(),
    }),
    query,
  );
  const req = applyFilters(db().from('incidents').select(COLS), q).order('reported_at', { ascending: false, nullsFirst: false }).limit(2000);
  const [rows, localities] = await Promise.all([must(await req, 'Could not load map data'), verifiedLocalityIndex()]);
  const bbox = q.bbox?.split(',').map(Number);
  const inBox = (p) => !bbox || (p.longitude >= bbox[0] && p.longitude <= bbox[2] && p.latitude >= bbox[1] && p.latitude <= bbox[3]);
  const counts = { exact: 0, approximate: 0, unlocated: 0 };
  const features = [];
  for (const r of rows) {
    const p = toPublicIncident(r, actor, localities);
    counts[p.location_display] += 1;
    if (!p.map_position || !inBox(p.map_position)) continue;
    const pos = p.map_position;
    features.push({
      type: 'Feature',
      id: p.id,
      geometry: { type: 'Point', coordinates: [pos.longitude, pos.latitude] },
      properties: {
        layer: 'incidents',
        id: p.id, title: p.title, category: p.category, category_label: p.category_label,
        incident_subtype: p.incident_subtype, animal_type: p.animal_type,
        rescue_status: p.rescue_status, verification_status: p.verification_status,
        medical_attention_required: p.medical_attention_required,
        location_precision: p.location_precision, area_locality: p.area_locality,
        position_kind: pos.kind, radius_m: pos.radius_m, position_source: pos.source,
        reported_at: p.reported_at,
      },
    });
  }
  return {
    type: 'FeatureCollection',
    features,
    meta: {
      records_without_coordinates: rows.filter((r) => r.latitude == null).length,
      exact: counts.exact,
      approximate: counts.approximate,
      unlocated: counts.unlocated,
      truncated: rows.length === 2000,
    },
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
