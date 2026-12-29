/**
 * Response shapes of the ResQLink backend API (docs/API_CONTRACT.md, feature/backend-mcp, v1 2026-12-01).
 * These mirror the contract; adapters.ts converts them into the frontend's domain models.
 */

export interface Page<T> {
  data: T[];
  page?: number;
  page_size?: number;
  total?: number;
}

export interface ApiMapPosition {
  kind: 'exact' | 'approximate';
  latitude: number;
  longitude: number;
  radius_m: number | null;
  source: string;
  source_detail?: string;
}

export interface ApiIncident {
  id: string;
  external_key?: string | null;
  title: string;
  category: 'medical_attention' | 'suspected_cruelty' | 'abandonment_lost_found' | string;
  category_label?: string;
  incident_subtype: 'abandonment' | 'lost' | 'found' | null;
  sub_category?: string | null;
  description: string;
  animal_type: string | null;
  breed_or_appearance?: string | null;
  animal_count: number | null;
  injury_or_condition?: string | null;
  medical_attention_required: 'Yes' | 'No' | 'Unsure' | string;
  location_text: string | null;
  area_locality: string | null;
  city?: string;
  latitude: number | null;
  longitude: number | null;
  location_precision: 'Exact' | 'Approximate' | 'Unknown';
  location_uncertainty_m?: number | null;
  location_coarsened?: boolean;
  incident_date?: string | null;
  incident_time?: string | null;
  reported_at: string | null;
  additional_information?: string | null;
  rescue_status: string;
  verification_status: string;
  is_active: boolean;
  is_own_report?: boolean;
  operational_priority?: string | null;
  photo_count?: number;
  map_position: ApiMapPosition | null;
  location_display?: 'exact' | 'approximate' | 'unlocated';
  created_at: string;
  updated_at: string;
  assigned_rescuer_id?: string | null;
  my_assignment_status?: string | null;
  potential_duplicate_of?: string | null;
  reporter?: { name?: string; phone?: string; whatsapp?: string; email?: string } | null;
  // detail-only
  status_history?: { field: string; from_value: string | null; to_value: string; note: string | null; channel: string; created_at: string }[];
  ai_assessment?: ApiAssessment | null;
  media?: { id: string; media_type: string; mime_type?: string; url: string; expires_in?: number }[];
  assignments?: { id: string; rescuer_id: string; rescuer_name: string; status: string; distance_km: number | null; offered_at: string; responded_at: string | null }[];
}

export interface ApiAssessment {
  id?: string;
  assessment_status?: 'pending' | 'processing' | 'completed' | 'failed' | 'skipped' | string;
  status?: string;
  provider?: string | null;
  model_used?: string | null;
  model?: string | null;
  assessment_mode?: string | null;
  images_analysed?: number;
  severity?: string | null;
  severity_category?: string | null;
  urgency?: string | null;
  urgency_level?: string | null;
  medical_attention?: string | null;
  urgency_reason?: string | null;
  confidence?: number | null;
  requires_human_review?: boolean;
  rescuer_summary?: string | null;
  recommended_help_types?: string[];
  missing_information?: string[];
  ai_insight?: {
    label?: string;
    text?: string;
    visible_findings?: string[];
    reporter_information?: string[];
    reported_text?: string[];
    severity?: string;
    severity_reasons?: string[];
    uncertainty?: string[];
    recommended_urgency?: string;
    note?: string;
  } | null;
  observed_conditions?: { observation: string; basis: string; image_index?: number | null }[];
  ai_image_observations?: { observation: string; basis: string; image_index?: number | null }[];
  description_evidence?: {
    description?: string | null;
    reported_text_claims?: { field: string; excerpt: string; label?: string; status: string }[];
    reporter_information?: string[];
  };
  reporter_provided?: {
    description?: string | null;
    animal_type?: string | null;
    animal_count?: number | null;
    reported_condition?: string | null;
    medical_attention_required?: string | null;
  };
  recommended_attention?: {
    urgency?: string | null;
    medical_attention?: string | null;
    recommended_assistance?: string[];
    urgency_reason?: string | null;
  };
  evidence_provenance?: {
    assessment_mode?: string | null;
    assessment_kind?: string | null;
    provider?: string | null;
    model_used?: string | null;
    images_analysed?: number;
    sources?: { visual?: boolean; reporter_description?: boolean; reporter_answers?: boolean };
  };
  ai_conclusions?: {
    urgency_reason?: string | null;
    recommended_assistance?: string[];
    missing_information?: string[];
    evidence_conflicts?: string[];
    unknown_information?: string[];
  };
  failure_reason?: string | null;
  can_retry?: boolean;
  label?: string;
  assessed_at?: string;
  created_at: string;
}

