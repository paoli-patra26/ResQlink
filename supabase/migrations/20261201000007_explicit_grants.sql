-- ResQLink migration 0007: explicit table privileges.
-- This project does not auto-grant Data API privileges, and every public table had
-- TRUNCATE/TRIGGER/REFERENCES granted to anon + authenticated. TRUNCATE bypasses RLS,
-- so a client holding the public anon key could wipe a table. Fix:
--   * anon / authenticated: no table privileges except what the browser needs
--     (own notifications for Realtime, own profile).
--   * service_role (backend only): normal DML.

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t);
    execute format('revoke truncate, trigger, references on public.%I from service_role', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

grant usage, select on all sequences in schema public to service_role;

-- Audit log is append-only even for the backend (trigger also blocks it).
revoke update, delete on public.audit_logs from service_role;

-- Browser-side reads (RLS still applies row by row):
grant select on public.notifications to authenticated;          -- Realtime + own inbox
grant update (read_at) on public.notifications to authenticated; -- mark as read
grant select on public.profiles to authenticated;               -- own profile

-- Future tables created by migrations get backend access, never client access by default.
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
alter default privileges in schema public revoke all on tables from anon, authenticated;
