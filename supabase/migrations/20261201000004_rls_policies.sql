-- ResQLink migration 0004: Row Level Security.
-- Model: the browser may READ a limited set of rows directly with the anon/user JWT
-- (and subscribe to its own notifications). ALL writes go through the Node backend,
-- which verifies the user's JWT and role and then uses the service role.
-- No INSERT/DELETE policies exist for anon/authenticated on any table.

-- Make sure RLS is on everywhere.
alter table public.private_contacts enable row level security;
alter table public.rescuers enable row level security;
alter table public.facilities enable row level security;
alter table public.incidents enable row level security;
alter table public.community_posts enable row level security;
alter table public.help_replies enable row level security;
alter table public.adoption_listings enable row level security;
alter table public.incident_media enable row level security;

-- ---------------- profiles ----------------
drop policy if exists "profiles self read" on public.profiles;
create policy "profiles self read" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());

-- ---------------- incidents ----------------
-- Public map/list data is served by the API with exact sensitive locations and
-- reporter links removed; direct table reads are limited to operators + own reports.
drop policy if exists "Public read incidents" on public.incidents;
drop policy if exists "incidents scoped read" on public.incidents;
create policy "incidents scoped read" on public.incidents for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin() or public.is_verified_rescuer());

drop policy if exists "history scoped read" on public.incident_status_history;
create policy "history scoped read" on public.incident_status_history for select to authenticated
  using (public.is_admin() or public.is_verified_rescuer()
         or exists (select 1 from public.incidents i where i.id = incident_id and i.reporter_id = auth.uid()));

drop policy if exists "Public read non-PII incident_media" on public.incident_media;
drop policy if exists "media scoped read" on public.incident_media;
create policy "media scoped read" on public.incident_media for select to authenticated
  using (public.is_admin() or public.is_verified_rescuer() or uploaded_by = auth.uid());

drop policy if exists "ai scoped read" on public.ai_assessments;
create policy "ai scoped read" on public.ai_assessments for select to authenticated
  using (public.is_admin() or public.is_verified_rescuer()
         or exists (select 1 from public.incidents i where i.id = incident_id and i.reporter_id = auth.uid()));

-- ---------------- rescuers ----------------
drop policy if exists "Public read rescuers" on public.rescuers;
drop policy if exists "rescuers public verified" on public.rescuers;
create policy "rescuers public verified" on public.rescuers for select to anon, authenticated
  using ((is_active and verification_status = 'Verified') or user_id = auth.uid() or public.is_admin());

-- ---------------- assignments / notifications ----------------
drop policy if exists "assignments scoped read" on public.rescue_assignments;
create policy "assignments scoped read" on public.rescue_assignments for select to authenticated
  using (public.is_admin()
         or exists (select 1 from public.rescuers r where r.id = rescuer_id and r.user_id = auth.uid()));

drop policy if exists "notifications own read" on public.notifications;
create policy "notifications own read" on public.notifications for select to authenticated
  using (recipient_id = auth.uid());
drop policy if exists "notifications own mark read" on public.notifications;
create policy "notifications own mark read" on public.notifications for update to authenticated
  using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
revoke update on public.notifications from anon, authenticated;
grant update (read_at) on public.notifications to authenticated;

-- ---------------- public modules (read-only) ----------------
-- facilities, adoption_listings, community_posts keep their existing public SELECT policies.
drop policy if exists "Public read help_replies" on public.help_replies;
drop policy if exists "replies public active" on public.help_replies;
create policy "replies public active" on public.help_replies for select to anon, authenticated
  using (status = 'Active' or sender_id = auth.uid() or public.is_admin());

-- ---------------- admin-only / server-only ----------------
drop policy if exists "audit admin read" on public.audit_logs;
create policy "audit admin read" on public.audit_logs for select to authenticated
  using (public.is_admin());

drop policy if exists "mcp keys own read" on public.mcp_api_keys;
create policy "mcp keys own read" on public.mcp_api_keys for select to authenticated
  using (user_id = auth.uid());
revoke select (key_hash) on public.mcp_api_keys from anon, authenticated;

-- private_contacts, admin_bootstrap_emails: RLS on, NO policies => server only.

-- Belt and braces: clients cannot write any of these tables directly.
revoke insert, update, delete on
  public.profiles, public.incidents, public.incident_status_history, public.incident_media,
  public.rescuers, public.facilities, public.community_posts, public.help_replies,
  public.adoption_listings, public.rescue_assignments, public.ai_assessments,
  public.audit_logs, public.mcp_api_keys, public.private_contacts, public.admin_bootstrap_emails
  from anon, authenticated;
revoke delete, insert on public.notifications from anon, authenticated;

-- Helper functions callable by policies only.
revoke execute on function public.app_role(uuid) from anon;
revoke execute on function public.handle_auth_user_change() from public, anon, authenticated;

-- ---------------- storage ----------------
-- Media is served only via short-lived signed URLs created by the backend.
drop policy if exists "Authenticated read resqlink-media" on storage.objects;
update storage.buckets set public = false, file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime','video/3gpp','audio/ogg','audio/mpeg','application/pdf']
  where id = 'resqlink-media';