export interface ApiFollowUpQuestion {
  key: string;
  question_id: string;
  text: string;
  question_text: string;
  parameter_id: string;
  type: 'single_choice' | 'text';
  answer_type: 'single_choice' | 'text';
  why_this_information_is_needed?: string | null;
  options?: { value: string; label: string }[];
  max_length?: number;
  optional?: boolean;
}

export interface ApiAnswerRecord {
  report_id: string | null;
  question_id: string;
  parameter_id: string;
  answer: string;
  answered_at: string | null;
  source: string;
}

export interface ApiQuestionsResponse {
  incident_id: string;
  stage: 'situation' | 'medical' | 'complete' | string;
  questions: ApiFollowUpQuestion[];
  remaining_stages: string[];
  appears_healthy: boolean;
  ai_status: 'pending' | 'available' | 'unavailable' | string;
  note?: string;
  answers: Record<string, string>;
  answer_records?: ApiAnswerRecord[];
  answers_revision: number;
}

export interface ApiSubmitAnswersResponse {
  incident_id: string;
  saved: string[];
  changed: string[];
  not_changed: { key: string; kept: string; submitted: string; reason: string }[];
  answers_revision: number;
  reevaluation: {
    mode: string;
    assessment_id?: string;
    derived_from_assessment_id?: string;
    severity?: string;
    influenced_by?: string[];
    ai_calls?: number;
  };
  next: ApiQuestionsResponse;
}

export interface ApiFacility {
  id: string;
  name: string;
  facility_type: string;
  address: string | null;
  area_locality: string | null;
  city?: string;
  latitude: number | null;
  longitude: number | null;
  location_precision: string;
  public_phone: string | null;
  public_email?: string | null;
  website_url: string | null;
  operating_hours: string | null;
  emergency_24x7: boolean | null;
  services: string[];
  species_accepted?: string[];
  availability?: string;
  verification_status: string;
  source_name?: string | null;
}

export interface ApiRescuer {
  id: string;
  name: string;
  rescuer_type: string;
  organization_name: string | null;
  area_locality: string | null;
  species_focus?: string[];
  skills: string[];
  is_available: boolean;
  availability_notes: string | null;
  public_contact_note: string | null;
  verification_status: string;
  latitude: number | null;
  longitude: number | null;
  location_precision?: string;
  service_radius_km?: number;
  capacity?: number;
  is_active?: boolean;
  /** Own record only. */
  incident_alerts_opt_in?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ApiCommunityPost {
  id: string;
  post_type: string;
  post_type_label?: string;
  direction: 'Request' | 'Offer';
  title: string;
  description: string;
  animal_type?: string | null;
  urgency?: string | null;
  location_text?: string | null;
  area_locality: string | null;
  latitude: number | null;
  longitude: number | null;
  location_precision?: string;
  status: string;
  public_contact_note?: string | null;
  is_own_post?: boolean;
  reply_count?: number;
  created_at: string;
  replies?: { id: string; reply_text: string; reply_type: string; status: string; sender_name: string | null; created_at: string }[];
}

export interface ApiAdoption {
  id: string;
  listing_type: 'Adoption' | 'Fostering' | 'Rehoming' | string;
  animal_name: string | null;
  species: string;
  breed: string | null;
  age_text: string | null;
  gender: string | null;
  vaccination_status: string | null;
  sterilization_status: string | null;
  health_notes: string | null;
  medical_history?: string | null;
  temperament_notes: string | null;
  description: string;
  area_locality: string | null;
  latitude: number | null;
  longitude: number | null;
  status: string;
  posted_at: string | null;
  photos?: { id: string; url: string }[];
  application?: { method: string; url: string; note?: string };
}

export interface ApiNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  incident_id: string | null;
  assignment_id: string | null;
  read_at: string | null;
  created_at: string;
}

export interface ApiMe {
  id: string;
  email: string;
  display_name: string | null;
  role: 'user' | 'rescuer' | 'admin';
  is_verified_rescuer: boolean;
  mfa_level: 'aal1' | 'aal2' | string;
  rescuer_profile: (ApiRescuer & { verification_status: string }) | null;
}

export interface ApiAssignment {
  id: string;
  incident_id: string;
  rescuer_id: string;
  status: 'Offered' | 'Accepted' | 'Declined' | 'Expired' | 'Cancelled' | 'Completed';
  distance_km: number | null;
  match_reason?: string | null;
  offered_at: string;
  expires_at?: string | null;
}
