-- ResQLink migration 0003: rescue workflow (assignments, notifications, AI assessments,
-- MCP API keys) and geo / concurrency-safe functions.

-- ---------------------------------------------------------------------------
-- Rescue assignments
-- ---------------------------------------------------------------------------
create table if not exists public.rescue_assignments (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents(id) on delete cascade,
  rescuer_id uuid not null references public.rescuers(id) on delete cascade,
  status text not null default 'Offered'
    check (status in ('Offered','Accepted','Declined','Expired','Cancelled','Completed')),
  distance_km numeric(8,2),
  match_reason text,
  offered_by uuid references auth.users(id),
  offered_via text not null default 'api' check (offered_via in ('api','mcp','agent','system')),
  offered_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (incident_id, rescuer_id)
);
alter table public.rescue_assignments enable row level security;
-- At most ONE accepted assignment per incident: the database rejects a second claim.
create unique index if not exists rescue_assignments_one_accepted
  on public.rescue_assignments(incident_id) where status = 'Accepted';
create index if not exists rescue_assignments_rescuer_idx on public.rescue_assignments(rescuer_id, status);
drop trigger if exists rescue_assignments_set_updated_at on public.rescue_assignments;
create trigger rescue_assignments_set_updated_at before update on public.rescue_assignments
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- In-app notifications (delivered live through Supabase Realtime)
-- ---------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('rescue_request','assignment_update','incident_update','rescuer_verification','system')),
  title text not null,
  body text not null,
  incident_id uuid references public.incidents(id) on delete cascade,
  assignment_id uuid references public.rescue_assignments(id) on delete cascade,
  channel text not null default 'in_app',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.notifications enable row level security;
create index if not exists notifications_recipient_idx on public.notifications(recipient_id, created_at desc);

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.notifications;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- AI assessments (kept separate from reporter-provided data)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_assessments (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents(id) on delete cascade,
  status text not null check (status in ('succeeded','failed','skipped')),
  provider text,
  model text,
  urgency_level text check (urgency_level in ('critical','high','medium','low','uncertain')),
  urgency_reason text,
  confidence numeric(3,2) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  requires_human_review boolean not null default true,
  recommended_help_types text[] not null default '{}',
  missing_information text[] not null default '{}',
  follow_up_question text,
  output jsonb,
  tool_calls jsonb not null default '[]'::jsonb,
  error text,
  created_at timestamptz not null default now()
);
alter table public.ai_assessments enable row level security;
create index if not exists ai_assessments_incident_idx on public.ai_assessments(incident_id, created_at desc);

-- ---------------------------------------------------------------------------
-- MCP API keys (hashed). A key acts as its owning user with that user's role.
-- ---------------------------------------------------------------------------
create table if not exists public.mcp_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  key_prefix text not null,
  key_hash text not null unique,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.mcp_api_keys enable row level security;

-- ---------------------------------------------------------------------------
-- Geo helpers (haversine; no PostGIS needed for city-scale distances)
-- ---------------------------------------------------------------------------
create or replace function public.distance_km(lat1 float8, lng1 float8, lat2 float8, lng2 float8)
returns float8 language sql immutable set search_path = public as $$
  select 6371.0088 * 2 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- Eligible rescuers near a point. Filters: verification, active, availability,
-- free capacity, distance <= search radius AND inside the rescuer's own service radius,
-- optional skill / role overlap. Rescuers without coordinates are never matched.
create or replace function public.find_eligible_rescuers(
  p_lat float8, p_lng float8, p_radius_km float8,
  p_skills text[] default '{}', p_roles text[] default '{}',
  p_require_available boolean default true, p_limit int default 20)
returns table (rescuer_id uuid, user_id uuid, name text, role text, skills text[],
               area_locality text, distance_km float8, capacity int, active_assignments int,
               is_available boolean, verification_status text)
language sql stable security definer set search_path = public as $$
  with active as (
    select ra.rescuer_id, count(*)::int n from public.rescue_assignments ra
    where ra.status = 'Accepted' group by ra.rescuer_id)
  select r.id, r.user_id, r.name, r.role, r.skills, r.area_locality,
         round(public.distance_km(p_lat, p_lng, r.latitude, r.longitude)::numeric, 2)::float8 d,
         r.capacity, coalesce(a.n, 0), r.is_available, r.verification_status
  from public.rescuers r left join active a on a.rescuer_id = r.id
  where r.is_active
    and r.verification_status = 'Verified'
    and r.latitude is not null and r.longitude is not null
    and (not p_require_available or r.is_available)
    and coalesce(a.n, 0) < r.capacity
    and public.distance_km(p_lat, p_lng, r.latitude, r.longitude) <= p_radius_km
    and public.distance_km(p_lat, p_lng, r.latitude, r.longitude) <= r.service_radius_km
    and (cardinality(p_skills) = 0 or r.skills && p_skills)
    and (cardinality(p_roles) = 0 or r.role = any(p_roles))
  order by d asc
  limit greatest(1, least(p_limit, 100))
