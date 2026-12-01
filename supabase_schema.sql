-- ============================================================================
-- ResQLink — Supabase PostgreSQL Schema, RLS Policies & Storage Setup
-- Report. Rescue. Reunite. Rehome. (Bengaluru, India)
-- ============================================================================
-- Execute this script in your Supabase Dashboard -> SQL Editor -> New Query.
-- It is safe to re-run (uses IF NOT EXISTS / idempotent policy drops).
-- ============================================================================

-- 1. Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Shared Trigger Function for updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 3. Core Tables
-- ============================================================================

-- 3a. Private Contacts (PII Isolation Table)
-- Stores personal phone numbers, emails, WhatsApp numbers, and raw contact
-- strings. RLS is enabled with NO public/anon policies so PII is never exposed
-- via the public Supabase REST API.
CREATE TABLE IF NOT EXISTS public.private_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_label TEXT, -- Non-PII label, e.g. 'Reporter (Indiranagar)'
  full_name TEXT,
  phone TEXT,
  whatsapp_number TEXT,
  email TEXT,
  raw_contact_text TEXT,
  consent_to_publish BOOLEAN NOT NULL DEFAULT FALSE,
  source_platform TEXT DEFAULT 'WhatsApp',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3b. Rescuers, Activists & Volunteers
CREATE TABLE IF NOT EXISTS public.rescuers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key TEXT UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (
    role IN (
      'Rescuer',
      'Activist',
      'Volunteer',
      'Feeder',
      'Foster',
      'Transporter',
      'Coordinator'
    )
  ),
  organization_name TEXT,
  area_locality TEXT,
  city TEXT NOT NULL DEFAULT 'Bengaluru',
  species_focus TEXT[] NOT NULL DEFAULT '{}',
  availability_notes TEXT,
  public_contact_note TEXT, -- Only intentionally public helpline/handle
  private_contact_id UUID REFERENCES public.private_contacts(id) ON DELETE SET NULL,
  verification_status TEXT NOT NULL DEFAULT 'Unverified' CHECK (
    verification_status IN ('Unverified', 'Reviewed', 'Verified')
  ),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  source_name TEXT,
  source_timestamp TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3c. Facilities (Vet Clinics, Shelters, Boarding, NGOs)
CREATE TABLE IF NOT EXISTS public.facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key TEXT UNIQUE,
  name TEXT NOT NULL,
  facility_type TEXT NOT NULL CHECK (
    facility_type IN (
      'Veterinary Clinic',
      'Animal Shelter',
      'Boarding Facility',
      'NGO',
      'Rescue Center',
      'ABC / Sterilization Center',
      'Other'
    )
  ),
  address TEXT,
  area_locality TEXT,
  city TEXT NOT NULL DEFAULT 'Bengaluru',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  public_phone TEXT, -- Publicly listed clinic/NGO helpline only
  public_email TEXT,
  website_url TEXT,
  operating_hours TEXT,
  emergency_24x7 BOOLEAN DEFAULT FALSE,
  services TEXT[] NOT NULL DEFAULT '{}',
  species_accepted TEXT[] NOT NULL DEFAULT '{}',
  private_contact_id UUID REFERENCES public.private_contacts(id) ON DELETE SET NULL,
  verification_status TEXT NOT NULL DEFAULT 'Unverified' CHECK (
    verification_status IN ('Unverified', 'Reviewed', 'Verified')
  ),
  completeness_status TEXT NOT NULL DEFAULT 'Insufficient' CHECK (
    completeness_status IN ('Sufficient', 'Insufficient')
  ),
  source_name TEXT,
  source_timestamp TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3d. Incidents (Rescue & Incident Map)
