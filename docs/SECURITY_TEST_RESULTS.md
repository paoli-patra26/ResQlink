# ResQLink Security Test Results

## Automated Backend & Security Suite (`cd backend && npm test`)
**Executed:** `2026-12-01` — **29/29 tests PASS** (`test/mcp.test.js`, `test/unit.test.js`, `test/security.test.js`).

| No. | Scenario | Method | Expected | Actual / Status |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Normal user accesses admin endpoint (`setUserRole`) | Automated unit/service test (`security.test.js`) | `403 Forbidden` | **PASS** (`403 FORBIDDEN`) |
| 2 | Normal user attempts to verify incident/rescuer | Automated unit/service test (`security.test.js`, `mcp.test.js`) | Rejected (`403`) | **PASS** (`403 FORBIDDEN`) |
| 3 | User attempts to change role to `admin` | Automated unit/service test (`security.test.js`) | Rejected (`403`) | **PASS** (`403 FORBIDDEN`) |
| 4 | User accesses another user's private incident/contact | DB RLS + `toPublicIncident` unit test (`unit.test.js`) | Reporter/private fields hidden | **PASS** (shaping); **NOT RUN** over live HTTP without `.env` |
| 5 | Unverified rescuer accepts an assignment | Automated unit/service test (`security.test.js`) | Rejected (`403`) | **PASS** (`403 FORBIDDEN`) |
| 6 | Rescuer modifies another rescuer's availability | Service ownership check (`rescuers.js` uses `actor.userId`) | Rejected / impossible | **NOT RUN** (no live DB write test in `security.test.js`) |
| 7 | Unauthenticated user calls protected `/mcp` tool | Automated HTTP test (`security.test.js`) | `401` JSON-RPC error | **PASS** (`401`, code `-32001`) |
| 8 | Two rescuers accept same assignment simultaneously | DB transaction test (`SECURITY_TEST_RESULTS` 2026-12-01) | Only one succeeds | **PASS** (DB-level verified; HTTP concurrency **NOT RUN** without live `.env`) |
| 9 | Malicious file upload (HTML/XSS disguised as `.jpg`) | Automated service test (`security.test.js`) | Rejected (`400`) | **PASS** (`400 VALIDATION_ERROR`) |
| 10 | Oversized file upload (`> 5 MB`) | Automated service test (`security.test.js`) | Rejected (`400`) | **PASS** (`400 VALIDATION_ERROR`) |
| 11 | SQL injection / PostgREST filter injection | Parameterised Supabase client + `ilike` escaping | Safely handled | **PASS** (code-verified; live DB fuzz **NOT RUN** without `.env`) |
| 12 | Stored XSS payload (`<script>`, control chars) | Automated unit test (`security.test.js`, `unit.test.js`) | Stripped (`cleanText`) | **PASS** |
| 13 | Excessive incident report submissions | `reportLimiter` (10/hr) configured on `POST /incidents` | `429` | **NOT RUN** (live HTTP burst against `/incidents` needs auth + DB) |
| 14 | Unauthorised retrieval of reporter phone number | `private_contacts` RLS + `toPublicIncident` | Denied | **PASS** (shaping + RLS verified; live HTTP **NOT RUN**) |
| 15 | Unauthorised access to private adoption info | No adoption applicant data stored (Google Form only) | Denied / N/A | **PASS** |
| 16 | Burst of API requests / concurrency saturation | Automated `concurrencyGuard` test (`security.test.js`) | `503 SERVICE_BUSY` / `429` | **PASS** (`503 SERVICE_BUSY`) |
| 17 | Excessive concurrent/repeated MCP calls | Automated `checkLimit` test (`security.test.js`) | `429 RATE_LIMITED` | **PASS** (`429 RATE_LIMITED`) |
| 18 | DB connection exhaustion simulation | Server timeouts + `concurrencyGuard` | Controlled failure | **NOT RUN** (no live DB pool saturation test) |
| 19 | Repeated notification requests | `notifyLimiter` + `ALREADY_DISPATCHED` guard (`assignments.js`) | Duplicate prevented | **NOT RUN** (requires live DB) |
| 20 | AI service unavailable during incident submission | `assess()` returns `{ ok: false }` (`workflow.js`) | Report still saved | **PASS** (code-verified fire-and-forget + fallback) |
| 21 | Invalid or expired JWT | `authenticate` (`auth.js`) calls `auth.getUser` | `401` rejected | **NOT RUN** over live HTTP (needs Supabase URL/key in `.env`) |
| 22 | WebSocket access without valid auth | N/A (backend uses Supabase Realtime, no custom WS server) | N/A | **NOT RUN** (N/A) |
| 23 | Untrusted URL supplied to external-fetching endpoint | No server-side URL-fetching endpoint exists | SSRF N/A | **PASS** (verified no `fetch(userUrl)` in backend) |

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

## 2026-12-01: Layer 1, animal incidents (categories, locations, map)

