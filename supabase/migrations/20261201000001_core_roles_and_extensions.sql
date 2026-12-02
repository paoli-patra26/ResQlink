-- ResQLink migration 0001: roles, profiles, audit log, helper functions.
-- The base tables (incidents, rescuers, facilities, community_posts, help_replies,
-- adoption_listings, incident_media, private_contacts) were created directly by the
-- dataset teammate before migrations existed. See docs/DATABASE_SCHEMA.md.
-- Every change in this folder is additive and preserves existing rows.

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user). Role is server-controlled only.
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'user' check (role in ('user','rescuer','admin')),
  is_suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Emails that become admin once their address is CONFIRMED. Not readable by clients.
create table if not exists public.admin_bootstrap_emails (
  email text primary key
);
alter table public.admin_bootstrap_emails enable row level security;
-- Placeholder (reserved domain; it cannot confirm an email, so it can never become admin). Never commit a real address:
-- add your first admin directly in Supabase: insert into public.admin_bootstrap_emails(email) values ('<your admin email>');
insert into public.admin_bootstrap_emails(email) values ('admin@example.org')
  on conflict do nothing;

create or replace function public.handle_auth_user_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)))
  on conflict (id) do nothing;

  if new.email_confirmed_at is not null
     and exists (select 1 from public.admin_bootstrap_emails b where lower(b.email) = lower(new.email)) then
    update public.profiles set role = 'admin' where id = new.id and role <> 'admin';
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_change on auth.users;
create trigger on_auth_user_change
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.handle_auth_user_change();

-- Backfill for users that already exist.
insert into public.profiles(id, display_name)
select id, split_part(email,'@',1) from auth.users on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Role helpers (SECURITY DEFINER so RLS policies can call them safely).
-- ---------------------------------------------------------------------------
create or replace function public.app_role(uid uuid default auth.uid())
returns text language sql stable security definer set search_path = public as $$
  select case when p.is_suspended then 'suspended' else p.role end
  from public.profiles p where p.id = uid
$$;

create or replace function public.is_admin(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role(uid) = 'admin', false)
$$;

-- Verified rescuer = role 'rescuer' AND linked rescuer record verified + active.
alter table public.rescuers add column if not exists user_id uuid unique references auth.users(id) on delete set null;
create or replace function public.is_verified_rescuer(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role(uid) = 'rescuer', false)
     and exists (select 1 from public.rescuers r
                 where r.user_id = uid and r.verification_status = 'Verified' and r.is_active)
$$;

-- ---------------------------------------------------------------------------
-- Audit log (append-only; readable by admins only).
-- ---------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_role text,
  channel text not null default 'api' check (channel in ('api','mcp','agent','system','import')),
  action text not null,
  entity_type text,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  ip text,
  created_at timestamptz not null default now()
);
alter table public.audit_logs enable row level security;
create index if not exists audit_logs_created_idx on public.audit_logs(created_at desc);
create index if not exists audit_logs_entity_idx on public.audit_logs(entity_type, entity_id);

create or replace function public.audit_logs_block_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'audit_logs is append-only';
end $$;
drop trigger if exists audit_logs_no_update on public.audit_logs;
create trigger audit_logs_no_update before update or delete on public.audit_logs
  for each row execute function public.audit_logs_block_mutation();
