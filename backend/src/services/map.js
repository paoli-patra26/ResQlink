import { z } from 'zod';
import { db } from '../supabase.js';
import { must } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { incidentsGeoJSON } from './incidents.js';
import { toPublicRescuer } from './rescuers.js';
import { toPublicPost } from './community.js';

export const LAYERS = ['incidents', 'community', 'adoptions', 'facilities', 'rescuers'];

const feature = (layer, lat, lng, props) => ({
  type: 'Feature', id: props.id, geometry: { type: 'Point', coordinates: [lng, lat] }, properties: { layer, ...props },
});

/**
 * All five map layers as GeoJSON FeatureCollections. Only rows with real stored
 * coordinates become markers; each layer reports how many records have none.
 */
export async function mapLayers(actor, query) {
  const q = parse(z.object({
    layers: z.string().optional(),
    incident_scope: z.enum(['active', 'history', 'all']).default('active'),
  }), query);
  const want = new Set(q.layers ? q.layers.split(',').filter((l) => LAYERS.includes(l)) : LAYERS);
  const out = {};

  const jobs = [];
  if (want.has('incidents')) jobs.push(incidentsGeoJSON(actor, { scope: q.incident_scope }).then((fc) => { out.incidents = fc; }));

  if (want.has('community')) jobs.push((async () => {
    const rows = must(await db().from('community_posts').select('*').in('status', ['Open', 'Partially fulfilled']).limit(1000), 'map: community');
    const withC = rows.filter((r) => r.latitude != null);
    out.community = {
      type: 'FeatureCollection',
      features: withC.map((r) => { const p = toPublicPost(r, actor); return feature('community', p.latitude, p.longitude, { id: p.id, title: p.title, post_type: p.post_type, post_type_label: p.post_type_label, status: p.status, urgency: p.urgency, location_precision: p.location_precision }); }),
      meta: { records_without_coordinates: rows.length - withC.length },
    };
  })());

  if (want.has('adoptions')) jobs.push((async () => {
    const rows = must(await db().from('adoption_listings').select('id, listing_type, animal_name, species, status, latitude, longitude, location_precision, area_locality').in('status', ['Available', 'On hold']).limit(1000), 'map: adoptions');
    const withC = rows.filter((r) => r.latitude != null);
    out.adoptions = {
      type: 'FeatureCollection',
      features: withC.map((r) => feature('adoptions', r.latitude, r.longitude, { id: r.id, listing_type: r.listing_type, animal_name: r.animal_name, animal_type: r.species, status: r.status, location_precision: r.location_precision, area_locality: r.area_locality })),
      meta: { records_without_coordinates: rows.length - withC.length },
    };
  })());

  if (want.has('facilities')) jobs.push((async () => {
    const rows = must(await db().from('facilities').select('id, name, facility_type, latitude, longitude, location_precision, emergency_24x7, availability, verification_status, area_locality').limit(2000), 'map: facilities');
    const withC = rows.filter((r) => r.latitude != null);
    out.facilities = {
      type: 'FeatureCollection',
      features: withC.map((r) => feature('facilities', r.latitude, r.longitude, { id: r.id, name: r.name, facility_type: r.facility_type, emergency_24x7: r.emergency_24x7, availability: r.availability, verification_status: r.verification_status, location_precision: r.location_precision })),
      meta: { records_without_coordinates: rows.length - withC.length },
    };
  })());

  if (want.has('rescuers')) jobs.push((async () => {
    const rows = must(await db().from('rescuers').select('*').eq('is_active', true).eq('verification_status', 'Verified').limit(2000), 'map: rescuers');
    const withC = rows.filter((r) => r.latitude != null);
    out.rescuers = {
      type: 'FeatureCollection',
      features: withC.map((r) => { const p = toPublicRescuer(r, actor); return feature('rescuers', p.latitude, p.longitude, { id: p.id, name: p.name, rescuer_type: p.rescuer_type, is_available: p.is_available, skills: p.skills, location_precision: p.location_precision }); }),
      meta: { records_without_coordinates: rows.length - withC.length },
    };
  })());

  await Promise.all(jobs);
  return { layers: out };
}