### Migration 0008 (live): checked after applying
- All 13 incident rows kept. 4 → `medical_attention`, 1 → `suspected_cruelty`, 8 → `abandonment_lost_found` (1 abandonment, 6 lost, 1 found). The subtype came from `sub_category` and was never guessed.
- `locality_reference`: RLS on, no browser-role privileges (only `service_role` can select, insert, update or delete). The advisor shows only the expected INFO notice for server-only tables.

### Automated (`npm test`): 16/16 pass
New tests:
- old category labels map to the codes;
- a subtype is rejected outside abandonment_lost_found;
- exact, approximate and unlocated positions, where a locality centre is used only when verified and the incident's lat/lng stays null;
- a sensitive location is drawn as approximate with a radius of at least 1 km;
- demo records are all `is_demo` with `demo-` ids and `[DEMO]` titles.

### Live HTTP (backend running against the live DB, anonymous)
| Test | Result |
|---|---|
| `GET /incidents` default hides Rescued/Closed | 12 of 13 ✅ |
| `scope=all` | 13 ✅ |
| `category=abandonment_lost_found` / legacy `Lost and found` | 8 / 8 ✅ |
| `incident_subtype=found` | 1 (the Golden Retriever record) ✅ |
| `rescue_status=Rescued,Unknown` (multi) | 3 ✅ |
| invalid `rescue_status` | 400 VALIDATION_ERROR ✅ |
| `has_coordinates=false` | 13 ✅ (before this change, `"false"` was read as true: **fixed**) |
| Public list has no `reporter_id`, `review_notes`, `source_name` or `external_key` | ✅ |
| `/incidents/map` with no coordinates and no verified localities | 0 features, meta unlocated 12 ✅ |
| `/demo/incidents` | 18 records, all labelled DEMO ✅ |

### UI (incident-map, browser)
All of these pass:
- Markers appear only for records with a position.
- 3 distinct shapes: circle, diamond, square.
- Approximate positions get a dashed outline plus a radius circle (7 of 7).
- The exact filter shows 6 records, none dashed.
- Rescued/Closed are hidden by default; turning them on shows 31, with finished markers dimmed.
- Category and subtype filters work.
- The "Not on map" filter lists unlocated records.
- The marker and list click opens the detail panel.
- Photos stay private: the public sees only "N photos on file".
- Loading, empty and error states, including Try again after a backend outage.
- 375 px mobile: tabs, bottom-sheet detail, no horizontal scroll.
- Light and dark themes.

### Open items found
- **PII in source data:** at least one imported description names the person who posted it (from a Facebook group), and descriptions are public. This needs a dataset decision: redact names at import.
- Locality proposals from OpenStreetMap need human review. 2 of 9 look like wrong matches (Hosakote, Bharatiya City), so nothing is auto-verified.

## 2026-12-01: OpenRouter AI provider
`npm test` passes 23/23. The 7 new tests use a fake fetch: no network calls and no real key.
- Provider resolution: `auto` uses OpenRouter when its key is set, else Anthropic, else none. An explicit choice without its key falls back to the rules.
- Request: the key goes only in `Authorization`, the URL is `{OPENROUTER_BASE_URL}/chat/completions`, structured output is strict json_schema, and `provider` = `{require_parameters: true, data_collection: "deny"}`. **The reporter's ID is not in the request body.**
- Output: invalid JSON, out-of-range values and content-filter responses are all rejected, so the labelled rule-based fallback runs.
- Errors: a 401 isn't retried; a 503 is retried and succeeds.
- Tools: the model only gets the agent allowlist (`verify_incident` isn't offered). A disallowed tool call and invalid JSON arguments are refused without reaching MCP.
- Live: OpenRouter's unauthenticated response (`{"error":{"message","code":401}}`) matches the client's error handling.

**Not yet tested:** a real OpenRouter call with a key, which is pending the key in `backend/.env`.

### Additional Hardening Tests Passing (`security.test.js`)
- Admin without `aal2` MFA blocked from creating MCP API keys (`403 FORBIDDEN`).
- Upload `purpose` path-traversal (`../../etc`) rejected (`400 VALIDATION_ERROR`).
- Malformed JSON body returns structured `400` with no stack trace or internal paths.
- Security headers (`x-powered-by` absent, `x-content-type-options: nosniff`) verified via HTTP.

### Suspicious Incident & Fraud Detection (`test/fraud.test.js` — 9/9 PASS)
- `hashIp` HMAC-SHA256 digest hides raw IP: **PASS**
- Multiple rapid submissions from one IP -> flagged `Pending Review`: **PASS**
- Normal submissions from different IPs -> `low` risk (`None`): **PASS**
- Legitimate users sharing same public IP at normal intervals -> not flagged (no false positive): **PASS**
- Repeated/similar descriptions detected across reports (`similar_incident_ids`): **PASS**
- Combined risk scoring avoids double-counting similarity: **PASS**
- AI content analysis degrades gracefully on timeout/error: **PASS**
- Concurrent submissions from same IP accurately counted: **PASS**
- Unauthorized users rejected from `/api/admin/suspicious-activity` (`401`/`403`): **PASS**