CREATE TABLE IF NOT EXISTS public.incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key TEXT UNIQUE,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN (
      'Suspected cruelty',
      'Medical attention',
      'Abandonment / Lost & Found'
    )
  ),
  sub_category TEXT,
  description TEXT NOT NULL,
  species TEXT,
  breed_or_appearance TEXT,
  animal_count INTEGER DEFAULT 1 CHECK (animal_count IS NULL OR animal_count >= 0),
  age_group TEXT,
  injury_or_condition TEXT,
  location_text TEXT,
  area_locality TEXT,
  city TEXT NOT NULL DEFAULT 'Bengaluru',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  incident_occurred_at TIMESTAMPTZ, -- Actual occurrence time (kept separate from reported_at)
  incident_date_precision TEXT DEFAULT 'Unknown' CHECK (
    incident_date_precision IN ('Exact', 'Approximate', 'DateOnly', 'Unknown')
  ),
  reported_at TIMESTAMPTZ, -- Report/message timestamp
  rescue_status TEXT NOT NULL DEFAULT 'Unknown' CHECK (
    rescue_status IN ('Pending', 'Rescued', 'Unknown')
  ),
  completeness_status TEXT NOT NULL DEFAULT 'Insufficient' CHECK (
    completeness_status IN ('Sufficient', 'Insufficient')
  ),
  verification_status TEXT NOT NULL DEFAULT 'Unverified' CHECK (
    verification_status IN ('Unverified', 'Reviewed', 'Verified')
  ),
  assigned_rescuer_id UUID REFERENCES public.rescuers(id) ON DELETE SET NULL,
  assigned_facility_id UUID REFERENCES public.facilities(id) ON DELETE SET NULL,
  reporter_contact_id UUID REFERENCES public.private_contacts(id) ON DELETE SET NULL,
  potential_duplicate_of UUID REFERENCES public.incidents(id) ON DELETE SET NULL,
  duplicate_confidence TEXT CHECK (
    duplicate_confidence IS NULL OR duplicate_confidence IN ('High', 'Medium', 'Low')
  ),
  flag_for_review BOOLEAN NOT NULL DEFAULT FALSE,
  review_notes TEXT,
  source_name TEXT,
  source_message_refs TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_no_self_duplicate CHECK (potential_duplicate_of IS DISTINCT FROM id)
);

