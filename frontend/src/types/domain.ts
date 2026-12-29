/**
 * ResQLink domain types — the single source of truth for the frontend.
 *
 * ASSUMED: docs/API_CONTRACT.md does not exist yet. Every shape here is the
 * frontend's assumption and must be aligned with the backend contract when it
 * lands. Status/severity/category VALUES live in src/config/status.ts.
 */

export type Role = 'user' | 'rescuer' | 'admin';
export type ISODate = string;

export interface LatLng {
  lat: number;
  lng: number;
}

/** A location shown to the current viewer. `approximate` locations are drawn as an area, never a pin. */
export interface GeoPoint extends LatLng {
  approximate: boolean;
  locality: string;
  /** Free-text landmark — only returned when the viewer is allowed to see it. */
  landmark?: string;
  /**
   * How sure we are about the point. 'approximate' = an area (radiusM), e.g. estimated from the
   * locality named in the report; 'unavailable' = no map position (lat/lng are placeholders, do not draw).
   */
  precision?: 'exact' | 'approximate' | 'unavailable';
  radiusM?: number;
  /** Where the point came from, e.g. 'reported_coordinates', 'verified_locality_centre', 'locality_estimate'. */
  positionSource?: string;
  /** Original location wording from the report (never replaced by a guessed address). */
  description?: string;
}

/** Where a record came from: real Supabase data (through the backend API) or retained demo data. */
export type RecordOrigin = 'supabase' | 'demo';

export interface Photo {
  url: string;
  alt: string;
  credit?: { name: string; url: string };
}

export interface Person {
  id: string;
  name: string;
}

/* ---------------- Incidents (features 1, 2, 3, 5) ---------------- */

export type IncidentCategory = 'injured' | 'danger' | 'abandoned' | 'trapped' | 'cruelty' | 'lost_found' | 'other';
export type IncidentStatus =
  | 'received'
  | 'assessment_pending'
  | 'reviewed'
  | 'volunteer_requested'
  | 'volunteer_assigned'
  | 'in_progress'
  | 'at_vet'
  | 'resolved'
  | 'closed'
  /** Imported record whose outcome is not known. */
  | 'unknown';
/** 'unclear' = the AI could not safely rate it (missing or conflicting evidence): needs urgent human review. */
export type Severity = 'critical' | 'high' | 'moderate' | 'low' | 'unclear';
/**
 * The current version only ACCEPTS dogs and cats (see ACTIVE_ANIMALS in config/status.ts).
 * The wider union is kept so historical records the backend may still return render safely.
 */
export type AnimalType = 'dog' | 'cat' | 'cow' | 'bird' | 'monkey' | 'other';
export type TriState = 'yes' | 'no' | 'unsure';

export interface Incident {
  origin?: RecordOrigin;
  /** Short human-readable reference for display (real records: derived from the id). */
  displayId?: string;
  title?: string;
  /** Human verification of the report (independent of rescue status). */
  verificationStatus?: 'Unverified' | 'Reviewed' | 'Verified' | 'Flagged' | 'Rejected';
  /** Lost / found / abandoned detail for 'abandoned' and 'lost_found' records. */
  subtype?: 'lost' | 'found' | 'abandonment' | null;
  id: string;
  /** Human-readable case id issued by the backend, e.g. RQ-24-0192 */
  caseId: string;
  category: IncidentCategory;
  animalType: AnimalType;
  animalCount: number;
  description: string;
  needsMedical: TriState;
  photos: Photo[];
  location: GeoPoint;
  reportedAt: ISODate;
  occurredAt?: ISODate;
  updatedAt: ISODate;
  status: IncidentStatus;
  severity?: Severity;
  reporterId?: string;
  assignedRescuer?: Person;
  reporterContact?: { name?: string; phone?: string; whatsapp?: string; email?: string } | null;
  /**
   * Assignment workflow (ASSUMED). A case is only claimable by verified rescuers once an admin
   * (or the authorised assignment workflow) releases it. The backend must enforce this.
   */
  assignment?: CaseAssignment;
  /** Set when a reviewer linked this report to a master case. */
  masterCaseId?: string;
  linkedCaseIds?: string[];
}

export interface CaseAssignment {
  /** held: not yet released · open: any eligible verified rescuer may accept · assigned: claimed */
  state: 'held' | 'open' | 'assigned';
  releasedAt?: ISODate;
  releasedBy?: string;
  assignedAt?: ISODate;
  /** 'admin' when an admin assigned it, 'self' when the rescuer accepted an open case */
  assignedVia?: 'admin' | 'self' | 'offer';
  /** Rescuers an admin offered this case to directly. */
  offeredTo?: string[];
}