$$;

create or replace function public.find_nearby_facilities(
  p_lat float8, p_lng float8, p_radius_km float8,
  p_types text[] default '{}', p_services text[] default '{}', p_limit int default 20)
returns table (facility_id uuid, name text, facility_type text, services text[],
               address text, area_locality text, latitude float8, longitude float8,
               distance_km float8, emergency_24x7 boolean, availability text,
               public_phone text, verification_status text)
language sql stable security definer set search_path = public as $$
  select f.id, f.name, f.facility_type, f.services, f.address, f.area_locality,
         f.latitude, f.longitude,
         round(public.distance_km(p_lat, p_lng, f.latitude, f.longitude)::numeric, 2)::float8 d,
         f.emergency_24x7, f.availability, f.public_phone, f.verification_status
  from public.facilities f
  where f.latitude is not null and f.longitude is not null
    and f.availability <> 'Closed'
    and public.distance_km(p_lat, p_lng, f.latitude, f.longitude) <= p_radius_km
    and (cardinality(p_types) = 0 or f.facility_type = any(p_types))
    and (cardinality(p_services) = 0 or f.services && p_services)
  order by f.emergency_24x7 desc nulls last, d asc
  limit greatest(1, least(p_limit, 100))
$$;

-- ---------------------------------------------------------------------------
-- Atomic accept. Locks the incident row so two rescuers cannot both win;
-- the partial unique index is a second line of defence.
-- ---------------------------------------------------------------------------
create or replace function public.accept_rescue_assignment(p_assignment_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_a public.rescue_assignments;
  v_r public.rescuers;
  v_inc public.incidents;
  v_active int;
begin
  select * into v_a from public.rescue_assignments where id = p_assignment_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;

  select * into v_r from public.rescuers where id = v_a.rescuer_id;
  if v_r.user_id is distinct from p_user_id then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Assignment belongs to another rescuer');
  end if;
  if not public.is_verified_rescuer(p_user_id) then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Rescuer is not verified');
  end if;

  -- serialise all claims on this incident
  select * into v_inc from public.incidents where id = v_a.incident_id for update;
  -- re-read the offer now that the incident row is locked
  select * into v_a from public.rescue_assignments where id = p_assignment_id;

  if v_a.status <> 'Offered' then
    return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'message', 'Assignment is ' || v_a.status);
  end if;
  if v_a.expires_at is not null and v_a.expires_at < now() then
    update public.rescue_assignments set status = 'Expired' where id = v_a.id;
    return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'message', 'Assignment offer expired');
  end if;
  if exists (select 1 from public.rescue_assignments
             where incident_id = v_a.incident_id and status = 'Accepted') then
    update public.rescue_assignments set status = 'Expired', responded_at = now() where id = v_a.id;
    return jsonb_build_object('ok', false, 'code', 'ALREADY_ASSIGNED', 'message', 'Another rescuer already accepted this case');
  end if;
  if v_inc.rescue_status in ('Rescued','Closed') then
    return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'message', 'Incident is ' || v_inc.rescue_status);
  end if;
  select count(*) into v_active from public.rescue_assignments where rescuer_id = v_r.id and status = 'Accepted';
  if v_active >= v_r.capacity then
    return jsonb_build_object('ok', false, 'code', 'CAPACITY', 'message', 'Rescuer is at capacity');
  end if;

  update public.rescue_assignments set status = 'Accepted', responded_at = now() where id = v_a.id;
  -- other open offers for this incident are closed
  update public.rescue_assignments set status = 'Expired', responded_at = now()
    where incident_id = v_a.incident_id and status = 'Offered' and id <> v_a.id;

  insert into public.incident_status_history(incident_id, field, from_value, to_value, note, actor_id)
    values (v_inc.id, 'rescue_status', v_inc.rescue_status, 'Assigned', 'Assignment accepted', p_user_id);
  update public.incidents set rescue_status = 'Assigned', assigned_rescuer_id = v_r.id where id = v_inc.id;

  return jsonb_build_object('ok', true, 'assignment_id', v_a.id, 'incident_id', v_inc.id,
                            'rescuer_id', v_r.id, 'rescue_status', 'Assigned');
end $$;

-- These functions run only from the backend (service role).
revoke all on function public.find_eligible_rescuers(float8,float8,float8,text[],text[],boolean,int) from public, anon, authenticated;
revoke all on function public.find_nearby_facilities(float8,float8,float8,text[],text[],int) from public, anon, authenticated;
revoke all on function public.accept_rescue_assignment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.find_eligible_rescuers(float8,float8,float8,text[],text[],boolean,int) to service_role;
grant execute on function public.find_nearby_facilities(float8,float8,float8,text[],text[],int) to service_role;
grant execute on function public.accept_rescue_assignment(uuid,uuid) to service_role;
