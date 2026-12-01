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

## 2026-12-01: Multimodal AI assessment (mocked)
`npm test` passes **55/55**. `test/vision.test.js` has 31 tests; no network and no real key.
- **Request:** one user message with text first, then every image as a data URL. Free model; JSON mode only where it's supported. No reporter ID or street address in the request.
- **Fallback:**
  - 503 ×2 → fallback 1;
  - 429 → next model with no retry;
  - timeout → one retry, then the next model;
  - all models down → failed, within the call cap;
  - 400/401/402/413 → no fallback;
  - paid IDs are refused.
- **Validation:** invalid JSON gets one repair; a schema failure after the repair → failed. Code fences are tolerated, and missing fields and wrong enums are rejected.
- **Safety rules:**
  - unconfirmed bleeding isn't downgraded, and the summary says it isn't absent;
  - a poor photo → unclear/uncertain;
  - no image → text-only with observations removed;
  - contradictory inputs → human review;
  - the reporter's answers override the model's.
- **Lifecycle:**
  - a completed row has the correct incident ID and coordination runs after it;
  - a failure skips coordination and leaves the incident untouched;
  - a DB save failure → failed with no coordination;
  - a duplicate trigger → no second row or call;
  - an admin-only, MFA-protected retry is cached when inputs are unchanged;
  - with no provider → skipped;
  - low/routine → no notification;
  - no coordinates → no proximity search.
- **API view:** reporter, AI-observation, AI-conclusion and admin-confirmed sections are separate, and coordination details are for operators only.

**Real runs (2026-12-01):** these are now done; see docs/AI_ASSESSMENT.md → "Real test results".
- Image transmission was confirmed: the model read text that appears only in the photo.
- Fallback worked for real: 429 → 429 → success.
- The live lifecycle completed against the DB.
- Anonymous users get no `ai_assessment` and 401 on the history, re-run and create endpoints.

`npm test`: 56/56.

## 2026-12-01: Structured visual red flags plus code-level floors (mocked)
`npm test` passes **69/69**, including 13 new tests in `test/redflags.test.js`. No OpenRouter calls.
- **Jar regression:** the model said medium/routine with entrapment present → code raises it to **high/urgent** and requires review.
- **Visual floors:**
  - heavy bleeding or unresponsive appearance → critical/immediate;
  - open fracture, limb position, unable to stand or hazard → ≥ high/urgent;
  - open wound or blood → ≥ medium/urgent;
  - floors never lower a higher result;
  - not_visible and cannot_determine change nothing.
- **Report vs photo:** a reporter "no" with a photo "present" → conflict and review. A flag present → AI medical "no" becomes "unsure".
- **Text-only:** flags are forced to no_image, and invented flags can't raise the result.
- **LOW/ROUTINE guard:** blocked by confidence < 0.7, limited or poor image quality, conflicts, the reporter asking for medical help, reported flags, or no photo. The old gap (medium/routine at confidence 0.55) is closed.
- **Schema:** missing flags, wrong values or a missing key are rejected.

**Not yet tested:** how well the real free models fill in `visual_red_flags`. That needs one real run, about 3 OpenRouter requests.

## 2026-12-01: Recovery, 429 cooldown, usage tracking, mandatory review (mocked)
`npm test` passes **99/99**: the 69 previous tests plus 30 new ones in `test/reliability.test.js`. No OpenRouter calls.
- **Cooldown:**
  - a 429 → the next assessment skips that model with no request (1 request instead of 3);
  - after the cooldown expires, the model is tried again in its usual order;
  - Retry-After is clamped, and an existing cooldown is never shortened;
  - the log line has the model, error, time and expiry, but no key;
  - all models cooling → no request, then deferred (back to pending) at most N times, then failed;
  - cooldowns never introduce a paid model and never break the call cap;
  - cooldowns are rebuilt from recorded 429s after a restart.
- **Recovery:**
  - a row stuck for 40 min → failed "Interrupted", history kept, one retry through the queue;
  - a 5-min-old processing row isn't touched;
  - a row with no start time is handled;
  - two concurrent recoveries → one interruption and one retry;
  - an incident that already has an active row → no retry (unique index);
  - the retry limit is respected;
  - incident unavailable → no retry;
  - media unavailable on the retry → text-only, incident kept;
  - pending rows are processed exactly once.
