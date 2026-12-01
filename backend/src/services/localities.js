import { z } from 'zod';
import { db } from '../supabase.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden, must, notFound } from '../lib/errors.js';
import { requireAdmin } from '../lib/actor.js';
import { lat, lng, optText, parse, text, uuid } from '../lib/validate.js';

/**
 * Locality reference points. They are used ONLY to draw an approximate
 * position (an uncertainty circle) for incidents that name a locality but
 * have no coordinates, and only when a human has marked the entry Verified.
 * They are never written into incident rows and never used for dispatch.
 */
export const localityKey = (s) => (s ? String(s).trim().replace(/\s+/g, ' ').toLowerCase() : null);

const COLS = 'id, name, name_key, region, latitude, longitude, radius_m, source, source_ref, verification_status, verified_at, notes, created_at, updated_at';
const TTL_MS = 60_000;
let cache = { at: 0, map: null };

/** Map name_key → verified locality. Cached briefly; invalidated on admin edits. */
export async function verifiedLocalityIndex() {
  if (cache.map && Date.now() - cache.at < TTL_MS) return cache.map;
  const rows = must(
    await db().from('locality_reference').select(COLS).eq('verification_status', 'Verified').limit(5000),
    'Could not load locality reference',
  );
  cache = { at: Date.now(), map: new Map(rows.map((r) => [r.name_key, r])) };
  return cache.map;
}
export function invalidateLocalityCache() { cache = { at: 0, map: null }; }

export async function listLocalities(actor, query) {
  requireAdmin(actor);
  const q = parse(z.object({ verification_status: z.enum(['Unverified', 'Verified', 'Rejected']).optional() }), query);
  let req = db().from('locality_reference').select(COLS).order('name');
  if (q.verification_status) req = req.eq('verification_status', q.verification_status);
  return { data: must(await req, 'Could not list localities') };
}

const createSchema = z.object({
  name: text(120).pipe(z.string().min(2)),
  region: optText(120),
  latitude: lat,
  longitude: lng,
  radius_m: z.number().int().min(100).max(25000),
  source: text(200).pipe(z.string().min(2, 'A source is required (e.g. OpenStreetMap relation/…)')),
  source_ref: optText(300),
  notes: optText(1000),
});

export async function createLocality(actor, input) {
  requireAdmin(actor);
  const v = parse(createSchema, input);
  const row = must(await db().from('locality_reference').insert({ ...v, verification_status: 'Unverified' }).select(COLS).single(), 'Could not save locality');
  await audit(actor, 'locality.create', 'locality_reference', row.id, { name: row.name, source: row.source });
  return row;
}

const reviewSchema = z.object({
  verification_status: z.enum(['Verified', 'Rejected', 'Unverified']).optional(),
  radius_m: z.number().int().min(100).max(25000).optional(),
  notes: optText(1000),
});

export async function reviewLocality(actor, id, input) {
  requireAdmin(actor);
  parse(uuid, id);
  const v = parse(reviewSchema, input);
  if (!Object.keys(v).length) throw badRequest('Nothing to change');
  const patch = { ...v, updated_at: new Date().toISOString() };
  if (v.verification_status === 'Verified') Object.assign(patch, { verified_by: actor.userId, verified_at: new Date().toISOString() });
  if (v.verification_status && v.verification_status !== 'Verified') Object.assign(patch, { verified_by: null, verified_at: null });
  if (!actor.userId) throw forbidden('A signed-in administrator must verify localities');
  const row = must(await db().from('locality_reference').update(patch).eq('id', id).select(COLS).maybeSingle(), 'Could not update locality');
  if (!row) throw notFound('Locality not found');
  invalidateLocalityCache();
  await audit(actor, 'locality.review', 'locality_reference', id, v);
  return row;
}
