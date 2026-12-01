-- Broadcast incident alerts + rescuer second opinions + operational priority.
-- PROPOSED — review before applying. Additive only: no existing column/row is changed or removed.

-- 1. Rescuers opt in to incident alerts (default OFF: nobody is alerted without opting in).
alter table public.rescuers
  add column if not exists incident_alerts_opt_in boolean not null default false;

-- 2. Notifications: two new types + a dedupe key so the same rescuer never gets the same alert twice.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (type in (
    'rescue_request', 'assignment_update', 'incident_update', 'rescuer_verification', 'system',
    'incident_alert', 'incident_escalation'));
alter table public.notifications add column if not exists dedupe_key text;
create unique index if not exists notifications_dedupe_key_unique on public.notifications (dedupe_key);  -- NULLs allowed (existing rows)

-- 3. Operational priority on the incident (separate from the AI's severity, which stays in ai_assessments).
alter table public.incidents
  add column if not exists operational_priority text,
  add column if not exists operational_priority_source text,
  add column if not exists operational_priority_updated_at timestamptz,
  add column if not exists needs_urgent_review boolean not null default false;
alter table public.incidents
  add constraint incidents_operational_priority_check
    check (operational_priority is null or operational_priority in ('critical', 'high', 'medium', 'low', 'unclear')),
  add constraint incidents_operational_priority_source_check
    check (operational_priority_source is null or operational_priority_source in ('ai', 'rescuer', 'admin'));

-- 4. Rescuer second opinions: one row per opinion, never edited (AI assessment rows are never touched).
create table if not exists public.rescuer_reviews (
  id               uuid primary key default gen_random_uuid(),
  incident_id      uuid not null references public.incidents (id) on delete cascade,
  ai_assessment_id uuid references public.ai_assessments (id) on delete set null,   -- the AI result the reviewer saw
  reviewer_user_id uuid not null references auth.users (id),
  rescuer_id       uuid references public.rescuers (id) on delete set null,
  severity         text not null check (severity in ('critical', 'high', 'medium', 'low', 'unclear')),
  urgency          text not null check (urgency in ('immediate', 'urgent', 'routine', 'uncertain')),
  opinion          text not null check (opinion in ('agree', 'underestimated', 'overestimated', 'cannot_determine')),
  explanation      text not null check (length(btrim(explanation)) between 10 and 2000),
  created_at       timestamptz not null default now()
);
create index if not exists rescuer_reviews_incident_idx on public.rescuer_reviews (incident_id, created_at);

-- 5. Every operational-priority change, append-only.
create table if not exists public.incident_priority_events (
  id                bigint generated always as identity primary key,
  incident_id       uuid not null references public.incidents (id) on delete cascade,
  from_priority     text,
  to_priority       text not null,
  source            text not null check (source in ('ai', 'rescuer', 'admin')),
  actor_id          uuid references auth.users (id),
  rescuer_review_id uuid references public.rescuer_reviews (id) on delete set null,
  ai_assessment_id  uuid references public.ai_assessments (id) on delete set null,
  reason            text,
  created_at        timestamptz not null default now()
);
create index if not exists incident_priority_events_incident_idx on public.incident_priority_events (incident_id, created_at);

-- Server-only, like every other table: RLS on, no browser privileges; the backend can insert/read but not edit history.
alter table public.rescuer_reviews enable row level security;
alter table public.incident_priority_events enable row level security;
revoke all on public.rescuer_reviews, public.incident_priority_events from anon, authenticated;
revoke all on public.rescuer_reviews, public.incident_priority_events from service_role;
grant select, insert on public.rescuer_reviews, public.incident_priority_events to service_role;
