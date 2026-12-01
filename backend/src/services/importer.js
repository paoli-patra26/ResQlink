import { assessCompleteness, CATEGORIES, RESCUE_STATUSES, VERIFICATION_STATUSES } from './incidents.js';
import { categoryLabel, normalizeCategory, SUBTYPES } from '../lib/categories.js';
import { cleanText } from '../lib/validate.js';

export const REQUIRED_COLUMNS = ['external_key', 'category', 'description'];
export const IMPORT_COLUMNS = [
  'external_key', 'category', 'incident_subtype', 'description', 'title', 'sub_category', 'animal_type', 'animal_count',
  'breed_or_appearance', 'injury_or_condition', 'medical_attention_required', 'location_text', 'area_locality',
  'city', 'latitude', 'longitude', 'location_precision', 'location_uncertainty_m', 'incident_date', 'incident_time', 'reported_at',
  'rescue_status', 'verification_status', 'additional_information', 'missing_information', 'source_name',
  'source_message_refs', 'image_reference',
];

const NULLISH = new Set(['', 'na', 'n/a', 'null', 'none', 'unknown', '-', 'nil']);
const blank = (v) => v === undefined || v === null || NULLISH.has(String(v).trim().toLowerCase());
const val = (v, max = 5000) => (blank(v) ? null : cleanText(String(v)).slice(0, max));

