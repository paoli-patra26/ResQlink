import { z } from 'zod';
import { db } from '../supabase.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { must, notFound } from '../lib/errors.js';
import { requireAdmin } from '../lib/actor.js';
import { boolParam, coordsRefinement, lat, lng, optText, pageQuery, parse, range, text, uuid } from '../lib/validate.js';
import { signedUrlsForMedia } from './uploads.js';

/**
 * Adoption / fostering / rehoming DISCOVERY only.
 * Applications happen in the team's existing Google Form (outside ResQLink);
 * nothing about applicants is stored here.
 */
export const LISTING_TYPES = ['Adoption', 'Fostering', 'Rehoming'];
export const LISTING_STATUSES = ['Available', 'On hold', 'Adopted', 'Closed'];

const COLS = 'id, listing_type, animal_name, species, breed, age_text, gender, vaccination_status, sterilization_status, health_notes, medical_history, temperament_notes, description, area_locality, city, latitude, longitude, location_precision, status, verification_status, image_reference, public_contact_note, posted_at, created_at, updated_at';

/** Google Form link. Prefilled only if the real entry IDs are configured — never guessed. */
export function applicationUrl(listing) {
  if (!config.adoptionFormUrl) return null;
  const params = new URLSearchParams();
  if (config.adoptionFormEntryListingId) params.set(config.adoptionFormEntryListingId, listing.id);
  if (config.adoptionFormEntryAnimalName && listing.animal_name) params.set(config.adoptionFormEntryAnimalName, listing.animal_name);
  if (config.adoptionFormEntryType) params.set(config.adoptionFormEntryType, listing.listing_type);
  if (![...params.keys()].length) return config.adoptionFormUrl;
  params.set('usp', 'pp_url');
  return `${config.adoptionFormUrl}${config.adoptionFormUrl.includes('?') ? '&' : '?'}${params}`;
}

function shape(l, media = []) {
  return {
    ...l,
    animal_type: l.species,
    location_precision: l.location_precision,
    photos: media,
    application: {
      method: 'external_google_form',
      url: applicationUrl(l),
      prefilled: !!(config.adoptionFormEntryListingId || config.adoptionFormEntryAnimalName || config.adoptionFormEntryType),
      note: 'Applications are handled by the ResQLink team outside the app. Submitting the form does not reserve the animal.',
    },
  };
}

async function photosFor(listingIds) {
  if (!listingIds.length) return new Map();
  const { data } = await db().from('incident_media')
    .select('id, adoption_listing_id, storage_bucket, storage_path, media_type, mime_type')
    .in('adoption_listing_id', listingIds).eq('contains_pii', false).eq('media_type', 'image');
  const signed = await signedUrlsForMedia(data ?? []);
  const map = new Map();
  (data ?? []).forEach((m, i) => {
    if (!map.has(m.adoption_listing_id)) map.set(m.adoption_listing_id, []);
    map.get(m.adoption_listing_id).push(signed[i]);
  });
  return map;
}

export const listListingQuery = pageQuery.extend({
  listing_type: z.enum(LISTING_TYPES).optional(),
  status: z.enum([...LISTING_STATUSES, 'Pending', 'Fostered', 'Unknown']).optional(),
  species: z.string().max(40).optional(),
  gender: z.enum(['Male', 'Female', 'Unknown']).optional(),
  locality: z.string().max(80).optional(),
  include_closed: boolParam.optional(),
});

