/**
 * Convert backend API records (docs/API_CONTRACT.md) into the frontend's domain models, and back.
 * Every page uses these, so a record looks the same everywhere (map, lists, Reports, admin).
 */
import { env } from '@/config/env';
import { INCIDENT_CATEGORY, INCIDENT_STATUS } from '@/config/status';
import type {
  AdoptionListing,
  AnimalType,
  AppNotification,
  CommunityCategory,
  CommunityPost,
  Facility,
  FacilityType,
  GeoPoint,
  Incident,
  IncidentCategory,
  IncidentStatus,
  Severity,
  LostFoundListing,
  NotificationCategory,
  Rescuer,
  RescuerApplication,
  TimelineEvent,
  TriState,
} from '@/types/domain';
import type { ApiAdoption, ApiCommunityPost, ApiFacility, ApiIncident, ApiNotification, ApiRescuer } from './types';

/* ---------------- shared ---------------- */

export function animalFrom(v: string | null | undefined): AnimalType {
  const s = (v ?? '').toLowerCase();
  if (s.startsWith('dog') || s === 'puppy' || s === 'pups') return 'dog';
  if (s.startsWith('cat') || s === 'kitten') return 'cat';
  return 'other';
}
const animalTo = (a: AnimalType) => (a === 'dog' ? 'Dog' : a === 'cat' ? 'Cat' : 'Other');

/** Location from coordinates + precision. No coordinates → 'unavailable' (placeholder lat/lng, never drawn). */
export function geoFrom(o: { latitude: number | null; longitude: number | null; location_precision?: string; area_locality?: string | null; location_text?: string | null }, extra: Partial<GeoPoint> = {}): GeoPoint {
  const locality = o.area_locality || 'Location not given';
  if (o.latitude == null || o.longitude == null)
    return { lat: env.mapCenter[0], lng: env.mapCenter[1], approximate: true, precision: 'unavailable', locality, description: o.location_text ?? undefined, ...extra };
  const exact = o.location_precision === 'Exact';
  return { lat: o.latitude, lng: o.longitude, approximate: !exact, precision: exact ? 'exact' : 'approximate', locality, description: o.location_text ?? undefined, ...extra };
}

