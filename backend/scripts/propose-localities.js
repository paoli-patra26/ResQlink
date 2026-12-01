#!/usr/bin/env node
/**
 * Propose locality centres for incidents that name a locality but have no coordinates.
 *
 *   npm run localities                       # dry run: look up + print proposals
 *   npm run localities -- --commit           # save proposals as **Unverified**
 *   npm run localities -- --list             # show the reference table
 *   npm run localities -- --verify "Begur" "KR Puram" --by admin@example.com
 *   npm run localities -- --reject "Puttaparthy" --by admin@example.com
 *
 * Source: OpenStreetMap Nominatim (public data, ODbL). Only locality NAMES are sent;
 * no incident text, reporter data or IDs. 1 request/second, generic User-Agent.
 *
 * This script NEVER marks anything Verified on its own. Only --verify with a named
 * admin account does, after a person has checked the proposal. Only Verified entries
 * are used by the API, and only to draw an approximate circle; incident rows are
 * never changed.
 */
import 'dotenv/config';
import { db } from '../src/supabase.js';
import { localityKey } from '../src/services/localities.js';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const UA = 'ResQLink-locality-proposals/0.1 (hackathon prototype)';
const MIN_R = 500;
const MAX_R = 5000;

function haversineM(a, b) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

async function geocode(name, city) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({ q: `${name}, ${city || 'Bengaluru'}, India`, format: 'jsonv2', limit: '1', countrycodes: 'in', addressdetails: '1' });
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' } });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const [hit] = await res.json();
  if (!hit) return null;
  const lat = Number(hit.lat);
  const lng = Number(hit.lon);
  // Radius = half the diagonal of OSM's bounding box, clamped. Unknown size → MAX_R (more uncertainty, not less).
  let radius = MAX_R;
  if (Array.isArray(hit.boundingbox)) {
    const [s, n, w, e] = hit.boundingbox.map(Number);
    radius = Math.round(haversineM([s, w], [n, e]) / 2);
  }
  radius = Math.min(MAX_R, Math.max(MIN_R, radius));
  const a = hit.address ?? {};
  return {
    latitude: lat, longitude: lng, radius_m: radius,
    region: [a.city || a.town || a.village || a.county, a.state_district, a.state].filter(Boolean).join(', ') || null,
    source: 'OpenStreetMap Nominatim',
    source_ref: `${hit.osm_type}/${hit.osm_id}`,
    notes: `OSM match: "${hit.display_name}" (type ${hit.addresstype ?? hit.type}). Proposed automatically; check before verifying.`,
  };
}

async function adminId(email) {
  if (!email) throw new Error('--by <admin email> is required');
  const { data, error } = await db().from('profiles').select('id, role, email').ilike('email', email).maybeSingle();
  if (error || !data) throw new Error(`No profile for ${email}`);
  if (data.role !== 'admin') throw new Error(`${email} is not an admin`);
  return data.id;
}

async function setStatus(names, status) {
  const by = await adminId(args[args.indexOf('--by') + 1]);
  for (const n of names) {
    const patch = status === 'Verified'
      ? { verification_status: 'Verified', verified_by: by, verified_at: new Date().toISOString() }
      : { verification_status: status, verified_by: null, verified_at: null };
    const { data, error } = await db().from('locality_reference').update({ ...patch, updated_at: new Date().toISOString() })
      .eq('name_key', localityKey(n)).select('name').maybeSingle();
    console.log(error ? `✗ ${n}: ${error.message}` : data ? `✓ ${data.name} → ${status}` : `✗ ${n}: not in the reference table`);
    if (!error && data) await db().from('audit_logs').insert({ actor_id: by, actor_role: 'admin', channel: 'system', action: 'locality.review', entity_type: 'locality_reference', details: { name: data.name, status } });
  }
}

const namesAfter = (f) => { const i = args.indexOf(f); const out = []; for (let j = i + 1; j < args.length && !args[j].startsWith('--'); j++) out.push(args[j]); return out; };

if (flag('--verify')) await setStatus(namesAfter('--verify'), 'Verified');
else if (flag('--reject')) await setStatus(namesAfter('--reject'), 'Rejected');
else if (flag('--list')) {
  const { data } = await db().from('locality_reference').select('name, region, latitude, longitude, radius_m, source_ref, verification_status').order('name');
  console.table(data);
} else {
  const commit = flag('--commit');
  const { data: incs, error } = await db().from('incidents').select('area_locality, city').is('latitude', null).not('area_locality', 'is', null);
  if (error) throw error;
  const { data: existing } = await db().from('locality_reference').select('name_key');
  const have = new Set((existing ?? []).map((r) => r.name_key));
  const wanted = new Map();
  for (const i of incs) { const k = localityKey(i.area_locality); if (!have.has(k) && !wanted.has(k)) wanted.set(k, i); }
  console.log(`${wanted.size} localit${wanted.size === 1 ? 'y' : 'ies'} without a reference entry${commit ? '' : ' (dry run)'}\n`);
  for (const [, i] of wanted) {
    await new Promise((r) => setTimeout(r, 1100)); // Nominatim policy: max 1 request/second
    let p;
    try { p = await geocode(i.area_locality, i.city); } catch (e) { console.log(`✗ ${i.area_locality}: ${e.message}`); continue; }
    if (!p) { console.log(`– ${i.area_locality}: no OSM match (stays unlocated)`); continue; }
    console.log(`? ${i.area_locality.padEnd(18)} ${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}  ±${p.radius_m} m  ${p.region ?? ''}  [${p.source_ref}]`);
    if (commit) {
      const { error: e } = await db().from('locality_reference').insert({ name: i.area_locality, ...p, verification_status: 'Unverified' });
      if (e) console.log(`  ✗ not saved: ${e.message}`);
    }
  }
  console.log(commit ? '\nSaved as Unverified. Review each, then: npm run localities -- --verify "<name>" ... --by <admin email>' : '\nDry run. Add --commit to save as Unverified.');
}
