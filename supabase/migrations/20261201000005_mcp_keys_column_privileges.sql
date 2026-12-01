-- ResQLink migration 0005: a column-level REVOKE does not override a table-level GRANT,
-- so hide mcp_api_keys.key_hash by granting only the safe columns.
revoke select on public.mcp_api_keys from anon, authenticated;
grant select (id, user_id, label, key_prefix, last_used_at, revoked_at, created_at) on public.mcp_api_keys to authenticated;