- **Usage:** per-assessment totals, per model, 429s, repairs and duration. Cooldown skips aren't counted as requests. The summary totals carry the quota caveat. The log line has no key or image data. Operators only, and the admin endpoint is admin-only.
- **Review:** high (no flags, confidence 0.9), critical and uncertain urgency all require review, with no severity lowered. The assessment carries no verification or rescue fields.
- **Visual fields:**
  - a missing flag → repair with the full text and image context → still missing → failed (never defaulted);
  - an invalid value is repaired and accepted when valid;
  - an invalid reply never becomes an assessment (no severity, no coordination);
  - `cannot_determine` blocks LOW;
  - contradictory flags → conflict and review.
- **Live DB (read-only):** the new store queries (`findStaleProcessing`, `pendingRows`, `usageRows`, `countInterrupted`) run against Supabase. The existing real assessment's usage reads 3 calls, 2× 429 and 1 Nemotron success, which matches the test run.

**Still not verified with a real model:** that the free models return `visual_red_flags` and `image_quality` correctly, and that cooldowns behave as expected against live 429s.

## 2026-12-01: Broadcast alerts, rescuer second opinions, operational priority (mocked)
`npm test` passes **121/121**: the 99 previous tests plus 22 new ones in `test/triage.test.js`. **No real notifications were sent.** Fake repositories model the DB rules (eligibility filter, unique `dedupe_key`).
- **Alerts:**
  - all eligible rescuers are alerted regardless of distance (next door, 300 km away, or no location);
  - nobody else is: not the unverified, inactive, opted-out, unlinked, suspended or the reporter;
  - each rescuer gets one alert even across fallback timer, AI completion and startup re-check;
  - escalation is a separate alert, once each;
  - the content has the ID, category, locality, description, AI severity/urgency, warning signs, the provisional note and the review link;
  - **no street address, phone number or email** (redacted even when typed into the description);
  - AI pending or failed → the alert still goes out with that status;
  - alert errors never throw into incident creation;
  - an alert never creates an assignment, and the dispatch tools are unchanged.
- **Priority:**
  - the AI sets the initial priority and the change is recorded;
  - AI failure → urgent review flag, no invented priority;
  - a rescuer review is stored separately and linked to the AI result;
  - escalation medium → high is applied and recorded; agreement makes no change; → critical sends an escalation alert;
  - a lower opinion is stored but not applied;
  - `unclear` stays unclear and flagged; a rescuer's "low" on an unclear case isn't applied; "high" resolves it;
  - the AI only raises; the admin can set any priority with a reason;
  - concurrent changes re-decide instead of overwriting.
- **Permissions:**
  - the AI agent, normal users and unverified rescuers can't review or set priority; rescuers can't set priority directly;
  - a reporter can't review their own report;
  - reviews are blind until you submit your own;
  - validation rejects short explanations and unknown values.
- **Workflow:** the priority and alert hook runs after completed, failed and skipped assessments.

**Not yet verified live:** these tests need migration 0010 applied. There are 0 verified, linked rescuers in the database, so a live broadcast would currently reach nobody.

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

## 2026-12-01: Offline rule tests on the 200 SYNTHETIC incidents (no AI, no DB)
- **Source:** `public.synthetic_test_incidents`, exported read-only by `backend/scripts/export-synthetic-fixtures.js` to `backend/test/fixtures/synthetic-incidents.json` (labels and structure only, 108 KB). These labels are **synthetic and unverified**, so they're used to build inputs, never as ground truth.
- **What's tested:** `backend/test/synthetic-rules.test.js` tests **our code rules (`finalize.js`), not the AI model**. The dataset's vocabulary is mapped to ours; it's documented in the test, and 6 dataset flags with no visible-sign equivalent are left unmapped.
- **Results:** `npm test` passes **153/153**.
  - **AI agrees with the label:** the rules never lower a label, keep unclear, and make critical immediate.
  - **Review policy:** every high/critical/unclear case requires review. **55 synthetic rows say "no review"**; our policy overrides them.
  - **Photo quality:** poor or limited photos never end as LOW/ROUTINE.
- **AI under-calls everything as low/routine:**
  - heavy bleeding and collapse/unresponsive → **critical/immediate**;
  - fracture, entrapment, traffic and breathing difficulty → **high**;
  - bleeding, laceration and burns → **medium** (synthetic label: high);
  - all of these with human review.
- **Known gaps** (pinned by the test, so any change must be deliberate): with a good photo, confidence ≥ 0.7 and no mapped sign, the rules allow LOW for:
  - "generalised weakness";
  - "severe dehydration";
  - a report with **no symptom at all**.

  In these cases we currently rely on the AI and on rescuers' second opinions. Proposed fixes, not applied: add `unusual_weakness` to the reporter floor list, and block LOW when the report is incomplete (`completeness_status = Insufficient`).