export async function listListings(_actor, query) {
  const q = parse(listListingQuery, query);
  const [from, to] = range(q);
  let req = db().from('adoption_listings').select(COLS, { count: 'exact' }).order('posted_at', { ascending: false, nullsFirst: false });
  if (q.status) req = req.eq('status', q.status);
  else if (!q.include_closed) req = req.in('status', ['Available', 'On hold']);
  if (q.listing_type) req = req.eq('listing_type', q.listing_type);
  if (q.species) req = req.ilike('species', q.species.replace(/[%_,()]/g, ''));
  if (q.gender) req = req.eq('gender', q.gender);
  if (q.locality) req = req.ilike('area_locality', `%${q.locality.replace(/[%_,()]/g, '')}%`);
  const { data, error, count } = await req.range(from, to);
  if (error) must({ error }, 'Could not list listings');
  const photos = await photosFor(data.map((l) => l.id));
  return { data: data.map((l) => shape(l, photos.get(l.id) ?? [])), page: q.page, page_size: q.page_size, total: count };
}

export async function getListing(_actor, id) {
  parse(uuid, id);
  const l = must(await db().from('adoption_listings').select(COLS).eq('id', id).maybeSingle(), 'Could not load listing');
  if (!l) throw notFound('Listing not found');
  const photos = await photosFor([id]);
  return shape(l, photos.get(id) ?? []);
}

const listingBase = z.object({
    listing_type: z.enum(LISTING_TYPES),
    animal_name: optText(80),
    species: text(40).pipe(z.string().min(2)),
    breed: optText(80),
    age_text: optText(40),
    gender: z.enum(['Male', 'Female', 'Unknown']).default('Unknown'),
    vaccination_status: optText(200),
    sterilization_status: optText(100),
    health_notes: optText(1000),
    medical_history: optText(2000),
    temperament_notes: optText(1000),
    description: text(4000).pipe(z.string().min(5)),
    area_locality: optText(120),
    latitude: lat.optional().nullable(),
    longitude: lng.optional().nullable(),
    status: z.enum(LISTING_STATUSES).default('Available'),
    public_contact_note: optText(300),
    media_ids: z.array(uuid).max(8).optional(),
  });
export const listingSchema = listingBase.superRefine(coordsRefinement);

async function attachPhotos(actor, listingId, ids = []) {
  if (!ids.length) return;
  await db().from('incident_media').update({ adoption_listing_id: listingId }).in('id', ids).eq('uploaded_by', actor.userId);
  const { data } = await db().from('incident_media').select('storage_path').eq('adoption_listing_id', listingId).limit(1);
  if (data?.[0]) await db().from('adoption_listings').update({ image_reference: data[0].storage_path }).eq('id', listingId);
}

export async function createListing(actor, input) {
  requireAdmin(actor);
  const { media_ids, ...v } = parse(listingSchema, input);
  const hasCoords = v.latitude != null;
  const row = must(await db().from('adoption_listings').insert({
    ...v, latitude: hasCoords ? v.latitude : null, longitude: hasCoords ? v.longitude : null,
    location_precision: hasCoords ? 'Exact' : v.area_locality ? 'Approximate' : 'Unknown',
    created_by: actor.userId, posted_at: new Date().toISOString(), completeness_status: 'Sufficient',
    verification_status: 'Verified', source_name: 'ResQLink admin',
  }).select('id').single(), 'Could not create listing');
  await attachPhotos(actor, row.id, media_ids);
  await audit(actor, 'listing.create', 'adoption_listing', row.id);
  return getListing(actor, row.id);
}

export async function updateListing(actor, id, input) {
  requireAdmin(actor);
  parse(uuid, id);
  const { media_ids, ...v } = parse(listingBase.partial().superRefine(coordsRefinement), input);
  // zod 4 still fills .default() values after .partial(); only update keys the caller sent.
  for (const k of Object.keys(v)) if (!Object.hasOwn(input ?? {}, k)) delete v[k];
  if (v.latitude !== undefined) v.location_precision = v.latitude != null ? 'Exact' : 'Approximate';
  const row = must(await db().from('adoption_listings').update(v).eq('id', id).select('id').maybeSingle(), 'Could not update listing');
  if (!row) throw notFound('Listing not found');
  await attachPhotos(actor, id, media_ids);
  await audit(actor, 'listing.update', 'adoption_listing', id, { fields: Object.keys(v) });
  return getListing(actor, id);
}
