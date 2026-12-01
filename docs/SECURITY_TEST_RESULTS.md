# ResQLink Security Test Results

## 2026-12-01: backend (database + unit + MCP)

### Automated (`cd backend && npm test`): 13/13 pass
- MCP: a normal user is refused (FORBIDDEN) on notify, verify, status change, accept and rescuer search. Each denial is audited.
- MCP: the AI agent identity is refused on verify, status change and accept.
- MCP: out-of-range coordinates are rejected.
- Public incident view leaves out the reporter ID and review notes, and rounds sensitive locations. The reporter still sees their own exact location.
- Input cleaning strips `<script>`. A lat without a lng is rejected.
- Importer: rejects invalid coordinates, half coordinate pairs, unknown categories and missing keys. Never upgrades a location to Exact when there are no coordinates.

### Database (run in a rolled-back transaction on the live project; no data left behind)
| Test | Expected | Result |
|---|---|---|
| Rescuer search 5 km, rescuers at 1.2 km and 6.8 km | only the 1.2 km rescuer | ✅ |
| Rescuer search 10 km | both | ✅ |
| Search with a skill nobody has | empty | ✅ |
| Accept by a rescuer the offer wasn't for | FORBIDDEN | ✅ |
| First rescuer accepts | ok, incident → Assigned | ✅ |
| Second rescuer accepts afterwards | refused, offer expired | ✅ |
| Force a second Accepted row | blocked by unique index | ✅ |
| Rescuer at capacity left out of later searches | excluded | ✅ |
| anon SELECT incidents / facilities / private_contacts | permission denied | ✅ |
| anon INSERT incident | permission denied | ✅ |
| anon calls `find_eligible_rescuers` | permission denied | ✅ |
| Supabase security advisor | no WARN/ERROR | ✅ (2 INFO: server-only tables, intended) |

### Found and fixed
- **High:** `TRUNCATE` was granted to anon/authenticated on every table (it bypasses RLS). Revoked (migration 0007).
- **Medium:** role-helper functions could be called through `/rest/v1/rpc` with any user ID. Moved them to the `private` schema (migration 0006).
- **Medium:** the storage policy let every signed-in user read all media. Removed; media is now signed-URL only.
- **Medium:** incidents (with the reporter contact ID) were publicly readable. Now readable only by operators or the reporter, and through the API.

### Not yet tested
- HTTP end-to-end tests against the running API, which need the service-role key in `backend/.env`.
- The admin MFA flow (needs the frontend).
- Load and concurrency over HTTP (the DB-level race is covered above).