/** Returned once, on creation, to the person who reported (lets a guest track the case). */
export interface CreatedIncident extends Incident {
  trackingCode?: string;
}

export interface IncidentDraft {
  category: IncidentCategory;
  animalType: AnimalType;
  animalCount: number;
  description: string;
  needsMedical: TriState;
  photos: File[];
  /** precision 'unavailable' = only a typed landmark, no pin: lat/lng are placeholders and are never sent. */
  location: (LatLng & { approximate: boolean; locality: string; landmark?: string; precision?: 'unavailable' }) | null;
  locationUnknown: boolean;
  /** Required (date and time the animal was seen). */
  occurredAt: string;
  extraInfo?: string;
  /** Required. */
  contactName: string;
  /** Required, Indian phone number. */
  contactPhone: string;
}

export interface TimelineEvent {
  id: string;
  caseId: string;
  status: IncidentStatus;
  at: ISODate;
  title: string;
  note?: string;
  actor?: string;
  photos?: Photo[];
}

export interface Assessment {
  caseId: string;
  status?: 'pending' | 'processing' | 'completed' | 'failed' | 'skipped';
  suggested: Severity;
  severityCategory?: string | null;
  confidence?: number;
  reasons: string[];
  model?: string;
  aiInsight?: {
    text: string;
    visibleFindings: string[];
    reporterInformation: string[];
    uncertainty: string[];
    note?: string;
  } | null;
  observedConditions?: { observation: string; basis: string; imageIndex?: number | null }[];
  descriptionEvidence?: {
    description?: string | null;
    claims: { field: string; excerpt: string; label?: string; status: string }[];
    reporterInformation: string[];
  };
  missingInformation?: string[];
  recommendedAttention?: {
    urgency?: string | null;
    medicalAttention?: string | null;
    assistance: string[];
    reason?: string | null;
  };
  evidenceProvenance?: {
    assessmentMode?: string | null;
    provider?: string | null;
    modelUsed?: string | null;
    imagesAnalysed?: number;
  };
  failureReason?: string | null;
  createdAt: ISODate;
  review: {
    state: 'pending' | 'confirmed' | 'adjusted';
    by?: string;
    at?: ISODate;
    finalSeverity?: Severity;
    note?: string;
  };
}

export interface DuplicateCandidate {
  incident: Incident;
  distanceM: number;
  minutesApart: number;
  similarity: number;
  reasons: string[];
  decision: 'linked' | 'separate' | null;
}

/* ---------------- People & places (features 4, 6) ---------------- */

export type Availability = 'available' | 'busy' | 'offline';

export interface Rescuer {
  origin?: RecordOrigin;
  id: string;
  displayName: string;
  kind: 'individual' | 'organisation';
  skills: string[];
  locality: string;
  /** Always an approximate area centre — never a home location. */
  area: GeoPoint;
  availability: Availability;
  capacity: number;
  activeCases: number;
  verified: boolean;
  /** Verification state (ASSUMED). Only 'verified' rescuers appear publicly or can take cases. */
  verification?: VerificationState;
  rescuesCompleted?: number;
  photo?: Photo;
  bio?: string;
  publicContact?: string;
  /** New-report alerts. Known only for the signed-in rescuer's own record. */
  alertsOn?: boolean;
}

export type VerificationState = 'pending' | 'verified' | 'rejected';

/** A person's application to become a rescuer (ASSUMED shape). */
export interface RescuerApplication {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  email?: string;
  kind: 'individual' | 'organisation';
  /** Service area (a locality or neighbourhood, never a home address). */
  serviceArea: string;
  serviceAreaPoint?: LatLng;
  yearsExperience: number;
  experience: string;
  previousCases: string;
  training?: string;
  skills: string[];
  availabilityNote?: string;
  /** Supporting photos or documents. Visible to admins only. */
  evidence: { name: string; url?: string; kind: 'photo' | 'document' }[];
  submittedAt: ISODate;
  state: VerificationState;
  reviewedAt?: ISODate;
  reviewedBy?: string;
  rejectionReason?: string;
  /** Set after approval: the public rescuer profile created for them. */
  rescuerId?: string;
}

