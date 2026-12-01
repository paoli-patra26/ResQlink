import 'dotenv/config';
import { db } from '../src/supabase.js';

const DRY = process.argv.includes('--dry-run');
const UA = 'ResQLink-facility-import/1.0';
const ENDPOINT = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const QUERY = `[out:json][timeout:90];
area["name"="Bengaluru"]["boundary"="administrative"]->.a;
(nwr["amenity"="veterinary"](area.a);nwr["amenity"="animal_shelter"](area.a););
out tags center;`;

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function typeOf(t) {
  if (t.amenity === 'veterinary') return 'Veterinary Clinic';
  if (t.animal_shelter === 'wildlife' || /rescue|rehab/i.test(t.name ?? '')) return 'Rescue Center';
  return 'Animal Shelter';
}

function servicesOf(t) {
  const s = [];
  if (t.amenity === 'veterinary') s.push(/hospital/i.test(t.name ?? '') ? 'Veterinary Hospital' : 'Veterinary Care');
  if (t.amenity === 'animal_shelter') s.push('Shelter');
  if (t.animal_shelter === 'wildlife') s.push('Wildlife Rescue');
  if (t.animal_shelter === 'rescue' || /rescue/i.test(t.name ?? '')) s.push('Animal Rescue');
  if (t.animal_shelter === 'adoption') s.push('Adoption');
  if (t.emergency === 'yes' || t.opening_hours === '24/7') s.push('24-hour emergency');
  return s;
}

function addressOf(t) {
  if (t['addr:full']) return t['addr:full'];
  const parts = [[t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '), t['addr:suburb'], t['addr:city'], t['addr:postcode']].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

const res = await fetch(ENDPOINT, {
  method: 'POST',
  headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ data: QUERY }),
});
if (!res.ok) throw new Error(`Overpass request failed: ${res.status}`);
const data = await res.json();
const snapshot = data.osm3s?.timestamp_osm_base ?? new Date().toISOString();

const { data: existing, error } = await db().from('facilities').select('external_key, name');
if (error) throw error;
const otherNames = new Set(existing.filter((f) => !String(f.external_key ?? '').startsWith('osm:')).map((f) => norm(f.name)));

const rows = [];
const skipped = { unnamed: 0, noCoordinates: 0, sameNameAsExisting: 0, duplicate: 0 };
const seen = new Set();
for (const e of data.elements) {
  const t = e.tags ?? {};
  const lat = e.lat ?? e.center?.lat;
  const lon = e.lon ?? e.center?.lon;
  if (!t.name) { skipped.unnamed++; continue; }
  if (lat == null || lon == null) { skipped.noCoordinates++; continue; }
  if (otherNames.has(norm(t.name))) { skipped.sameNameAsExisting++; continue; }
  const dupKey = `${norm(t.name)}|${lat.toFixed(4)}|${lon.toFixed(4)}`;
  if (seen.has(dupKey)) { skipped.duplicate++; continue; }
  seen.add(dupKey);
  const address = addressOf(t);
  const phone = t.phone || t['contact:phone'] || null;
  rows.push({
    external_key: `osm:${e.type}/${e.id}`,
    name: t.name,
    facility_type: typeOf(t),
    address,
    area_locality: t['addr:suburb'] || t['addr:district'] || null,
    city: 'Bengaluru',
    latitude: lat,
    longitude: lon,
    location_precision: 'Exact',
    public_phone: phone,
    website_url: t.website || t['contact:website'] || null,
    operating_hours: t.opening_hours || null,
    emergency_24x7: t.opening_hours === '24/7' || t.emergency === 'yes' ? true : null,
    services: servicesOf(t),
    species_accepted: [],
    verification_status: 'Unverified',
    completeness_status: address || phone ? 'Sufficient' : 'Insufficient',
    availability: 'Unknown',
    source_name: 'OpenStreetMap (ODbL)',
    source_timestamp: snapshot,
    notes: `https://www.openstreetmap.org/${e.type}/${e.id}`,
  });
}

console.log(JSON.stringify({ fetched: data.elements.length, toUpsert: rows.length, skipped, osmSnapshot: snapshot, byType: rows.reduce((a, r) => ({ ...a, [r.facility_type]: (a[r.facility_type] ?? 0) + 1 }), {}) }, null, 1));
if (DRY) process.exit(0);
const { error: upErr, count } = await db().from('facilities').upsert(rows, { onConflict: 'external_key', count: 'exact' });
if (upErr) throw upErr;
console.log(`upserted ${count ?? rows.length} facilities`);
process.exit(0);