export const shortRef = (id: string) => `RQ-${id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;

/* ---------------- incidents ---------------- */

const STATUS_FROM: Record<string, IncidentStatus> = {
  Reported: 'received',
  'Under review': 'assessment_pending',
  Verified: 'reviewed',
  Assigned: 'volunteer_assigned',
  Attending: 'in_progress',
  'In progress': 'in_progress',
  Rescued: 'resolved',
  Closed: 'closed',
  Unknown: 'unknown',
};
/** Frontend status → backend rescue_status (PATCH /incidents/:id/status). */
export const STATUS_TO: Partial<Record<IncidentStatus, string>> = {
  assessment_pending: 'Under review',
  reviewed: 'Verified',
  volunteer_assigned: 'Assigned',
  in_progress: 'In progress',
  resolved: 'Rescued',
  closed: 'Closed',
};

export function categoryFrom(i: Pick<ApiIncident, 'category' | 'incident_subtype'> & { title?: string | null }): IncidentCategory {
  if (i.category === 'suspected_cruelty') return 'cruelty';
  if (i.category === 'abandonment_lost_found') return i.incident_subtype === 'abandonment' ? 'abandoned' : 'lost_found';
  // medical_attention covers injured, danger, trapped and other; the report title names which one.
  const specific = (['danger', 'trapped', 'other'] as const).find((c) => i.title?.startsWith(INCIDENT_CATEGORY[c].label));
  return specific ?? 'injured';
}
/** Frontend category → backend category (+ subtype). */
export function categoryTo(c: IncidentCategory): { category: string; incident_subtype?: string } {
  if (c === 'cruelty') return { category: 'suspected_cruelty' };
  if (c === 'abandoned') return { category: 'abandonment_lost_found', incident_subtype: 'abandonment' };
  if (c === 'lost_found') return { category: 'abandonment_lost_found' };
  return { category: 'medical_attention' };
}
/** Backend priority/severity (critical|high|medium|low|unclear) → UI severity; anything else = not assessed. */
export const severityFrom = (v: string | null | undefined): Severity | undefined => {
  const s = (v ?? '').toLowerCase();
  return s === 'medium' || s === 'moderate' ? 'moderate' : s === 'critical' || s === 'high' || s === 'low' || s === 'unclear' ? s : undefined;
};
const triFrom = (v: string | null | undefined): TriState => (v === 'Yes' ? 'yes' : v === 'No' ? 'no' : 'unsure');
export const triTo = (v: TriState) => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : 'Unsure');

export function incidentFrom(a: ApiIncident, viewerId?: string, viewerRescuerId?: string): Incident {
  const mp = a.map_position;
  const location: GeoPoint = mp
    ? {
        lat: mp.latitude,
        lng: mp.longitude,
        approximate: mp.kind !== 'exact',
        precision: mp.kind === 'exact' ? 'exact' : 'approximate',
        radiusM: mp.radius_m ?? undefined,
        positionSource: mp.source,
        locality: a.area_locality || 'Bengaluru',
        description: a.location_text ?? undefined,
      }
    : geoFrom(a);
  const status = STATUS_FROM[a.rescue_status] ?? 'received';
  const acceptedAssignment = a.assignments?.find((x) => x.status === 'Accepted');
  const assigned = a.assigned_rescuer_id ? { id: a.assigned_rescuer_id, name: acceptedAssignment?.rescuer_name || 'Verified rescuer' } : undefined;
  const offeredIds = a.assignments?.filter((x) => x.status === 'Offered').map((x) => x.rescuer_id) ?? [];
  const rescuerKey = viewerRescuerId ?? viewerId;
  const offeredTo = offeredIds.length ? offeredIds : a.my_assignment_status === 'Offered' && rescuerKey ? [rescuerKey] : undefined;
  const baseAssignment = assigned || ['volunteer_assigned', 'in_progress', 'at_vet'].includes(status)
    ? { state: 'assigned' as const }
    : status === 'reviewed'
      ? { state: 'open' as const }
      : { state: 'held' as const };
  return {
    origin: 'supabase',
    id: a.id,
    caseId: a.id,
    displayId: shortRef(a.id),
    title: a.title,
    category: categoryFrom(a),
    subtype: a.incident_subtype,
    animalType: animalFrom(a.animal_type),
    animalCount: a.animal_count ?? 1,
    description: a.description,
    needsMedical: triFrom(a.medical_attention_required),
    severity: severityFrom(a.operational_priority),
    photos: (a.media ?? []).filter((m) => m.media_type === 'image' && Boolean(m.url)).map((m) => ({ url: m.url, alt: `Photo for report ${shortRef(a.id)}` })),
    location,
    reportedAt: a.reported_at ?? a.created_at,
    occurredAt: a.incident_date ? `${a.incident_date}${a.incident_time ? `T${a.incident_time}` : ''}` : undefined,
    updatedAt: a.updated_at,
    status,
    verificationStatus: a.verification_status as Incident['verificationStatus'],
    reporterId: a.is_own_report ? viewerId : undefined,
    assignedRescuer: assigned,
    assignment: offeredTo ? { ...baseAssignment, offeredTo } : baseAssignment,
    masterCaseId: a.potential_duplicate_of ?? undefined,
    reporterContact: a.reporter ?? null,
  };
}

export function timelineFrom(a: ApiIncident): TimelineEvent[] {
  const created: TimelineEvent = { id: `${a.id}-created`, caseId: a.id, status: 'received', at: a.reported_at ?? a.created_at, title: 'Report received', actor: 'Reporter' };
  const hist = (a.status_history ?? [])
    .filter((h) => h.field === 'rescue_status')
    .map((h, i) => ({ id: `${a.id}-h${i}`, caseId: a.id, status: STATUS_FROM[h.to_value] ?? 'received', at: h.created_at, title: STATUS_FROM[h.to_value] ? INCIDENT_STATUS[STATUS_FROM[h.to_value]].label : h.to_value, note: h.note ?? undefined, actor: h.channel === 'agent' ? 'ResQLink assistant' : 'ResQLink' }) satisfies TimelineEvent);
  return [created, ...hist];
}

/** Lost / found / abandoned incidents feed the Lost / Abandoned board. */
export function lostFoundFrom(a: ApiIncident): LostFoundListing | null {
  if (a.category !== 'abandonment_lost_found' || !a.incident_subtype) return null;
  const kind = a.incident_subtype === 'abandonment' ? 'abandoned' : a.incident_subtype;
  return {
    origin: 'supabase',
    id: a.id,
    kind,
    animalType: animalFrom(a.animal_type),
    colour: a.breed_or_appearance ?? '',
    description: a.description,
    photos: (a.media ?? []).filter((m) => m.media_type === 'image' && Boolean(m.url)).map((m) => ({ url: m.url, alt: `Photo for ${kind} report` })),
    location: geoFrom(a),
    date: a.reported_at ?? a.created_at,
    status: a.is_active ? 'active' : a.rescue_status === 'Rescued' ? 'reunited' : 'closed',
    authorName: 'ResQLink community',
    name: undefined,
  };
}

/* ---------------- facilities ---------------- */

const FACILITY_FROM: Record<string, FacilityType> = {
  'Veterinary Clinic': 'vet',
  'Veterinary Hospital': 'vet',
  'Animal Shelter': 'shelter',
  'Boarding Facility': 'boarding',
};
export function facilityFrom(a: ApiFacility): Facility {
  return {
    origin: 'supabase',
    id: a.id,
    name: a.name,
    type: FACILITY_FROM[a.facility_type] ?? 'ngo',
    services: a.services ?? [],
    locality: a.area_locality || 'Bengaluru',
    address: a.address ?? undefined,
    publicPhone: a.public_phone ?? undefined,
    website: a.website_url ?? undefined,
    hours: a.operating_hours ?? undefined,
    emergency24h: a.emergency_24x7,
    verified: a.verification_status === 'Verified',
    location: geoFrom(a),
    sourceName: a.source_name ?? undefined,
  };
}

/* ---------------- rescuers ---------------- */

const verificationFrom = (v: string): Rescuer['verification'] => (v === 'Verified' ? 'verified' : v === 'Rejected' || v === 'Suspended' ? 'rejected' : 'pending');

export function rescuerFrom(a: ApiRescuer): Rescuer {
  return {
    origin: 'supabase',
    id: a.id,
    displayName: a.name,
    kind: a.rescuer_type === 'Rescue organisation' || a.organization_name ? 'organisation' : 'individual',
    skills: (a.skills ?? []).map(skillLabel),
    locality: a.area_locality || 'Bengaluru',
    // Public coordinates are already rounded by the API; always shown as an area.
    area: { ...geoFrom(a), approximate: true, precision: a.latitude == null ? 'unavailable' : 'approximate', radiusM: 1000 },
    availability: a.is_available ? 'available' : 'offline',
    capacity: a.capacity ?? 1,
    activeCases: 0,
    verified: a.verification_status === 'Verified',
    verification: verificationFrom(a.verification_status),
    bio: a.availability_notes ?? undefined,
    publicContact: a.public_contact_note ?? undefined,
    alertsOn: a.incident_alerts_opt_in,
  };
}

const SKILL_LABEL: Record<string, string> = {
  medical_rescue: 'Medical rescue',
  first_aid: 'First aid',
  animal_rescue: 'Animal rescue',
  transport: 'Transport',
  feeding: 'Feeding',
  fostering: 'Fostering',
  cruelty_response: 'Cruelty response',
  large_animal: 'Large animals',
  wildlife: 'Wildlife',
  lost_and_found: 'Lost & found',
  blood_donor_coordination: 'Blood donor coordination',
};
export const skillLabel = (s: string) => SKILL_LABEL[s] ?? s;
/** Application form skills → backend skill codes (only codes the backend knows). */
const SKILL_CODE: Record<string, string> = {
  'Dog handling': 'animal_rescue',
  'Cat handling': 'animal_rescue',
  'First aid': 'first_aid',
  'Wound care': 'medical_rescue',
  'Transport (car)': 'transport',
  'Transport (bike)': 'transport',
  Fostering: 'fostering',
  Feeding: 'feeding',
  'Climbing / heights': 'animal_rescue',
  'Drain & pit rescue': 'animal_rescue',
};
export const skillCodes = (labels: string[]) => [...new Set(labels.map((l) => SKILL_CODE[l]).filter(Boolean))];

/** A rescuer record awaiting/after review, seen as an application (admin review UI). */
export function applicationFrom(a: ApiRescuer & { user_id?: string; created_at?: string; verified_at?: string | null; notes?: string | null }): RescuerApplication {
  return {
    id: a.id,
    userId: a.user_id ?? '',
    fullName: a.name,
    phone: '',
    kind: a.rescuer_type === 'Rescue organisation' || a.organization_name ? 'organisation' : 'individual',
    serviceArea: a.area_locality ?? '—',
    serviceAreaPoint: a.latitude != null && a.longitude != null ? { lat: a.latitude, lng: a.longitude } : undefined,
    yearsExperience: 0,
    experience: a.availability_notes ?? 'Not recorded in the database yet (see docs: rescuer application fields).',
    previousCases: 'Not recorded in the database yet.',
    skills: (a.skills ?? []).map(skillLabel),
    availabilityNote: a.availability_notes ?? undefined,
    evidence: [],
    submittedAt: a.created_at ?? new Date().toISOString(),
    state: verificationFrom(a.verification_status)!,
    reviewedAt: a.verified_at ?? undefined,
    rescuerId: a.id,
  };
}

/* ---------------- community ---------------- */

const POST_FROM: Record<string, CommunityCategory> = {
  'Blood Donor': 'blood_donor',
  Transport: 'transport',
  Feeder: 'feeding',
  'Advice / Assistance': 'guidance',
  Volunteer: 'volunteer',
  Supplies: 'supplies',
};
export const POST_TO: Record<CommunityCategory, string> = {
  blood_donor: 'Blood Donor',
  transport: 'Transport',
  feeding: 'Feeder',
  guidance: 'Advice / Assistance',
  volunteer: 'Volunteer',
  supplies: 'Supplies',
  other: 'Other',
};
export function postFrom(a: ApiCommunityPost): CommunityPost {
  return {
    origin: 'supabase',
    id: a.id,
    category: POST_FROM[a.post_type] ?? 'other',
    title: a.title,
    body: a.description,
    status: a.status === 'Open' || a.status === 'In Progress' || a.status === 'Partially fulfilled' ? 'open' : a.status === 'Fulfilled' ? 'fulfilled' : 'closed',
    authorName: a.is_own_post ? 'You' : 'Community member',
    createdAt: a.created_at,
    location: geoFrom(a),
    replies: (a.replies ?? []).filter((r) => r.status === 'Active').map((r) => ({ id: r.id, authorName: r.sender_name ?? 'Community member', body: r.reply_text, at: r.created_at })),
  };
}

/* ---------------- adoption ---------------- */

export function adoptionFrom(a: ApiAdoption): AdoptionListing {
  const yes = (v: string | null) => (v ? /^(yes|done|vaccinated|sterilised|sterilized|neutered|spayed)/i.test(v) : null);
  return {
    origin: 'supabase',
    id: a.id,
    name: a.animal_name ?? undefined,
    animalType: animalFrom(a.species),
    ageLabel: a.age_text ?? 'Age not given',
    gender: a.gender === 'Male' ? 'male' : a.gender === 'Female' ? 'female' : 'unknown',
    breed: a.breed ?? undefined,
    description: a.description,
    vaccinated: yes(a.vaccination_status),
    sterilised: yes(a.sterilization_status),
    medicalNotes: [a.health_notes, a.medical_history].filter(Boolean).join(' ') || undefined,
    photos: (a.photos ?? []).filter((p) => Boolean(p?.url)).map((p) => ({ url: p.url, alt: `Photo of ${a.animal_name ?? 'the animal'}` })),
    locality: a.area_locality || 'Bengaluru',
    location: geoFrom(a),
    listingType: a.listing_type === 'Fostering' ? 'foster' : a.listing_type === 'Rehoming' ? 'rehoming' : 'adoption',
    status: a.status === 'Adopted' || a.status === 'Closed' ? 'adopted' : a.status === 'On hold' || a.status === 'Pending' ? 'reserved' : 'available',
    temperament: a.temperament_notes ? a.temperament_notes.split(/[,;]/).map((t) => t.trim()).filter(Boolean).slice(0, 4) : undefined,
  };
}

/* ---------------- notifications ---------------- */

const NOTE_CAT: Record<string, NotificationCategory> = {
  rescue_request: 'volunteer',
  assignment_update: 'rescue',
  incident_update: 'rescue',
  incident_alert: 'rescue',
  incident_escalation: 'rescue',
  rescuer_verification: 'volunteer',
  system: 'community',
};
export function notificationFrom(a: ApiNotification): AppNotification {
  const isRescuerAlert = a.type === 'incident_alert' || a.type === 'incident_escalation' || Boolean(a.assignment_id);
  return {
    id: a.id,
    category: NOTE_CAT[a.type] ?? 'community',
    title: a.title,
    body: a.body,
    at: a.created_at,
    read: Boolean(a.read_at),
    link: a.type === 'rescuer_verification' ? '/rescuers/apply' : a.incident_id ? (isRescuerAlert ? `/reports/cases/${a.incident_id}` : `/cases/${a.incident_id}`) : '/notifications',
  };
}

export { animalTo };
