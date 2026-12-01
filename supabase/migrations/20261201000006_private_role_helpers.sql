-- ResQLink migration 0006: move role-helper functions out of the REST-exposed
-- public schema (Supabase advisor 0028/0029) so clients cannot probe other users' roles
-- via /rest/v1/rpc. Policies are recreated against the private helpers.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create or replace function private.app_role(uid uuid default auth.uid())
returns text language sql stable security definer set search_path = public as $$
  select case when p.is_suspended then 'suspended' else p.role end
  from public.profiles p where p.id = uid
$$;
create or replace function private.is_admin(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(private.app_role(uid) = 'admin', false)
$$;
create or replace function private.is_verified_rescuer(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(private.app_role(uid) = 'rescuer', false)
     and exists (select 1 from public.rescuers r
                 where r.user_id = uid and r.verification_status = 'Verified' and r.is_active)
$$;
revoke all on function private.app_role(uuid), private.is_admin(uuid), private.is_verified_rescuer(uuid) from public, anon;
grant execute on function private.app_role(uuid), private.is_admin(uuid), private.is_verified_rescuer(uuid) to authenticated, service_role;

-- Drops the public helpers and every policy that used them.
drop function if exists public.is_verified_rescuer(uuid) cascade;
drop function if exists public.is_admin(uuid) cascade;
drop function if exists public.app_role(uuid) cascade;

create policy "profiles self read" on public.profiles for select to authenticated
  using (id = auth.uid() or private.is_admin());
create policy "incidents scoped read" on public.incidents for select to authenticated
  using (reporter_id = auth.uid() or private.is_admin() or private.is_verified_rescuer());
create policy "history scoped read" on public.incident_status_history for select to authenticated
  using (private.is_admin() or private.is_verified_rescuer()
         or exists (select 1 from public.incidents i where i.id = incident_id and i.reporter_id = auth.uid()));
create policy "media scoped read" on public.incident_media for select to authenticated
  using (private.is_admin() or private.is_verified_rescuer() or uploaded_by = auth.uid());
create policy "ai scoped read" on public.ai_assessments for select to authenticated
  using (private.is_admin() or private.is_verified_rescuer()
         or exists (select 1 from public.incidents i where i.id = incident_id and i.reporter_id = auth.uid()));
create policy "rescuers public verified" on public.rescuers for select to anon, authenticated
  using ((is_active and verification_status = 'Verified') or user_id = auth.uid()
         or (auth.uid() is not null and private.is_admin()));
create policy "assignments scoped read" on public.rescue_assignments for select to authenticated
  using (private.is_admin()
         or exists (select 1 from public.rescuers r where r.id = rescuer_id and r.user_id = auth.uid()));
create policy "replies public active" on public.help_replies for select to anon, authenticated
  using (status = 'Active' or sender_id = auth.uid() or (auth.uid() is not null and private.is_admin()));
create policy "audit admin read" on public.audit_logs for select to authenticated
  using (private.is_admin());

-- accept_rescue_assignment referenced the old helper: recreate with private helper.
create or replace function public.accept_rescue_assignment(p_assignment_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_a public.rescue_assignments;
  v_r public.rescuers;
  v_inc public.incidents;
  v_active int;
begin
  select * into v_a from public.rescue_assignments where id = p_assignment_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Assignment not found'); end if;
  select * into v_r from public.rescuers where id = v_a.rescuer_id;
  if v_r.user_id is distinct from p_user_id then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Assignment belongs to another rescuer');
  end if;
  if not private.is_verified_rescuer(p_user_id) then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Rescuer is not verified');
  end if;
  -- serialise every claim on this incident, then re-read the offer under the lock
  select * into v_inc from public.incidents where id = v_a.incident_id for update;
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
  update public.rescue_assignments set status = 'Expired', responded_at = now()
    where incident_id = v_a.incident_id and status = 'Offered' and id <> v_a.id;
  insert into public.incident_status_history(incident_id, field, from_value, to_value, note, actor_id)
    values (v_inc.id, 'rescue_status', v_inc.rescue_status, 'Assigned', 'Assignment accepted', p_user_id);
  update public.incidents set rescue_status = 'Assigned', assigned_rescuer_id = v_r.id where id = v_inc.id;
  return jsonb_build_object('ok', true, 'assignment_id', v_a.id, 'incident_id', v_inc.id,
                            'rescuer_id', v_r.id, 'rescue_status', 'Assigned');
end $$;
revoke all on function public.accept_rescue_assignment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.accept_rescue_assignment(uuid,uuid) to service_role;

create or replace function public.audit_logs_block_mutation()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'audit_logs is append-only';
end $$;
