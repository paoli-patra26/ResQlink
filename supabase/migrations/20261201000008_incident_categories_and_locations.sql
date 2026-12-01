-- Layer 1: Animal incidents.
-- 1. Three shared categories in the ONE incidents table:
--      medical_attention | suspected_cruelty | abandonment_lost_found
--    Abandonment vs lost vs found is kept in the optional incident_subtype column.
--    medical_attention_required (Yes/No/Unsure) stays a separate field.
-- 2. location_uncertainty_m: optional radius for reported coordinates that are approximate.
-- 3. locality_reference: locality centres with a recorded source and a human verification
--    status. The API shows an approximate circle for a locality only when its entry is
--    Verified. Nothing here writes coordinates into incident rows, and rescuer dispatch
--    keeps using incidents.latitude/longitude only.
--
-- Existing rows are preserved. Mapping (reversible):
--   'Medical attention' -> medical_attention
--   'Suspected cruelty' -> suspected_cruelty
--   'Abandonment'       -> abandonment_lost_found + subtype 'abandonment'
--   'Lost and found'    -> abandonment_lost_found + subtype 'lost' / 'found' when sub_category
--                          says so, otherwise NULL (not guessed)

begin;

alter table public.incidents add column if not exists incident_subtype text;
alter table public.incidents add column if not exists location_uncertainty_m integer;

alter table public.incidents drop constraint if exists incidents_category_check;

update public.incidents
set incident_subtype = case
      when category = 'Abandonment' then 'abandonment'
      when sub_category ilike '%found%' and sub_category not ilike '%lost%' then 'found'
      when sub_category ilike '%lost%' or sub_category ilike '%missing%' then 'lost'
      else null
    end
where category in ('Abandonment', 'Lost and found') and incident_subtype is null;

update public.incidents
set category = case category
      when 'Medical attention' then 'medical_attention'
      when 'Suspected cruelty' then 'suspected_cruelty'
      when 'Abandonment'       then 'abandonment_lost_found'
      when 'Lost and found'    then 'abandonment_lost_found'
      else category
    end
where category in ('Medical attention', 'Suspected cruelty', 'Abandonment', 'Lost and found');

alter table public.incidents
  add constraint incidents_category_check
    check (category in ('medical_attention', 'suspected_cruelty', 'abandonment_lost_found')),
  add constraint incidents_subtype_check
    check (incident_subtype is null
           or (category = 'abandonment_lost_found' and incident_subtype in ('abandonment', 'lost', 'found'))),
  add constraint incidents_location_uncertainty_check
    check (location_uncertainty_m is null or location_uncertainty_m between 1 and 100000);

comment on column public.incidents.incident_subtype is
  'Only for abandonment_lost_found: abandonment | lost | found. NULL when the source does not say.';
comment on column public.incidents.location_uncertainty_m is
  'Radius in metres around latitude/longitude when the reported position is approximate. NULL = unknown.';

create index if not exists incidents_category_status_idx on public.incidents (category, rescue_status);

-- Locality centres (reference data, not incident data)
create table if not exists public.locality_reference (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (length(btrim(name)) between 2 and 120),
  name_key            text generated always as (lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))) stored,
  region              text,
  latitude            double precision not null check (latitude between -90 and 90),
  longitude           double precision not null check (longitude between -180 and 180),
  radius_m            integer not null check (radius_m between 100 and 25000),
  source              text not null check (length(btrim(source)) > 0),
  source_ref          text,
  verification_status text not null default 'Unverified'
                      check (verification_status in ('Unverified', 'Verified', 'Rejected')),
  verified_by         uuid references auth.users (id),
  verified_at         timestamptz,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint locality_reference_name_key_unique unique (name_key),
  constraint locality_reference_verified_has_verifier
    check (verification_status <> 'Verified' or (verified_by is not null and verified_at is not null))
);

comment on table public.locality_reference is
  'Locality centre points with source + human verification. Used only to draw approximate (uncertainty-circle) positions for incidents that have a locality but no coordinates. Never copied into incidents.';

alter table public.locality_reference enable row level security;
-- Server-only: no policies and no privileges for browser roles.
revoke all on public.locality_reference from anon, authenticated;
revoke truncate, trigger, references on public.locality_reference from service_role;
grant select, insert, update, delete on public.locality_reference to service_role;

commit;
