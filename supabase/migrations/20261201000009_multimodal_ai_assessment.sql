-- Multimodal AI assessment + rescuer summary (PROPOSED — review before applying).
-- Additive only: new nullable columns, widened CHECKs, one partial unique index.
-- No data is changed or removed. Existing rows (0 in ai_assessments today) stay valid.

-- 1. Reporter-provided observations on the incident (the ORIGINAL report; never written by AI)
alter table public.incidents
  add column if not exists reported_symptoms jsonb not null default '{}'::jsonb,
  add column if not exists someone_helping text,
  add column if not exists ai_photo_consent boolean;

alter table public.incidents
  add constraint incidents_reported_symptoms_object check (jsonb_typeof(reported_symptoms) = 'object'),
  add constraint incidents_someone_helping_check check (someone_helping is null or someone_helping in ('yes', 'no', 'unsure'));

comment on column public.incidents.reported_symptoms is
  'Reporter answers, each yes/no/unsure: visible_bleeding, visible_wounds, difficulty_breathing, difficulty_walking, unusual_weakness, possible_fracture, trapped, unresponsive, signs_of_distress, environmental_danger. Missing key = not provided.';
comment on column public.incidents.ai_photo_consent is
  'Reporter choice after the AI-photo disclosure: true/false; NULL = not asked (treated per AI_PHOTO_CONSENT_MODE).';

-- 2. Assessment lifecycle + new structured fields (stored separately from the report)
alter table public.ai_assessments drop constraint if exists ai_assessments_status_check;
alter table public.ai_assessments
  add constraint ai_assessments_status_check
    check (status in ('pending', 'processing', 'completed', 'failed', 'skipped', 'succeeded'));  -- 'succeeded' = legacy

alter table public.ai_assessments
  add column if not exists severity text,
  add column if not exists urgency text,
  add column if not exists medical_attention text,
  add column if not exists rescuer_summary text,
  add column if not exists assessment_mode text,
  add column if not exists images_analysed integer not null default 0,
  add column if not exists input_hash text,
  add column if not exists attempts jsonb not null default '[]'::jsonb,
  add column if not exists coordination_status text,
  add column if not exists coordination_summary text,
  add column if not exists requested_by uuid references auth.users (id) on delete set null,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.ai_assessments
  add constraint ai_assessments_severity_check check (severity is null or severity in ('critical', 'high', 'medium', 'low', 'unclear')),
  add constraint ai_assessments_urgency_check check (urgency is null or urgency in ('immediate', 'urgent', 'routine', 'uncertain')),
  add constraint ai_assessments_medical_check check (medical_attention is null or medical_attention in ('yes', 'no', 'unsure')),
  add constraint ai_assessments_mode_check check (assessment_mode is null or assessment_mode in ('image_and_text', 'text_only')),
  add constraint ai_assessments_coordination_check check (coordination_status is null or coordination_status in ('pending', 'completed', 'skipped', 'failed'));

-- 3. At most ONE queued/running assessment per incident (dedup across retries and server instances)
create unique index if not exists ai_assessments_one_active_per_incident
  on public.ai_assessments (incident_id) where status in ('pending', 'processing');

-- 4. Fast "latest assessment" and cache lookups
create index if not exists ai_assessments_incident_hash_idx on public.ai_assessments (incident_id, input_hash, status);

-- RLS: unchanged (ai_assessments stays server-only; browser roles have no privileges).