/** Validates and normalises one CSV row. Returns { row, errors, warnings }. Never fills in missing data. */
export function validateImportRow(raw) {
  const errors = [];
  const warnings = [];
  const r = {};

  r.external_key = val(raw.external_key, 120);
  if (!r.external_key) errors.push('external_key is required');
  else if (!/^[A-Za-z0-9_.:\-/]+$/.test(r.external_key)) errors.push('external_key may only contain letters, digits, _ . : - /');

  // Codes or legacy labels (cruelty, medical, abandoned, lost & found …)
  const cat = normalizeCategory(raw.category);
  if (!cat) errors.push(`category "${raw.category ?? ''}" must be one of: ${CATEGORIES.join(', ')}`);
  r.category = cat?.category;
  const sub = blank(raw.incident_subtype) ? cat?.subtype ?? null : String(raw.incident_subtype).trim().toLowerCase();
  if (sub && !SUBTYPES.includes(sub)) errors.push(`incident_subtype "${raw.incident_subtype}" must be one of: ${SUBTYPES.join(', ')}`);
  else if (sub && cat && cat.category !== 'abandonment_lost_found') errors.push('incident_subtype is only allowed for abandonment_lost_found');
  r.incident_subtype = sub ?? null;

  r.description = val(raw.description);
  if (!r.description) errors.push('description is required');

  r.title = val(raw.title, 200) ?? (r.category ? `${categoryLabel(r.category)}${raw.area_locality && !blank(raw.area_locality) ? `, ${val(raw.area_locality, 120)}` : ''}` : null);
  r.sub_category = val(raw.sub_category, 120);
  r.species = val(raw.animal_type, 60);
  r.breed_or_appearance = val(raw.breed_or_appearance, 200);
  r.injury_or_condition = val(raw.injury_or_condition, 500);

  if (!blank(raw.animal_count)) {
    const n = Number(raw.animal_count);
    if (!Number.isInteger(n) || n < 0 || n > 1000) errors.push(`animal_count "${raw.animal_count}" must be a whole number 0–1000`);
    else r.animal_count = n;
  } else r.animal_count = null;

  const med = String(raw.medical_attention_required ?? '').trim().toLowerCase();
  r.medical_attention_required = { yes: 'Yes', y: 'Yes', true: 'Yes', no: 'No', n: 'No', false: 'No' }[med] ?? 'Unsure';
  if (!blank(raw.medical_attention_required) && r.medical_attention_required === 'Unsure' && med !== 'unsure') {
    warnings.push(`medical_attention_required "${raw.medical_attention_required}" not recognised; stored as Unsure`);
  }

  r.location_text = val(raw.location_text, 500);
  r.area_locality = val(raw.area_locality, 120);
  r.city = val(raw.city, 80) ?? 'Bengaluru';

  const hasLat = !blank(raw.latitude);
  const hasLng = !blank(raw.longitude);
  r.latitude = null;
  r.longitude = null;
  if (hasLat !== hasLng) errors.push('latitude and longitude must both be present or both empty');
  else if (hasLat) {
    const la = Number(raw.latitude);
    const lo = Number(raw.longitude);
    if (!Number.isFinite(la) || la < -90 || la > 90) errors.push(`latitude "${raw.latitude}" invalid`);
    else if (!Number.isFinite(lo) || lo < -180 || lo > 180) errors.push(`longitude "${raw.longitude}" invalid`);
    else {
      r.latitude = la;
      r.longitude = lo;
      // Bangalore sanity check (warn only — the platform may grow beyond it)
      if (la < 12.6 || la > 13.4 || lo < 77.2 || lo > 78.0) warnings.push('coordinates are outside the Bengaluru area — check lat/long are not swapped');
    }
  }
  r.location_uncertainty_m = null;
  if (!blank(raw.location_uncertainty_m)) {
    const m = Number(raw.location_uncertainty_m);
    if (!Number.isInteger(m) || m < 1 || m > 100000) errors.push(`location_uncertainty_m "${raw.location_uncertainty_m}" must be whole metres 1–100000`);
    else if (r.latitude == null) warnings.push('location_uncertainty_m ignored: no coordinates');
    else r.location_uncertainty_m = m;
  }
  const prec = String(raw.location_precision ?? '').trim().toLowerCase();
  const declared = { exact: 'Exact', approximate: 'Approximate', approx: 'Approximate', unknown: 'Unknown' }[prec];
  if (r.latitude != null) r.location_precision = declared === 'Approximate' ? 'Approximate' : 'Exact';
  else {
    if (declared === 'Exact') warnings.push('location_precision Exact without coordinates; stored as Approximate/Unknown');
    r.location_precision = r.location_text || r.area_locality ? 'Approximate' : 'Unknown';
  }

  if (!blank(raw.incident_date)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.incident_date) || Number.isNaN(Date.parse(raw.incident_date))) errors.push(`incident_date "${raw.incident_date}" must be YYYY-MM-DD`);
    else r.incident_date = raw.incident_date;
  } else r.incident_date = null;
  if (!blank(raw.incident_time)) {
    if (!/^\d{2}:\d{2}(:\d{2})?$/.test(raw.incident_time)) errors.push(`incident_time "${raw.incident_time}" must be HH:MM (24h)`);
    else r.incident_time = raw.incident_time;
  } else r.incident_time = null;
  r.incident_date_precision = r.incident_time ? 'Exact' : r.incident_date ? 'DateOnly' : 'Unknown';
  if (r.incident_date) {
    r.incident_occurred_at = r.incident_time ? `${r.incident_date}T${r.incident_time.length === 5 ? `${r.incident_time}:00` : r.incident_time}+05:30` : null;
  }

  if (!blank(raw.reported_at)) {
    const t = Date.parse(raw.reported_at);
    if (Number.isNaN(t)) errors.push(`reported_at "${raw.reported_at}" is not a valid timestamp (ISO 8601, include +05:30)`);
    else r.reported_at = new Date(t).toISOString();
  } else r.reported_at = null;

  const rs = val(raw.rescue_status, 40);
  if (rs) {
    const legacy = { pending: 'Reported' }[rs.toLowerCase()];
    const match = legacy ?? RESCUE_STATUSES.find((s) => s.toLowerCase() === rs.toLowerCase());
    if (!match) errors.push(`rescue_status "${rs}" must be one of: ${RESCUE_STATUSES.join(', ')}`);
    else r.rescue_status = match;
  } else r.rescue_status = 'Unknown';

  const vs = val(raw.verification_status, 40);
  if (vs) {
    const match = VERIFICATION_STATUSES.find((s) => s.toLowerCase() === vs.toLowerCase());
    if (!match) errors.push(`verification_status "${vs}" must be one of: ${VERIFICATION_STATUSES.join(', ')}`);
    else r.verification_status = match;
  } else r.verification_status = 'Unverified';

  r.additional_information = val(raw.additional_information, 3000);
  r.source_name = val(raw.source_name, 120) ?? 'Dataset import';
  r.source_message_refs = blank(raw.source_message_refs) ? [] : String(raw.source_message_refs).split(';').map((s) => s.trim()).filter(Boolean);
  r.image_reference = val(raw.image_reference, 500);
  r.reporter_type = 'Community member';

  const listed = blank(raw.missing_information) ? [] : String(raw.missing_information).split(';').map((s) => s.trim()).filter(Boolean);
  const derived = assessCompleteness(r);
  r.missing_information = [...new Set([...listed, ...derived.missing_information])];
  r.completeness_status = derived.completeness_status;

  return { row: errors.length ? null : r, errors, warnings };
}
