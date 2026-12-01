import { z } from 'zod';
import { db } from '../supabase.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { must, notFound } from '../lib/errors.js';
import { requireAdmin } from '../lib/actor.js';
import { coordsRefinement, lat, lng, optText, pageQuery, parse, range, text, uuid } from '../lib/validate.js';

export const FACILITY_TYPES = ['Veterinary Clinic', 'Animal Shelter', 'Boarding Facility', 'Rescue Organisation', 'NGO', 'Rescue Center', 'ABC / Sterilization Center', 'Other'];
const COLS = 'id, external_key, name, facility_type, address, area_locality, city, latitude, longitude, location_precision, public_phone, public_email, website_url, operating_hours, emergency_24x7, services, species_accepted, capacity, availability, verification_status, completeness_status, source_name, created_at, updated_at';

export const listFacilityQuery = pageQuery.extend({
  facility_type: z.enum(FACILITY_TYPES).optional(),
  service: z.string().max(60).optional(),
  emergency_24x7: z.coerce.boolean().optional(),
  locality: z.string().max(80).optional(),
  verified_only: z.coerce.boolean().optional(),
});

export async function listFacilities(_actor, query) {
  const q = parse(listFacilityQuery, query);
  const [from, to] = range(q);
  let req = db().from('facilities').select(COLS, { count: 'exact' }).order('name');
  if (q.facility_type) req = req.eq('facility_type', q.facility_type);
  if (q.service) req = req.contains('services', [q.service]);
  if (q.emergency_24x7 !== undefined) req = req.eq('emergency_24x7', q.emergency_24x7);
  if (q.locality) req = req.ilike('area_locality', `%${q.locality.replace(/[%_,()]/g, '')}%`);
  if (q.verified_only) req = req.eq('verification_status', 'Verified');
  const { data, error, count } = await req.range(from, to);
  if (error) must({ error }, 'Could not list facilities');
  return { data, page: q.page, page_size: q.page_size, total: count };
}

export async function getFacility(_actor, id) {
  parse(uuid, id);
  const f = must(await db().from('facilities').select(COLS).eq('id', id).maybeSingle(), 'Could not load facility');
  if (!f) throw notFound('Facility not found');
  return f;
}

export const nearbyFacilitySchema = z.object({
  latitude: lat,
  longitude: lng,
  facility_types: z.array(z.enum(FACILITY_TYPES)).default([]),
  services: z.array(z.string().max(60)).max(10).default([]),
  radius_km: z.number().min(0.5).max(100).optional(),
  limit: z.number().int().min(1).max(50).default(10),
});

/** Facility search is public information; expands radius when nothing is found. */
export async function findNearbyFacilities(_actor, input) {
  const v = parse(nearbyFacilitySchema, input);
  const radii = v.radius_km ? [v.radius_km] : config.searchRadiiKm;
  const searched = [];
  for (const radius of radii) {
    searched.push(radius);
    const { data, error } = await db().rpc('find_nearby_facilities', {
      p_lat: v.latitude, p_lng: v.longitude, p_radius_km: radius,
      p_types: v.facility_types, p_services: v.services, p_limit: v.limit,
    });
    if (error) must({ error }, 'Facility search failed');
    if (data.length) return { radius_km: radius, radii_searched: searched, results: data };
  }
  return { radius_km: radii.at(-1), radii_searched: searched, results: [] };
}

const facilityBase = z.object({
    name: text(160).pipe(z.string().min(2)),
    facility_type: z.enum(FACILITY_TYPES),
    address: optText(400),
    area_locality: optText(120),
    latitude: lat.optional().nullable(),
    longitude: lng.optional().nullable(),
    public_phone: optText(40),
    public_email: z.email().optional().nullable(),
    website_url: z.url().max(300).optional().nullable(),
    operating_hours: optText(200),
    emergency_24x7: z.boolean().optional(),
    services: z.array(text(60)).max(20).optional(),
    species_accepted: z.array(text(30)).max(10).optional(),
    capacity: z.number().int().min(0).max(10000).optional().nullable(),
    availability: z.enum(['Available', 'Limited', 'Full', 'Closed', 'Unknown']).optional(),
    verification_status: z.enum(['Unverified', 'Reviewed', 'Verified']).optional(),
  });
export const facilitySchema = facilityBase.superRefine(coordsRefinement);

function withPrecision(v) {
  if (v.latitude !== undefined) {
    v.location_precision = v.latitude != null ? 'Exact' : v.address || v.area_locality ? 'Approximate' : 'Unknown';
  }
  return v;
}

export async function createFacility(actor, input) {
  requireAdmin(actor);
  const v = withPrecision(parse(facilitySchema, input));
  const row = must(await db().from('facilities').insert({ ...v, source_name: 'ResQLink admin' }).select(COLS).single(), 'Could not create facility');
  await audit(actor, 'facility.create', 'facility', row.id);
  return row;
}

export async function updateFacility(actor, id, input) {
  requireAdmin(actor);
  parse(uuid, id);
  const v = withPrecision(parse(facilityBase.partial().superRefine(coordsRefinement), input));
  const row = must(await db().from('facilities').update(v).eq('id', id).select(COLS).maybeSingle(), 'Could not update facility');
  if (!row) throw notFound('Facility not found');
  await audit(actor, 'facility.update', 'facility', id, { fields: Object.keys(v) });
  return row;
}
