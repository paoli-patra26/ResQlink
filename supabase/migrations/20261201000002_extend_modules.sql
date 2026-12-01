-- ResQLink migration 0002: extend existing module tables to the agreed brief.
-- Additive only. Legacy enum values that exist in imported data are kept valid.

-- ===========================================================================
-- INCIDENTS
-- ===========================================================================
alter table public.incidents
  add column if not exists medical_attention_required text not null default 'Unsure',
  add column if not exists location_precision text not null default 'Unknown',
  add column if not exists incident_date date,
  add column if not exists incident_time time,
  add column if not exists reporter_id uuid references auth.users(id) on delete set null,
  add column if not exists reporter_type text not null default 'Community member',
  add column if not exists additional_information text,
  add column if not exists missing_information text[] not null default '{}',
  add column if not exists image_reference text,
  add column if not exists location_is_sensitive boolean not null default false;

-- Split the combined legacy category into the two agreed categories.
alter table public.incidents drop constraint if exists incidents_category_check;
update public.incidents set category = case
    when sub_category ilike '%abandon%' then 'Abandonment'
    else 'Lost and found' end
  where category = 'Abandonment / Lost & Found';
alter table public.incidents add constraint incidents_category_check
  check (category in ('Suspected cruelty','Medical attention','Abandonment','Lost and found'));

-- Medical attention flag: only set 'Yes' where the source says so; otherwise Unsure.
update public.incidents set medical_attention_required = 'Yes'
  where medical_attention_required = 'Unsure'
    and (category = 'Medical attention' or sub_category ilike '%injur%');
alter table public.incidents drop constraint if exists incidents_medical_check;
alter table public.incidents add constraint incidents_medical_check
  check (medical_attention_required in ('Yes','No','Unsure'));

-- Location precision. No coordinates exist in the imported data; a known locality
-- without coordinates is labelled Approximate (it is never given a map marker).
update public.incidents set location_precision = case
    when latitude is not null and longitude is not null then 'Exact'
    when coalesce(area_locality, location_text) is not null then 'Approximate'
    else 'Unknown' end;
alter table public.incidents drop constraint if exists incidents_location_precision_check;
alter table public.incidents add constraint incidents_location_precision_check
  check (location_precision in ('Exact','Approximate','Unknown'));
alter table public.incidents drop constraint if exists incidents_coords_check;
alter table public.incidents add constraint incidents_coords_check check (
  (latitude is null and longitude is null)
  or (latitude between -90 and 90 and longitude between -180 and 180));

-- Date split (keeps incident_occurred_at; derives date/time only where precise).
update public.incidents set
  incident_date = (incident_occurred_at at time zone 'Asia/Kolkata')::date,
  incident_time = case when incident_date_precision = 'Exact'
                       then (incident_occurred_at at time zone 'Asia/Kolkata')::time end
  where incident_occurred_at is not null and incident_date is null;

-- Rescue lifecycle. 'Pending' (legacy) -> 'Reported'. 'Unknown' kept: outcome not known.
alter table public.incidents drop constraint if exists incidents_rescue_status_check;
update public.incidents set rescue_status = 'Reported' where rescue_status = 'Pending';
alter table public.incidents alter column rescue_status set default 'Reported';
alter table public.incidents add constraint incidents_rescue_status_check check (rescue_status in
  ('Reported','Under review','Verified','Assigned','Attending','In progress','Rescued','Closed','Unknown'));

alter table public.incidents drop constraint if exists incidents_verification_status_check;
alter table public.incidents add constraint incidents_verification_status_check check (verification_status in
  ('Unverified','Reviewed','Verified','Flagged','Rejected'));

alter table public.incidents add column if not exists verified_by uuid references auth.users(id);
alter table public.incidents add column if not exists verified_at timestamptz;

create index if not exists incidents_reporter_idx on public.incidents(reporter_id);
create index if not exists incidents_status_idx on public.incidents(rescue_status);
create index if not exists incidents_geo_idx on public.incidents(latitude, longitude) where latitude is not null;

drop trigger if exists incidents_set_updated_at on public.incidents;
create trigger incidents_set_updated_at before update on public.incidents
  for each row execute function public.set_updated_at();

-- Status history (append-only)
create table if not exists public.incident_status_history (
  id bigint generated always as identity primary key,
  incident_id uuid not null references public.incidents(id) on delete cascade,
  field text not null check (field in ('rescue_status','verification_status')),
  from_value text,
  to_value text not null,
  note text,
  actor_id uuid references auth.users(id),
  channel text not null default 'api',
  created_at timestamptz not null default now()
);
alter table public.incident_status_history enable row level security;
create index if not exists ish_incident_idx on public.incident_status_history(incident_id, created_at);

-- ===========================================================================
-- RESCUERS
-- ===========================================================================
alter table public.rescuers drop constraint if exists rescuers_role_check;
alter table public.rescuers add constraint rescuers_role_check check (role in (
  'Animal welfare activist','Medical rescuer','Feeder','Transport volunteer','General volunteer','Rescue organisation',
  -- legacy values from imported data
  'Rescuer','Activist','Volunteer','Foster','Transporter','Coordinator'));

alter table public.rescuers
  add column if not exists skills text[] not null default '{}',
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists location_precision text not null default 'Unknown',
  add column if not exists service_radius_km numeric(6,2) not null default 5,
  add column if not exists is_available boolean not null default false,
  add column if not exists capacity integer not null default 1 check (capacity >= 0),
  add column if not exists verified_by uuid references auth.users(id),
  add column if not exists verified_at timestamptz;
alter table public.rescuers drop constraint if exists rescuers_location_precision_check;
alter table public.rescuers add constraint rescuers_location_precision_check
  check (location_precision in ('Exact','Approximate','Unknown'));