export interface VolunteerMatch {
  rescuer: Rescuer;
  distanceKm?: number;
  score: number;
  reasons: string[];
  invite: { state: 'none' | 'pending' | 'accepted' | 'declined'; at?: ISODate };
}

export type FacilityType = 'vet' | 'shelter' | 'boarding' | 'ngo';

export interface Facility {
  origin?: RecordOrigin;
  sourceName?: string;
  id: string;
  name: string;
  type: FacilityType;
  services: string[];
  locality: string;
  address?: string;
  publicPhone?: string;
  website?: string;
  /** Only present when verified by the ResQLink team. */
  hours?: string;
  emergency24h?: boolean | null;
  verified: boolean;
  location: GeoPoint;
  photo?: Photo;
}

export interface VetRequest {
  id: string;
  caseId: string;
  facility: Pick<Facility, 'id' | 'name' | 'locality'>;
  state: 'sent' | 'accepted' | 'declined' | 'no_response';
  at: ISODate;
  note?: string;
}

/* ---------------- Community & lost/found (feature 7) ---------------- */

export type CommunityCategory =
  | 'blood_donor'
  | 'transport'
  | 'feeding'
  | 'guidance'
  | 'volunteer'
  | 'supplies'
  | 'other';

export interface CommunityReply {
  id: string;
  authorName: string;
  body: string;
  at: ISODate;
}

export interface CommunityPost {
  origin?: RecordOrigin;
  id: string;
  category: CommunityCategory;
  title: string;
  body: string;
  status: 'open' | 'fulfilled' | 'closed';
  authorName: string;
  authorId?: string;
  createdAt: ISODate;
  location?: GeoPoint;
  replies: CommunityReply[];
}

export interface LostFoundListing {
  origin?: RecordOrigin;
  id: string;
  /** lost: owner is searching · found: someone is keeping/saw a pet · abandoned: an animal left behind */
  kind: 'lost' | 'found' | 'abandoned';
  animalType: AnimalType;
  name?: string;
  colour: string;
  marks?: string;
  breed?: string;
  description: string;
  photos: Photo[];
  location: GeoPoint;
  date: ISODate;
  status: 'active' | 'reunited' | 'closed';
  authorName: string;
}

export interface LostFoundMatch {
  listing: LostFoundListing;
  score: number;
  reasons: string[];
}

/* ---------------- Adoption (feature 8) ---------------- */

export interface AdoptionListing {
  origin?: RecordOrigin;
  id: string;
  name?: string;
  animalType: AnimalType;
  ageLabel: string;
  ageMonths?: number;
  gender: 'male' | 'female' | 'unknown';
  breed?: string;
  description: string;
  vaccinated?: boolean | null;
  sterilised?: boolean | null;
  medicalNotes?: string;
  photos: Photo[];
  locality: string;
  location?: GeoPoint;
  listingType: 'adoption' | 'foster' | 'rehoming';
  status: 'available' | 'reserved' | 'adopted';
  temperament?: string[];
}

/* ---------------- Donations (feature 9) ---------------- */

export interface Campaign {
  id: string;
  title: string;
  cause: string;
  description: string;
  targetAmount: number;
  raisedAmount: number;
  currency: 'INR';
  donorCount?: number;
  org: { id: string; name: string; verified: boolean; about?: string };
  photo: Photo;
  updates: { at: ISODate; text: string }[];
  endsAt?: ISODate;
}

/* ---------------- Platform ---------------- */

export type NotificationCategory = 'rescue' | 'volunteer' | 'clinic' | 'community' | 'listing';

export interface AppNotification {
  id: string;
  category: NotificationCategory;
  title: string;
  body: string;
  at: ISODate;
  read: boolean;
  link: string;
}

export interface ImpactStats {
  animalsHelped: number;
  activeCases: number;
  completedRescues: number;
  volunteers: number;
  reunions: number;
  /** null when the campaigns API is unavailable (never a made-up number). */
  activeCampaigns: number | null;
}

export interface ActivityItem {
  id: string;
  kind: 'report' | 'assignment' | 'update' | 'vet' | 'reunion' | 'community';
  text: string;
  at: ISODate;
  link?: string;
  locality?: string;
}

export interface CurrentUser {
  id: string;
  name: string;
  email?: string;
  role: Role;
  verified?: boolean;
  /** For role 'rescuer': only 'verified' rescuers may take part in rescues. */
  verification?: VerificationState;
  /** The public rescuer profile linked to this account, if any. */
  rescuerId?: string;
}