-- 3e. Community Posts (Community Help Board)
CREATE TABLE IF NOT EXISTS public.community_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key TEXT UNIQUE,
  post_type TEXT NOT NULL CHECK (
    post_type IN (
      'Blood Donor',
      'Transport',
      'Feeder',
      'Volunteer',
      'Supplies',
      'Financial / Medical Aid',
      'Advice / Assistance',
      'Other'
    )
  ),
  direction TEXT NOT NULL DEFAULT 'Request' CHECK (direction IN ('Request', 'Offer')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  species TEXT,
  urgency TEXT DEFAULT 'Unknown' CHECK (
    urgency IN ('Critical', 'High', 'Normal', 'Low', 'Unknown')
  ),
  area_locality TEXT,
  city TEXT NOT NULL DEFAULT 'Bengaluru',
  needed_by TIMESTAMPTZ,
  reported_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'Open' CHECK (
    status IN ('Open', 'In Progress', 'Fulfilled', 'Closed', 'Unknown')
  ),
  completeness_status TEXT NOT NULL DEFAULT 'Insufficient' CHECK (
    completeness_status IN ('Sufficient', 'Insufficient')
  ),
  verification_status TEXT NOT NULL DEFAULT 'Unverified' CHECK (
    verification_status IN ('Unverified', 'Reviewed', 'Verified')
  ),
  related_incident_id UUID REFERENCES public.incidents(id) ON DELETE SET NULL,
  author_contact_id UUID REFERENCES public.private_contacts(id) ON DELETE SET NULL,
  flag_for_review BOOLEAN NOT NULL DEFAULT FALSE,
  review_notes TEXT,
  source_name TEXT,
  source_message_refs TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3f. Help Replies (Responses to Community Posts)
CREATE TABLE IF NOT EXISTS public.help_replies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key TEXT UNIQUE,
  community_post_id UUID NOT NULL REFERENCES public.community_posts(id) ON DELETE CASCADE,
  rescuer_id UUID REFERENCES public.rescuers(id) ON DELETE SET NULL,
  responder_contact_id UUID REFERENCES public.private_contacts(id) ON DELETE SET NULL,
  reply_text TEXT NOT NULL,
  replied_at TIMESTAMPTZ,
  is_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  verification_status TEXT NOT NULL DEFAULT 'Unverified' CHECK (
    verification_status IN ('Unverified', 'Reviewed', 'Verified')
  ),
  source_name TEXT,
  source_message_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3g. Adoption & Fostering Listings
CREATE TABLE IF NOT EXISTS public.adoption_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key TEXT UNIQUE,
  listing_type TEXT NOT NULL CHECK (
    listing_type IN ('Adoption', 'Fostering', 'Rehoming')
  ),
  animal_name TEXT,
  species TEXT NOT NULL,
  breed TEXT,
  age_text TEXT,
  gender TEXT DEFAULT 'Unknown' CHECK (gender IN ('Male', 'Female', 'Unknown')),
  vaccination_status TEXT,
  sterilization_status TEXT,
  health_notes TEXT,
  temperament_notes TEXT,
  description TEXT NOT NULL,
  area_locality TEXT,
  city TEXT NOT NULL DEFAULT 'Bengaluru',
  status TEXT NOT NULL DEFAULT 'Available' CHECK (
    status IN ('Available', 'Pending', 'Adopted', 'Fostered', 'Closed', 'Unknown')
  ),
  completeness_status TEXT NOT NULL DEFAULT 'Insufficient' CHECK (
    completeness_status IN ('Sufficient', 'Insufficient')
  ),
  verification_status TEXT NOT NULL DEFAULT 'Unverified' CHECK (
    verification_status IN ('Unverified', 'Reviewed', 'Verified')
  ),
  related_incident_id UUID REFERENCES public.incidents(id) ON DELETE SET NULL,
  caretaker_rescuer_id UUID REFERENCES public.rescuers(id) ON DELETE SET NULL,
  caretaker_facility_id UUID REFERENCES public.facilities(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES public.private_contacts(id) ON DELETE SET NULL,
  posted_at TIMESTAMPTZ,
  flag_for_review BOOLEAN NOT NULL DEFAULT FALSE,
  review_notes TEXT,
  source_name TEXT,
  source_message_refs TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3h. Incident Media (Photos & Videos in Supabase Storage)
-- Nullable foreign keys allow retaining unmatched media and linking media
-- to incidents, community posts, or adoption listings.
CREATE TABLE IF NOT EXISTS public.incident_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID REFERENCES public.incidents(id) ON DELETE SET NULL,
  community_post_id UUID REFERENCES public.community_posts(id) ON DELETE SET NULL,
  adoption_listing_id UUID REFERENCES public.adoption_listings(id) ON DELETE SET NULL,
  storage_bucket TEXT NOT NULL DEFAULT 'resqlink-media',
  storage_path TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (
    media_type IN ('image', 'video', 'audio', 'document', 'other')
  ),
  mime_type TEXT,
  file_size_bytes BIGINT CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
  captured_at TIMESTAMPTZ,
  message_timestamp TIMESTAMPTZ,
  source_message_ref TEXT,
  matching_confidence TEXT NOT NULL DEFAULT 'Unmatched' CHECK (
    matching_confidence IN ('High', 'Medium', 'Low', 'Unmatched')
  ),
  matching_rationale TEXT,
  visual_summary TEXT,
  contains_sensitive_content BOOLEAN NOT NULL DEFAULT FALSE,
  contains_pii BOOLEAN NOT NULL DEFAULT FALSE,
  source_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 4. Indexes
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_incidents_category ON public.incidents (category);
CREATE INDEX IF NOT EXISTS idx_incidents_rescue_status ON public.incidents (rescue_status);
CREATE INDEX IF NOT EXISTS idx_incidents_verification ON public.incidents (verification_status);
CREATE INDEX IF NOT EXISTS idx_incidents_area ON public.incidents (area_locality);
CREATE INDEX IF NOT EXISTS idx_incidents_occurred_at ON public.incidents (incident_occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_reported_at ON public.incidents (reported_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_duplicate ON public.incidents (potential_duplicate_of) WHERE potential_duplicate_of IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_incident_media_incident ON public.incident_media (incident_id);
CREATE INDEX IF NOT EXISTS idx_incident_media_post ON public.incident_media (community_post_id);
CREATE INDEX IF NOT EXISTS idx_incident_media_adoption ON public.incident_media (adoption_listing_id);
CREATE INDEX IF NOT EXISTS idx_incident_media_confidence ON public.incident_media (matching_confidence);

CREATE INDEX IF NOT EXISTS idx_community_posts_type_status ON public.community_posts (post_type, status);
CREATE INDEX IF NOT EXISTS idx_community_posts_area ON public.community_posts (area_locality);
CREATE INDEX IF NOT EXISTS idx_help_replies_post ON public.help_replies (community_post_id);

CREATE INDEX IF NOT EXISTS idx_adoption_type_status ON public.adoption_listings (listing_type, status);
CREATE INDEX IF NOT EXISTS idx_adoption_species ON public.adoption_listings (species);
CREATE INDEX IF NOT EXISTS idx_adoption_area ON public.adoption_listings (area_locality);

CREATE INDEX IF NOT EXISTS idx_facilities_type ON public.facilities (facility_type);
CREATE INDEX IF NOT EXISTS idx_facilities_area ON public.facilities (area_locality);
CREATE INDEX IF NOT EXISTS idx_rescuers_role ON public.rescuers (role);
CREATE INDEX IF NOT EXISTS idx_rescuers_area ON public.rescuers (area_locality);

-- ============================================================================
-- 5. updated_at Triggers
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'private_contacts',
    'rescuers',
    'facilities',
    'incidents',
    'community_posts',
    'help_replies',
    'adoption_listings',
    'incident_media'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl, tbl
    );
  END LOOP;
END;
$$;

-- ============================================================================
-- 6. Row Level Security (RLS) Policies
-- ============================================================================
-- Enable RLS on all tables
ALTER TABLE public.private_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rescuers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.help_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adoption_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incident_media ENABLE ROW LEVEL SECURITY;

-- private_contacts: NO policies for anon or authenticated.
-- Only service_role (bypasses RLS) and Supabase Dashboard SQL Editor can access PII.

-- Public read-only access for non-PII tables
DROP POLICY IF EXISTS "Public read rescuers" ON public.rescuers;
CREATE POLICY "Public read rescuers"
  ON public.rescuers FOR SELECT
  TO anon, authenticated
  USING (is_active = TRUE);

DROP POLICY IF EXISTS "Public read facilities" ON public.facilities;
CREATE POLICY "Public read facilities"
  ON public.facilities FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "Public read incidents" ON public.incidents;
CREATE POLICY "Public read incidents"
  ON public.incidents FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "Public read community_posts" ON public.community_posts;
CREATE POLICY "Public read community_posts"
  ON public.community_posts FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "Public read help_replies" ON public.help_replies;
CREATE POLICY "Public read help_replies"
  ON public.help_replies FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "Public read adoption_listings" ON public.adoption_listings;
CREATE POLICY "Public read adoption_listings"
  ON public.adoption_listings FOR SELECT
  TO anon, authenticated
  USING (TRUE);

-- Protect media flagged as containing PII from public reads
DROP POLICY IF EXISTS "Public read non-PII incident_media" ON public.incident_media;
CREATE POLICY "Public read non-PII incident_media"
  ON public.incident_media FOR SELECT
  TO anon, authenticated
  USING (contains_pii = FALSE);

-- ============================================================================
-- 7. Supabase Storage Bucket & Policies
-- ============================================================================
-- Create a private bucket 'resqlink-media' (50 MB max per file).
-- Private bucket ensures graphic rescue media and unmatched files are not
-- publicly enumerable; serve approved media via signed URLs.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'resqlink-media',
  'resqlink-media',
  FALSE,
  52428800,
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/quicktime',
    'video/3gpp',
    'audio/ogg',
    'audio/mpeg',
    'application/pdf'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Allow authenticated users to view objects in resqlink-media (optional;
-- service_role always has full access for uploads/signed URLs).
DROP POLICY IF EXISTS "Authenticated read resqlink-media" ON storage.objects;
CREATE POLICY "Authenticated read resqlink-media"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (bucket_id = 'resqlink-media');
