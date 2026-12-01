-- Additive migration for Suspicious Incident & Fraud Detection System.
-- Server-only table: no browser-role (anon/authenticated) privileges so citizens
-- never see internal fraud scores, detection reasons, or hashed IP identifiers.

begin;

create table if not exists public.incident_fraud_assessments (
  id                     uuid primary key default gen_random_uuid(),
  incident_id            uuid not null unique references public.incidents (id) on delete cascade,
  ip_hash                text,
  ip_report_count_window integer not null default 0 check (ip_report_count_window >= 0),
  short_interval_flag    boolean not null default false,
  similarity_score       numeric(4, 3) check (similarity_score is null or (similarity_score >= 0 and similarity_score <= 1)),
  similar_incident_ids   uuid[] not null default '{}',
  ip_risk_score          integer not null default 0 check (ip_risk_score between 0 and 100),
  ai_risk_score          integer check (ai_risk_score is null or ai_risk_score between 0 and 100),
  ai_risk_category       text check (ai_risk_category is null or ai_risk_category in ('low', 'medium', 'high')),
  ai_reasons             text[] not null default '{}',
  ai_status              text not null default 'skipped' check (ai_status in ('succeeded', 'failed', 'skipped')),
  combined_risk_score    integer not null default 0 check (combined_risk_score between 0 and 100),
  risk_level             text not null default 'low' check (risk_level in ('low', 'medium', 'high')),
  detection_source       text not null default 'none' check (detection_source in ('none', 'ip_pattern', 'ai_analysis', 'both')),
  detection_reasons      text[] not null default '{}',
  review_status          text not null default 'None' check (review_status in ('None', 'Pending Review', 'Under Investigation', 'Verified', 'Rejected')),
  reviewed_by            uuid references auth.users (id) on delete set null,
  reviewed_at            timestamptz,
  admin_notes            text,
  detected_at            timestamptz not null default now(),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create index if not exists idx_fraud_review_status_score
  on public.incident_fraud_assessments (review_status, combined_risk_score desc);

create index if not exists idx_fraud_ip_hash_detected
  on public.incident_fraud_assessments (ip_hash, detected_at desc)
  where ip_hash is not null;

drop trigger if exists trg_incident_fraud_assessments_updated_at on public.incident_fraud_assessments;
create trigger trg_incident_fraud_assessments_updated_at
  before update on public.incident_fraud_assessments
  for each row execute function public.set_updated_at();

alter table public.incident_fraud_assessments enable row level security;
revoke all on public.incident_fraud_assessments from anon, authenticated;
revoke truncate, trigger, references on public.incident_fraud_assessments from service_role;
grant select, insert, update, delete on public.incident_fraud_assessments to service_role;

commit;