alter table public.rescuers drop constraint if exists rescuers_coords_check;
alter table public.rescuers add constraint rescuers_coords_check check (
  (latitude is null and longitude is null)
  or (latitude between -90 and 90 and longitude between -180 and 180));
alter table public.rescuers drop constraint if exists rescuers_verification_status_check;
alter table public.rescuers add constraint rescuers_verification_status_check check (verification_status in
  ('Unverified','Pending','Reviewed','Verified','Rejected','Suspended'));
update public.rescuers set location_precision = 'Approximate'
  where latitude is null and area_locality is not null and location_precision = 'Unknown';

drop trigger if exists rescuers_set_updated_at on public.rescuers;
create trigger rescuers_set_updated_at before update on public.rescuers
  for each row execute function public.set_updated_at();

-- ===========================================================================
-- FACILITIES
-- ===========================================================================
alter table public.facilities
  add column if not exists capacity integer check (capacity is null or capacity >= 0),
  add column if not exists availability text not null default 'Unknown',
  add column if not exists location_precision text not null default 'Unknown';
alter table public.facilities drop constraint if exists facilities_availability_check;
alter table public.facilities add constraint facilities_availability_check
  check (availability in ('Available','Limited','Full','Closed','Unknown'));
alter table public.facilities drop constraint if exists facilities_location_precision_check;
alter table public.facilities add constraint facilities_location_precision_check
  check (location_precision in ('Exact','Approximate','Unknown'));
update public.facilities set location_precision = case
    when latitude is not null then 'Exact'
    when coalesce(address, area_locality) is not null then 'Approximate' else 'Unknown' end;
alter table public.facilities drop constraint if exists facilities_facility_type_check;
alter table public.facilities add constraint facilities_facility_type_check check (facility_type in (
  'Veterinary Clinic','Animal Shelter','Boarding Facility','Rescue Organisation','NGO','Rescue Center',
  'ABC / Sterilization Center','Other'));

drop trigger if exists facilities_set_updated_at on public.facilities;
create trigger facilities_set_updated_at before update on public.facilities
  for each row execute function public.set_updated_at();

-- ===========================================================================
-- COMMUNITY HELP BOARD
-- ===========================================================================
alter table public.community_posts
  add column if not exists creator_id uuid references auth.users(id) on delete set null,
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists location_text text,
  add column if not exists location_precision text not null default 'Unknown',
  add column if not exists image_reference text,
  add column if not exists public_contact_note text;
alter table public.community_posts drop constraint if exists community_posts_post_type_check;
alter table public.community_posts add constraint community_posts_post_type_check check (post_type in (
  'Blood Donor','Transport','Feeder','Advice / Assistance','Volunteer','Supplies','Other',
  'Financial / Medical Aid'));  -- last one legacy
alter table public.community_posts drop constraint if exists community_posts_status_check;
alter table public.community_posts add constraint community_posts_status_check check (status in (
  'Open','Partially fulfilled','Fulfilled','Closed','Expired',
  'In Progress','Unknown'));  -- legacy
alter table public.community_posts drop constraint if exists community_posts_location_precision_check;
alter table public.community_posts add constraint community_posts_location_precision_check
  check (location_precision in ('Exact','Approximate','Unknown'));
update public.community_posts set location_precision = 'Approximate'
  where latitude is null and area_locality is not null and location_precision = 'Unknown';
create index if not exists community_posts_creator_idx on public.community_posts(creator_id);

drop trigger if exists community_posts_set_updated_at on public.community_posts;
create trigger community_posts_set_updated_at before update on public.community_posts
  for each row execute function public.set_updated_at();

alter table public.help_replies
  add column if not exists sender_id uuid references auth.users(id) on delete set null,
  add column if not exists reply_type text not null default 'Comment',
  add column if not exists status text not null default 'Active',
  add column if not exists moderated_by uuid references auth.users(id);
alter table public.help_replies drop constraint if exists help_replies_reply_type_check;
alter table public.help_replies add constraint help_replies_reply_type_check
  check (reply_type in ('Comment','Offer to help'));
alter table public.help_replies drop constraint if exists help_replies_status_check;
alter table public.help_replies add constraint help_replies_status_check
  check (status in ('Active','Hidden','Removed'));
create index if not exists help_replies_post_idx on public.help_replies(community_post_id, created_at);

-- ===========================================================================
-- ADOPTION LISTINGS (discovery only; applications happen in the Google Form)
-- ===========================================================================
alter table public.adoption_listings
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists location_precision text not null default 'Unknown',
  add column if not exists image_reference text,
  add column if not exists medical_history text,
  add column if not exists public_contact_note text,
  add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.adoption_listings drop constraint if exists adoption_listings_status_check;
alter table public.adoption_listings add constraint adoption_listings_status_check check (status in (
  'Available','On hold','Adopted','Closed',
  'Pending','Fostered','Unknown'));  -- legacy
alter table public.adoption_listings drop constraint if exists adoption_listings_location_precision_check;
alter table public.adoption_listings add constraint adoption_listings_location_precision_check
  check (location_precision in ('Exact','Approximate','Unknown'));
update public.adoption_listings set location_precision = 'Approximate'
  where latitude is null and area_locality is not null and location_precision = 'Unknown';

drop trigger if exists adoption_listings_set_updated_at on public.adoption_listings;
create trigger adoption_listings_set_updated_at before update on public.adoption_listings
  for each row execute function public.set_updated_at();

-- ===========================================================================
-- MEDIA
-- ===========================================================================
alter table public.incident_media add column if not exists uploaded_by uuid references auth.users(id) on delete set null;