### Gaps closed (same day)
- `unusual_weakness` (weakness / dehydration) added to the reporter floor list: it now gives at least **medium/urgent** with human review.
- **LOW is blocked when the report has no condition information.** That means no symptom answered, no stated condition, and the reporter didn't say "no medical help needed". It's also blocked when the report is marked incomplete. Those cases become **unclear/uncertain** with human review.
- **No over-blocking:** a healthy found dog (the reporter says no medical help needed, or describes the condition, and the photo is clear) can still be LOW.
- `npm test`: **155/155**. The pinned known-gap list in `synthetic-rules.test.js` is now **empty**.

## 2026-12-01: Welfare vs medical redesign, two-stage questions (offline; no AI or DB)
`npm test` passes **180/180**: the 155 previous tests plus 25 new ones in `test/welfare.test.js`. The synthetic suite was updated (expectations come from the documented rules, not the synthetic labels).
- **Welfare (1–4):**
  - healthy abandoned → welfare abandoned, medical **low**, rescue yes, no emergency, no urgent review;
  - healthy lost → low;
  - healthy community → low, community support;
  - unknown welfare stays unknown: never assumed from "outdoors" or "alone", and welfare never changes medical severity.
- **Medical rules (5–15):**
  - "not sure" everywhere → **unclear** + review;
  - reduced drinking alone → **medium** (never high/critical);
  - weakness alone → not high/critical/low, with follow-up questions and review; weakness confirmed mild → medium;
  - weakness + unable to stand, worsening, or reduced drinking → **high**;
  - dehydration + collapse → **critical/immediate**;
  - heavy bleeding in the photo → critical even when the model says low at 0.99;
  - superficial wound → medium when reported, low when nothing is reported or seen;
  - no image → all flags no_image, and reported collapse still critical;
  - incomplete report → never low;
  - environmental danger → rescue yes, high, stated in the summary;
  - conflicts → review.
- **Also tested:** the 12 metrics with allowed statuses; seizures and coughing rules; input validation (new keys, welfare enum, unknown keys rejected, original keys accepted).
- **Question flow:**
  - healthy photo → situation first;
  - warning sign → medical first;
  - answered questions aren't repeated;
  - conditional follow-ups;
  - answers re-evaluate the rules with **0 AI calls** and leave the original assessment unchanged;
  - with no AI output, the assessment is queued;
  - only the reporter, operators or admins may answer; the AI agent is refused.
- **API compatibility:** every existing `ai_assessment` field is still present; the new fields are additive.
- **Synthetic suite:** weakness alone is no longer forced to medium/urgent (it's unclear + follow-up + review). "Severe dehydration" (reduced drinking + weakness) → high. Review-disagreement count 55 → 68.

**Not verified:** real-model behaviour with prompt v4, and the live API (no live run in this change). There's no claim of veterinary accuracy.

## 2026-12-01: Mobility split, seizures and poisoning, review queues, answer-storage and permission audit (offline)
`npm test` passes **202/202**: the 180 previous tests plus 22 new ones in `test/redesign2.test.js`. Existing tests were updated for the renamed mobility keys, and medium cases now go to the routine review queue.
- **Mobility:** stands but limps → medium/urgent (never critical); can't stand → high/urgent; collapse → critical.
- **Seizures:** one with recovery → high; ongoing → critical; repeated without recovery → critical; repeated with recovery → high; recovery unknown → high plus a follow-up. They're reporter-only evidence, never visual.
- **Poisoning:** suspected with no symptoms → high/urgent and urgent queue (the substance is recorded as reporter text); with collapse → critical.
- **Queues:**
  - medium → **routine** only, and `medical_emergency` false;
  - high, critical, unclear, contradictions and environmental danger → **urgent**;
  - a documented healthy low case → **none**.
- **Storage:**
  - old incidents with no new fields, no `reported_symptoms` or old assessment rows still work;
  - welfare is never counted as a symptom and isn't sent to the model;
  - identical resubmissions are no-ops (no new record, no AI call);
  - "not sure" never erases a definite answer, and a reporter can't flip one;
  - a rescuer correction is audited from → to;
  - the original AI assessment is unchanged, and the re-evaluation is a distinguishable `rules_reevaluation` record.
- **Permissions:**
  - another user, an unverified rescuer or the AI agent → 403 (submit and read);
  - a bad ID, unknown key, bad value or extra top-level field → 400;
  - Rescued or Closed incidents → 409;
  - both routes require auth, and `POST` is rate-limited.
- **Prompt v5:** the new rules are present, reporter text is labelled as reporter text, and welfare isn't sent.

**Audit notes:**
- (a) The `GET /incidents/:id/questions` response includes the reporter's own answers. It's only visible to the reporter, verified rescuers and admins, the same audience as `GET /incidents/:id`'s `ai_assessment`.
- (b) A non-owner gets 403 for an existing incident and 404 for an unknown ID. The IDs are random UUIDs and incidents are publicly listed, so this reveals nothing new.
- (c) Concurrent submissions are read-merge-write without a version check (last write wins for the whole object). That's acceptable for a single reporter; a version check would need `updated_at` handling and is a proposed follow-up. **Resolved in the next section** (revision counter, no migration).
- (d) Suspended accounts are already refused by `loadActor`.

**Not verified:** prompt v5 with a real model, and the live API.

## 2026-12-01: Concurrent answers, review-field consistency, poisoning and seizure evidence (offline)
`npm test` passes **223/223**: the 202 previous tests plus 21 new ones in `test/redesign3.test.js`. The store fakes enforce the same revision compare-and-swap as the database. A barrier makes both requests read the same revision before either writes, which is a real interleaving.
- **Concurrent conflicting answers** (reporter "no", rescuer "yes"): exactly one is stored, and the other gets **409** with `conflicting_keys` and `current_answers`. One write is made, and unrelated answers are untouched.
- **Concurrent identical answers:** both succeed, with one write, one re-evaluation and the revision +1 (idempotent).
- **Concurrent answers to different questions:** both are kept after the automatic re-read.
- **Two staff corrections at once:** "not sure" never replaces the definite correction. The history holds only the applied correction (from, to, by).
- **Stale `expected_revision`:** **409**; the current one is accepted.
- **Bookkeeping:** `_rev` and `_corrections` never appear in `GET /questions` or in the public incident (no leak of the corrector's user ID), and clients can't submit them (400).
- **Review fields:**
  - medium → medium / false / true / routine;
  - critical → critical / true / true / urgent;
  - healthy low → low / false / false / none.
  
  A 1,320-case sweep found no contradiction. No frontend or service code treats `requires_human_review` as an emergency.
- **Poisoning:**
  - witnessed ingestion → high/urgent, from the reporter, strength `witnessed`;
  - suspected → high/urgent, strength `suspicion`;
  - vet-confirmed → `vet_confirmed`, source `reporter_relayed_veterinarian`;
  - a vet confirmation with no poisoning claim is ignored;
  - with collapse → critical;
  - never visually detected.
- **Seizures:**
  - ongoing → critical/immediate;
  - single with recovery → high/urgent;
  - repeated without recovery → critical;
  - repeated with recovery → high;
  - recovery unknown → high plus the matching follow-up;
  - single without recovery → critical.
  
  A model claim that a seizure is visible is removed, and the comparison is reset to `cannot_determine`.

**Database check (live, read-only):** both compare-and-swap filter forms (`reported_symptoms->_rev is null / ->>_rev eq 0` and `->>_rev eq N`) are accepted by PostgREST. Tested against an impossible ID: 0 rows matched and nothing was written. **No migration.**

**Not verified:** a real concurrent HTTP race against the live database, and prompt v5 with a real model.

### Final audit of refinements 2 and 3 (same day, offline): 228/228 pass
Four bugs were found and fixed, with 5 new tests in `test/redesign3.test.js`:
1. **Reporter answers were public.** The public incident view (anonymous users and other users) returned `reported_symptoms`, including free text, poisoning claims and relayed vet statements. This was undocumented and isn't used by the frontend. It's now returned only to the reporter and operators.
2. **`expected_revision` race.** It was only checked against the first read: a newer, non-conflicting revision saved between the read and the write was auto-merged. Now it always gives 409.
3. **Stale completeness overwrite.** The answer save also rewrote `completeness_status` / `missing_information` from a possibly stale read, which could undo a concurrent `POST /information`. The save now writes only `reported_symptoms`.
4. **Out-of-order re-evaluation.** Two successful concurrent saves could insert the older re-evaluation last. It's now skipped when a newer revision exists (`mode: superseded`), and each derived row records `answers_revision`. A narrow window remains: both writers can pass the check before either inserts.
