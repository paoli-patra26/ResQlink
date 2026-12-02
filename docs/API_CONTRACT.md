# ResQLink API Contract

Owner: backend (`feature/backend-mcp`). **Frontend must follow this document; ask the backend before changing any field or path.**
Base URL (local): `http://localhost:4000/api` · MCP endpoint: `http://localhost:4000/mcp` (see §12).

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Format | JSON in/out (`Content-Type: application/json`), except uploads (`multipart/form-data`). |
| Auth | `Authorization: Bearer <supabase access_token>` from `supabase.auth.getSession()`. Omit for public endpoints. |
| Roles | Server decides the role from the database. **Never send a role.** The frontend may *hide* buttons by role (from `GET /api/me`) but that is not security. |
| IDs | UUID strings. |
| Times | ISO 8601 UTC (`2026-12-01T09:30:00.000Z`). `incident_date` = `YYYY-MM-DD`, `incident_time` = `HH:MM[:SS]` (IST, as reported). |
| Pagination | `?page=1&page_size=20` (max 100). Response: `{ data: [...], page, page_size, total }`. |
| Status codes | 200 OK · 201 created · 400 validation · 401 not signed in / bad token · 403 not allowed · 404 not found · 409 conflict · 429 rate limited · 500 server. |
| CORS | Only origins in `CORS_ORIGINS` (default `http://localhost:5173`). Tell backend your deployed URL. |

### Error shape (all errors)
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid input",
  "details": [ { "field": "latitude", "message": "latitude and longitude must be provided together" } ] } }
```
Codes: `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `ALREADY_ASSIGNED`, `CAPACITY`, `DUPLICATE`, `RATE_LIMITED`, `INTERNAL_ERROR`.

### Location rules (apply everywhere)
- `latitude`/`longitude` are **both** present or **both** `null`. Never send a geocoded guess as exact.
- `location_precision`: `Exact` | `Approximate` | `Unknown`. Show an "Approximate location" label when not `Exact`.
- Records with `latitude: null` **must not get a map marker**; show them in list views only.
- `location_coarsened: true` means the server rounded a sensitive location (~1 km) for this viewer.

---

## 2. Authentication (Supabase Auth, done in the frontend)

```js
import { createClient } from '@supabase/supabase-js'
const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)
// sign up / in
await supabase.auth.signUp({ email, password, options: { data: { display_name } } })
await supabase.auth.signInWithPassword({ email, password })
// every API call
const { data: { session } } = await supabase.auth.getSession()
fetch(`${API}/incidents`, { headers: { Authorization: `Bearer ${session.access_token}` } })
```
Frontend env (public, safe): `VITE_SUPABASE_URL=https://mfevwxeccikotpvitdpd.supabase.co`, `VITE_SUPABASE_ANON_KEY=sb_publishable_E0DZY-fE2TaMa5u78MDNsA_MbGa24hF`, `VITE_API_URL`.
**Never** put the service-role/secret key in the frontend.

**Direct table reads with the anon key are blocked** for all ResQLink tables — use this API. The only direct Supabase use besides Auth is the realtime notifications subscription (§11).

**Admin MFA:** `/api/admin/*` requires an MFA session (`aal2`). The admin UI must enrol and verify TOTP with `supabase.auth.mfa.enroll({ factorType: 'totp' })` → `challenge` → `verify`. Otherwise these routes return 403 `"Administrator actions require multi-factor authentication"`.

### `GET /api/me` (auth)
```json
{ "id": "uuid", "email": "a@b.com", "display_name": "Asha", "role": "user", "is_verified_rescuer": false,
  "mfa_level": "aal1", "rescuer_profile": null }
```
`role`: `user` | `rescuer` | `admin`. `rescuer_profile` is the caller's own rescuer record (see §6) or null.

### `GET /api/meta` (public)
Enumerations for forms/filters: incident categories (`incident_categories` codes + `incident_category_labels`), `incident_subtypes` + `incident_subtype_labels`, `active_rescue_statuses`, `demo_data_enabled`, statuses, rescuer types, skills, facility types, community post types (value → label), listing types/statuses, help types, `adoption_form_configured`, `search_radii_km`.

---

## 3. Incidents

Categories (one shared `incidents` table): `medical_attention` · `suspected_cruelty` · `abandonment_lost_found`. Labels: *Medical attention*, *Suspected cruelty*, *Abandonment / Lost & found*.
`incident_subtype` (only for `abandonment_lost_found`, optional): `abandonment` · `lost` · `found`, or `null` when the source doesn't say.
Older labels are still **accepted as input** (`Medical attention`, `Suspected cruelty`, `Abandonment` → abandonment_lost_found + `abandonment`, `Lost and found` → abandonment_lost_found), but responses always use the codes.
`medical_attention_required`: `Yes` · `No` · `Unsure` (separate field, not a category)
`rescue_status`: `Reported` · `Under review` · `Verified` · `Assigned` · `Attending` · `In progress` · `Rescued` · `Closed` · `Unknown` (legacy imported records whose outcome is not known)
`verification_status`: `Unverified` · `Reviewed` · `Verified` · `Flagged` · `Rejected` (human verification — independent of rescue status and AI urgency)
Active = everything except `Rescued`/`Closed`.

### Incident object (public view)
```json
{
  "id": "uuid", "title": "Medical attention – Dog, Begur", "category": "medical_attention", "category_label": "Medical attention",
  "incident_subtype": null, "incident_subtype_label": null, "sub_category": null,
  "description": "Injured stray dog near the road, unable to walk.", "animal_type": "Dog", "breed_or_appearance": null,
  "animal_count": 1, "injury_or_condition": null, "medical_attention_required": "Yes",
  "location_text": "Near Begur lake gate", "area_locality": "Begur", "city": "Bengaluru",
  "latitude": 12.8806, "longitude": 77.6271, "location_precision": "Exact", "location_uncertainty_m": null, "location_coarsened": false,
  "incident_date": "2026-12-01", "incident_time": "09:10:00", "reported_at": "2026-12-01T03:45:00Z",
  "reporter_type": "Community member", "additional_information": null,
  "rescue_status": "Reported", "verification_status": "Unverified",
  "completeness_status": "Sufficient", "missing_information": ["incident_date"],
  "is_active": true, "is_own_report": false, "photo_count": 1,
  "map_position": { "kind": "exact", "latitude": 12.8806, "longitude": 77.6271, "radius_m": null, "source": "reported_coordinates" },
  "location_display": "exact",
  "created_at": "…", "updated_at": "…"
}
```
**Where to draw an incident** (computed by the API at read time; nothing is ever written back to the incident):
| `location_display` | `map_position` | Draw |
|---|---|---|
| `exact` | the record's own coordinates, precision Exact | a marker |
| `approximate` | the record's own coordinates with Approximate precision (`radius_m` = `location_uncertainty_m`, may be null), coordinates rounded for privacy (`source: reported_coordinates_rounded_for_privacy`, radius ≥ 1000), or no coordinates but a **Verified** locality reference point (`source: verified_locality_centre`, `source_detail`, `radius_m`) | a marker plus a circle of `radius_m` when it's present |
| `unlocated` | `null` | **no marker**; show it in the list |

`latitude`/`longitude` stay `null` for incidents placed by a locality centre: always draw from `map_position`, not from `latitude`/`longitude`.
`photo_count` is a count only. The photos themselves (signed URLs) go only to the reporter and operators, in `GET /api/incidents/:id` → `media`.
Operators (verified rescuers/admins) additionally get: `external_key, source_name, source_message_refs, assigned_rescuer_id, assigned_facility_id, potential_duplicate_of, flag_for_review, review_notes, verified_at`.
Reporter identity/contact is **never** returned.
`reported_symptoms` (the reporter's answers, including free text) is returned **only to the reporter of the incident and to operators**. It's absent for anonymous users and other users.

### `GET /api/incidents` (public)
Query: `page, page_size` (max 100), `scope=active|history|all` (default `active`, which hides Rescued/Closed), `category` (code or legacy label), `incident_subtype`, `rescue_status` (one value or a comma-separated list, e.g. `Reported,Under review`), `verification_status, medical_attention_required, locality, has_coordinates=true|false, mine=true` (auth; own reports).
History view = `scope=history` (Rescued/Closed).

### `GET /api/incidents/map` (public) — incident layer GeoJSON
Query: `scope` (default `active`), `category`, `incident_subtype`, `rescue_status` (comma list), `bbox=minLng,minLat,maxLng,maxLat`.
Features = every incident with a `map_position` (exact and approximate). Unlocated incidents are only counted.
```json
{ "type": "FeatureCollection",
  "features": [ { "type": "Feature", "id": "uuid",
      "geometry": { "type": "Point", "coordinates": [77.6271, 12.8806] },
      "properties": { "layer": "incidents", "id": "uuid", "title": "…", "category": "medical_attention", "category_label": "Medical attention",
        "incident_subtype": null, "animal_type": "Dog", "position_kind": "exact", "radius_m": null, "position_source": "reported_coordinates",
        "rescue_status": "Reported", "verification_status": "Unverified", "medical_attention_required": "Yes",
        "location_precision": "Exact", "area_locality": "Begur", "reported_at": "…" } } ],
  "meta": { "records_without_coordinates": 12, "exact": 0, "approximate": 0, "unlocated": 12, "truncated": false } }
```
GeoJSON coordinates are **[longitude, latitude]** (Leaflet `L.geoJSON` handles this; for `L.marker` use `[lat, lng]`).

### `GET /api/demo/incidents` (public, **DEMO DATA**, only when `DEMO_DATA_ENABLED=true`; otherwise 404)
`{ "is_demo": true, "label": "DEMO DATA — synthetic …", "data": [ incident objects with "is_demo": true, ids "demo-001"… ] }`
Synthetic records with invented Bengaluru locations, for demonstrating the map. They are **not in the database**, so they never appear in `/api/incidents`, MCP tools, the AI agent or rescuer dispatch. Always label them DEMO in the UI. `GET /api/incidents/demo-…` returns 400 by design.

### `GET /api/incidents/:id` (public; more for reporter/operators)
Public: incident object. Reporter of this incident and operators also get:
```json
{ "status_history": [ { "field": "rescue_status", "from_value": "Reported", "to_value": "Assigned", "note": "Assignment accepted", "channel": "api", "created_at": "…" } ],
  "ai_assessment": { "status": "succeeded", "model": "claude-opus-5-5", "urgency_level": "high",
     "urgency_reason": "…", "confidence": 0.8, "requires_human_review": true,
     "recommended_help_types": ["medical_rescuer","veterinary_clinic","transport"],
     "missing_information": ["exact injury"], "follow_up_question": "…",
     "output": { "incident_summary": "…", "observed_conditions": [ { "condition": "appears unable to walk", "evidence": "reporter_stated" } ],
                 "coordination_summary": "…" },
     "label": "AI-generated, provisional — not a veterinary diagnosis", "created_at": "…" },
  "media": [ { "id": "uuid", "media_type": "image", "mime_type": "image/jpeg", "url": "https://…signed…", "expires_in": 3600 } ] }
```
Operators also get `assignments: [{ id, rescuer_id, rescuer_name, status, distance_km, offered_at, responded_at }]`.
`ai_assessment` is `null` until the agent finishes (poll every ~3 s for up to ~60 s after creating). `ai_assessment.status`: `succeeded` (AI) · `skipped` (no AI key: rule-based fallback, `urgency_level: null`) · `failed` (AI error: rule-based fallback). **Always show it labelled as AI-generated and provisional; never colour by it unless status is `succeeded`.**

### `POST /api/incidents` (auth) — report · rate limit 10/hour/user
```json
{ "category": "Medical attention", "description": "Injured stray dog near the road. It seems unable to walk.",
  "title": null, "animal_type": "Dog", "animal_count": 1, "medical_attention_required": "Yes",
  "location_text": "Near Begur lake gate", "area_locality": "Begur",
  "latitude": 12.8806, "longitude": 77.6271, "location_precision": "Exact", "location_is_sensitive": false,
  "incident_date": "2026-12-01", "incident_time": "09:10", "reporter_type": "Community member",
  "additional_information": null, "media_ids": ["uuid-from-/api/uploads"] }
```
Required: `category`, `description` (≥5 chars). Everything else optional — **do not block urgent reports on optional fields**. If the user picks a point on the map, send lat/lng with `location_precision: "Exact"` (or `"Approximate"` if they say it's rough). `location_is_sensitive: true` (e.g. reporter's home) → public sees ~1 km rounded location.
Optional observation fields (never required; `unsure` is always fine; show `GET /api/meta → reporter_safety_note` and `ai_photo_disclosure` on the form):
```json
{ "approximate_age": "adult", "reported_condition": "Back leg looks injured", "someone_helping": "no", "ai_photo_consent": true,
  "reported_symptoms": { "visible_bleeding": "yes", "difficulty_walking": "unsure" } }
```
`reported_symptoms` keys: `visible_bleeding, visible_wounds, difficulty_breathing, difficulty_walking, unusual_weakness, possible_fracture, trapped, unresponsive, signs_of_distress, environmental_danger`, each `yes|no|unsure`.

→ `201` incident object + `"ai_assessment_status": "pending" | "already_queued" | "not_queued"`, `"ai_assessment_id"`. The incident is saved first; the AI assessment runs in the background (see `docs/AI_ASSESSMENT.md`).

### `POST /api/incidents/:id/information` (auth: reporter or operator)
Appends follow-up info; never overwrites the original description. Body (any of): `additional_information, latitude+longitude, location_text, area_locality, animal_count, medical_attention_required`. → 200 incident.

### `PATCH /api/incidents/:id/status` (verified rescuer / admin)
```json
{ "rescue_status": "Attending", "note": "On my way" }
```
Assigned rescuer: `Attending`, `In progress`, `Rescued`. Any verified rescuer: `Reported → Under review`. Admin: any. → 200 incident · 403 · 409 (changed concurrently / already Rescued).

### `PATCH /api/incidents/:id/verification` (verified rescuer / admin; not own report)
```json
{ "verification_status": "Verified", "note": "Confirmed with reporter by phone" }
```
→ 200 incident.

### `POST /api/incidents/:id/assessment` (**admin + MFA**) — re-run the AI assessment
→ 200 `{ "status": "pending", "assessment_id" }` or `{ "status": "already_queued" }`; **409** when the last assessment completed for unchanged inputs (no model call). Asynchronous; poll `GET /api/incidents/:id`. Rate limited.

### `GET /api/incidents/:id/assessments` (verified rescuer / admin) — assessment history, newest first
Each item has the same shape as `ai_assessment` below, plus `coordination`, `attempts` and `skipped_media`.

### `ai_assessment` (in `GET /api/incidents/:id`, for the reporter and operators)
```json
{ "id": "uuid", "assessment_status": "pending|processing|completed|failed|skipped", "label": "AI-generated, provisional — not a veterinary diagnosis and not admin-verified",
  "model_used": "nvidia/nemotron-3.5-super-vl:free", "assessment_mode": "image_and_text", "images_analysed": 1, "assessed_at": "…",
  "rescuer_summary": "A dog has been reported in Begur. … AI-generated triage summary, not a veterinary diagnosis. …",
  "severity": "critical|high|medium|low|unclear", "urgency": "immediate|urgent|routine|uncertain", "medical_attention": "yes|no|unsure",
  "confidence": 0.7, "requires_human_review": true,
  "reporter_provided": { "description": "…", "reported_symptoms": { "visible_bleeding": "yes", "trapped": null }, "someone_helping": "no", … },
  "ai_image_observations": [ { "observation": "…", "basis": "clearly_visible|apparent|unclear", "image_index": 1 } ],
  "image_quality": "good|limited|poor|no_image",
  "ai_visual_red_flags": { "heavy_bleeding": "present|not_visible|cannot_determine|no_image", "visible_bleeding": "…", "open_wound": "…", "exposed_bone_or_open_fracture": "…", "abnormal_limb_position": "…", "entrapment": "…", "unresponsive_appearance": "…", "unable_to_stand": "…", "immediate_environmental_hazard": "…" },
  "ai_conclusions": { "evidence_comparison": [], "evidence_conflicts": [], "unknown_information": [], "urgency_reason": "…", "recommended_assistance": [], "missing_information": [], "safety_adjustments": [] },
  "admin_confirmed": { "verification_status": "Unverified", "verified_at": null, "rescue_status": "Reported" },
  "can_retry": false, "failure_reason": null }
```
Operators also get:
- `coordination { status, summary, tool_calls }` and `skipped_media`;
- `attempts [{ model, at, ok, kind, status, repair, ms, finish_reason, cooldown_until }]`;
- `usage { total_calls, calls_per_model, rate_limited_429, repair_requests, successful_calls, failed_calls, skipped_for_cooldown, duration_ms }`.

`requires_human_review` is always `true` for high, critical and unclear severity and for uncertain urgency. **It means "a person should look at this", not "this is an emergency"** — see "Review fields" in §3c.

`assessment_status` can go back from `processing` to `pending` when every free model is cooling down (the `failure_reason` explains why). Render the four sections separately: AI fields are **never** admin-verified facts.

### `GET /api/incidents/:id/nearby?skills=medical_rescue` (verified rescuer / admin)
```json
{ "rescuers": { "radius_km": 5, "radii_searched": [5], "results": [ { "rescuer_id": "uuid", "name": "…", "rescuer_type": "Medical rescuer",
      "skills": ["medical_rescue"], "area_locality": "…", "distance_km": 1.22, "capacity": 2, "active_assignments": 0,
      "is_available": true, "verification_status": "Verified" } ] },
  "facilities": { "radius_km": 5, "radii_searched": [5], "results": [ /* facility search rows, §7 */ ] } }
```
No coordinates → `{ "reason": "NO_COORDINATES", "rescuers": [], "facilities": [] }`.

### `POST /api/incidents/:id/notify-rescuers` (verified rescuer / admin) · 10 per 10 min
```json
{ "help_types": ["medical_rescuer","transport"], "radius_km": null, "message": "Dog cannot walk, needs pickup" }
```
Creates assignment offers + in-app notifications for up to `MAX_NOTIFY_PER_INCIDENT` eligible rescuers (verified, available, free capacity, matching skills, within search radius **and** their own service radius). Radius auto-expands 5 → 10 → 25 km unless `radius_km` given.
```json
{ "notified": 2, "offers_created": 2, "delivery": "in_app (stored in notifications table, pushed via Supabase Realtime)",
  "radius_km": 10, "radii_searched": [5, 10], "expires_at": "…",
  "results": [ { "rescuer_id": "uuid", "name": "…", "distance_km": 6.8, "assignment_id": "uuid" } ] }
```
Nobody found → `200` with `"notified": 0, "reason": "NO_ELIGIBLE_RESCUERS" | "NO_COORDINATES" | "ALL_ALREADY_OFFERED", "message": "…"`. **Show the real count; never say "rescuers notified" when `notified` is 0.**
`help_types`: `medical_rescuer, animal_rescuer, transport, feeder, foster_support, cruelty_response, lost_and_found, veterinary_clinic, shelter, community_support`.

---

## 3b. Rescuer alerts, second opinions and operational priority (migration 0010)

**In-app only.** Alerts are rows in `notifications`, delivered by Supabase Realtime and read with the existing `GET /api/me/notifications`. **There is no SMS, email or push.**

### Alerts
- **Who:** rescuers who are **verified, active, opted in** and have a linked, non-suspended account (never the reporter), narrowed by location:
  - **Incident has coordinates:** only rescuers who are **available**, have **free capacity**, and whose own `service_radius_km` covers the incident (`find_eligible_rescuers`).
  - **No coordinates:** nobody can be judged nearby, so **every** such rescuer is alerted rather than no one.
  - **Coordinates, but no opted-in rescuer covers them:** wider fallback to **every** such rescuer. The alert says so and is never presented as a nearby match. If the nearby search itself fails (database error), there is **no** fallback.
  - The audit entry (`alert.broadcast`) records `delivery`: `nearby`, `wider_fallback`, `no_coordinates_citywide` or `none`, plus `nearby_reason` when a fallback was used.
- **When:** as soon as the AI assessment finishes (completed, failed or skipped), or after **2 minutes** (`AI_ALERT_MAX_WAIT_MS`) if the AI is still running.
- **Duplicates:** at most **one** `incident_alert` per rescuer per incident, plus one `incident_escalation` when the priority becomes **critical**.
- **Not an assignment:** an alert never creates an assignment. Accepting a rescue is still `POST /api/rescue-assignments/:id/accept` on an offer.

Notification row (as the frontend receives it via Realtime or `/me/notifications`):
```json
{ "id": "uuid", "type": "incident_alert", "incident_id": "uuid", "channel": "in_app", "read_at": null,
  "title": "New incident: Medical attention · AI provisional HIGH",
  "body": "Incident <uuid>\nArea: Dasarahalli, Bengaluru\nReport: Dog with head stuck in a jar… [number removed]\nAI provisional severity: HIGH · urgency: urgent\nVisible warning signs (AI-observed): entrapment\nCurrent priority: HIGH\nAI assessment is provisional and requires human verification.\nThis alert is not an assignment; accepting a rescue is a separate step.\nReview: /incidents/<uuid>/review" }
```
- **Content:** only the locality is included, never the street address. Phone numbers and emails typed into the description are replaced with `[number removed]` / `[email removed]`.
- **If the AI hasn't finished or failed,** the body says `AI assessment: pending` or `AI assessment: unavailable — assess from the report and photos`.
- **Escalations** use `type: "incident_escalation"` and the title `ESCALATED to CRITICAL: …`.

### `PATCH /api/rescuers/me/alerts` (signed-in user with a rescuer profile) — opt in or out
Body `{ "incident_alerts_opt_in": true }` → `{ "id", "incident_alerts_opt_in", "verification_status", "is_active", "will_receive_alerts": true }`. The default is **off**, and only verified, active rescuers receive alerts.

### Review page `/incidents/:id/review` (frontend route); what to call
1. `GET /api/incidents/:id`: the report, photos (signed URLs for operators) and the `ai_assessment` sections.
2. `GET /api/incidents/:id/priority`: the working priority and its history.
3. `GET /api/incidents/:id/reviews`: rescuer opinions. **Blind:** a rescuer sees the others only after submitting their own; admins always see them.
4. `POST /api/incidents/:id/reviews`: submit an opinion.

### `POST /api/incidents/:id/reviews` (verified rescuer or admin; **not** on your own report; never the AI) → 201
```json
{ "severity": "low|medium|high|critical|unclear", "urgency": "routine|urgent|immediate|uncertain",
  "opinion": "agree|underestimated|overestimated|cannot_determine", "explanation": "at least 10 characters" }
```
Response:
```json
{ "review": { "id": "uuid", "incident_id": "uuid", "ai_assessment_id": "uuid", "reviewer_user_id": "uuid", "rescuer_id": "uuid",
              "severity": "high", "urgency": "urgent", "opinion": "underestimated", "explanation": "…", "created_at": "…" },
  "priority": { "from": "medium", "to": "high", "changed": true, "outcome": "escalated" },
  "message": "Priority raised." }
```
`outcome`:
- `escalated` / `set`: the priority was raised or set.
- `agreed`: same as now.
- `downgrade_requires_admin`: the opinion is stored, but the priority isn't lowered.
- `urgent_review_requested`: severity `unclear`; the incident is flagged.

Each opinion is a separate record. The AI assessment is never changed.

### `GET /api/incidents/:id/reviews` (verified rescuer or admin)
`{ "data": [review…], "hidden_count": 0 }`. Before submitting your own: `{ "data": [], "hidden_count": 2, "note": "Submit your own review…" }`.

### `GET /api/incidents/:id/priority` (verified rescuer or admin)
```json
{ "incident_id": "uuid", "operational_priority": "high", "source": "rescuer", "updated_at": "…", "needs_urgent_review": false,
  "history": [ { "from_priority": null, "to_priority": "medium", "source": "ai", "ai_assessment_id": "uuid", "reason": "AI provisional severity medium", "created_at": "…" },
               { "from_priority": "medium", "to_priority": "high", "source": "rescuer", "actor_id": "uuid", "rescuer_review_id": "uuid", "reason": "Rescuer review: underestimated", "created_at": "…" } ] }
```
**Rules:**
- The priority starts from the AI's severity. The AI can only **raise** it.
- Any verified rescuer can **raise** it immediately; a lower opinion is **never** applied.
- `unclear` stays `unclear` with `needs_urgent_review: true`. It's never auto-converted to high.
- AI failure → `needs_urgent_review: true` and no priority is invented.
- Every change is a history row.

### `POST /api/admin/incidents/:id/priority` (admin + MFA) — admin-confirmed priority, any direction
Body `{ "priority": "medium", "reason": "Vet examined: superficial wound." }` → `{ "from": "high", "to": "medium", "changed": true }`. It's recorded with `source: "admin"`.

### What the AI can't do (unchanged and tested)
It can't submit reviews, set priority, verify, accept, mark rescued or close. Proximity-based dispatch offers (`notify_eligible_rescuers`) are unchanged, and separate from alerts.

### Reporter phone numbers
**They're not shared in this phase.** No endpoint, notification or log contains reporter contact details.

---

## 3c. Two-stage reporter assessment, welfare vs medical (no migration)

### Reporter answers
Send them with `POST /api/incidents` (`reported_symptoms`, optional top-level `welfare_status`) or later with `POST /api/incidents/:id/answers`. They're stored in `reported_symptoms` (jsonb).

| Key | Answers | Question |
|---|---|---|
| `welfare_status` | abandoned · lost · community_animal · unknown | What is the situation with this animal? |
| `eating_normally` | yes · no · unsure | Is the animal eating normally? |
| `drinking_normally` | yes · no · unsure | Is it drinking water normally? |
| `can_stand_independently` | yes · no · unsure | Can the animal stand up independently? |
| `walks_normally_once_standing` | yes · no · unsure | Once standing, can it walk normally? *(only if it can stand)* |
| `weak_or_lethargic` | yes · no · unsure | Does it appear unusually weak or lethargic? |
| `condition_worsening` | yes · no · unsure | Is its condition getting worse? *(only if there's a concern)* |
| `vomiting_or_diarrhoea` | yes · no · unsure | Have you noticed vomiting or diarrhoea? |
| `coughing_or_breathing_difficulty` | yes · no · unsure | Have you noticed coughing or difficulty breathing? |
| `wounds_bleeding_swelling_discharge` | yes · no · unsure | Are there wounds, bleeding, swelling or unusual discharge? |
| `seizures` | yes · no · unsure | Has the animal had seizures? |
| `seizure_ongoing` | yes · no · unsure | Is the animal currently having a seizure? *(if seizures = yes)* |
| `multiple_seizures` | yes · no · unsure | Has it experienced more than one seizure? *(if seizures = yes)* |
| `recovered_after_seizure` | yes · no · unsure | Has it regained consciousness and returned to normal since the seizure? *(if exactly one, not ongoing)* |
| `recovered_between_seizures` | yes · no · unsure | Has it regained consciousness and returned to normal between episodes? *(if more than one)* |
| `seen_consuming_poison` | yes · no · unsure | Was the animal seen consuming a potentially poisonous substance? |
| `poisoning_suspected` | yes · no · unsure | Is poisoning suspected? |
| `poison_substance` | text ≤ 200 | If known, what substance was involved? *(if either poisoning answer is yes)* |
| `vet_confirmed_poisoning` | yes · no · unsure | If a veterinarian has examined the animal, did they confirm poisoning? *(if either poisoning answer is yes)* |
| `examined_by_vet` | yes · no · unsure | Has a veterinarian examined it? |
| `other_symptoms` | text, ≤ 500 characters | Are there any other symptoms? |

- **Display:** show "unsure" as **"Not sure / unable to observe"**. Never require an answer.
- **Original keys:** the 10 original keys (`visible_bleeding` … `environmental_danger`) are still accepted.
- **Where the text lives:** `GET /api/meta` returns `situation_question`, `medical_questions`, `other_symptoms_question` and `welfare_statuses`.

### `GET /api/incidents/:id/questions` (reporter of the incident, verified rescuer or admin)
```json
{ "incident_id": "uuid", "stage": "situation | medical | complete", "appears_healthy": true, "ai_status": "pending | available | unavailable",
  "questions": [ { "key": "welfare_status", "text": "What is the situation with this animal?", "type": "single_choice",
                   "options": [ { "value": "abandoned", "label": "The animal appears abandoned." }, { "value": "lost", "label": "…" },
                                { "value": "community_animal", "label": "…" }, { "value": "unknown", "label": "I am not sure." } ] } ],
  "remaining_stages": ["medical"], "answers": { }, "answers_revision": 3, "note": "Never ask the reporter to approach, touch or move an injured animal…" }
```
- **`answers_revision`:** increases by 1 each time the stored answers change. Send it back as `expected_revision` (recommended).
- **Order:** if the photo shows no warning signs, `situation` comes first; otherwise `medical` comes first.
- **No repeats:** answered keys aren't returned again.
- **Follow-ups:** `able_to_stand` and `condition_worsening` appear only when they're relevant.

### `POST /api/incidents/:id/answers` (reporter of the incident, verified rescuer or admin; never the AI)
Body `{ "answers": { "eating_normally": "yes", "weak_or_lethargic": "unsure", "welfare_status": "abandoned" }, "expected_revision": 3 }` (`expected_revision` optional), returning:
```json
{ "incident_id": "uuid", "saved": ["eating_normally", "weak_or_lethargic", "welfare_status"], "changed": ["…"], "answers_revision": 4,
  "reevaluation": { "mode": "rules_only", "assessment_id": "uuid", "derived_from_assessment_id": "uuid", "severity": "low", "welfare_status": "abandoned", "ai_calls": 0 },
  "next": { "stage": "medical", "questions": [ … ] } }
```
- **`rules_only`:** the deterministic rules ran again on the stored AI result (**no AI call**) and saved a new assessment row. The original AI assessment isn't changed.
- **`ai_queued`:** no AI result existed yet, so the normal assessment was queued.

### Answer rules
- **Definite answers:** they're never overwritten by "unsure" or left empty. A reporter can't change a definite answer (it's returned in `not_changed`); a verified rescuer or admin can (returned in `corrections`, and audited).
- **Repeats:** an identical resubmission is a no-op (`changed: []`, `reevaluation.mode: "none"`). This also holds when two identical submissions arrive at the same time: one write, one re-evaluation.
- **Concurrent edits (409):** a save only succeeds if the answers haven't changed since they were read (optimistic concurrency, no migration). If someone else saved in between:
  - they changed **different** questions → both sets are kept (the server re-reads once and merges);
  - they gave a **different definite answer to the same question** → **409**, nothing is overwritten;
  - you sent an `expected_revision` that is no longer current → **409**.

  The 409 body is the usual error plus `details`:
  ```json
  { "error": { "code": "CONFLICT", "message": "These answers were changed by someone else at the same time. Nothing was overwritten; reload and review.",
      "details": { "current_revision": 5, "conflicting_keys": ["eating_normally"], "current_answers": { "eating_normally": "no", … } } } }
  ```
  **Frontend:** show `current_answers`, let the user review, and resubmit with the new `expected_revision`.
- **Correction history:** each applied correction (old → new, `by`, `role`, `at`) goes to two places:
  - the incident keeps the **most recent 100** as a quick history; older ones drop out of it;
  - the **complete** history is in the immutable `audit_logs` table (`action: incident.answers`, `details.corrections`). That write happens straight after the save, but it isn't in the same transaction, so a failed audit insert is logged on the server and not retried.

  Neither the history nor the revision appears in `answers` or in any incident response.
- **Strict mode:** when `expected_revision` is sent, the server never auto-merges onto a newer revision, even in a race; it returns 409 instead.
- **`reevaluation.mode: "superseded"`:** a newer answer revision was saved straight after yours. That writer's re-evaluation includes your answers, so no older re-evaluation is added after it.
- **Closed incidents:** answers on Rescued or Closed incidents return **409**.
- **Access:** the reporter of the incident, a verified rescuer or an admin. Anyone else gets **403**; the AI agent gets 403. A bad ID or unknown key gets **400**.
- **Rate limits:** `POST` uses the write rate limit; both endpoints require sign-in.

### New fields in `ai_assessment` (additive; no existing field changed)
- **Review queue:** `review_queue`: `urgent` | `routine` | `none`, with `review_reasons` (strings). **Show the urgent and routine queues separately.** This is independent of `medical_emergency`.
- **`requires_human_review`** stays and equals `review_queue !== "none"`. **Behaviour change:** medium cases are now `true` (routine queue).
- **`assessment_kind`:** `ai` (a model call) | `rules_reevaluation` (the stored AI output re-checked after new answers; no AI call).
- **Also new:** `poisoning_suspected` (true/false) and `reporter_provided.poison_substance`.
`welfare_status`, `welfare_source` (reporter | report_category | none), `rescue_requirement` (yes | assess | community_support), `medical_severity` (same as `severity`), `medical_emergency`, `environmental_danger`, `assessment_metrics` (12 metrics), `follow_up_questions` (keys to ask next), `derived_from_assessment_id`, and `reporter_provided.welfare_status` / `reporter_provided.other_symptoms`.

**Show welfare and medical severity separately.** "Abandoned" isn't a medical state, and "low" medical severity doesn't mean no rescue is needed.

### Review fields: what each one means (they can never contradict each other)
| Field | Meaning | Do **not** read it as |
|---|---|---|
| `medical_severity` | Medical seriousness (same value as `severity`) | — |
| `medical_emergency` | `true` exactly when severity is high or critical | — |
| `review_queue` | Which human-review queue: `urgent`, `routine` or `none` | a severity |
| `requires_human_review` | `review_queue !== "none"`: a person should check the AI output | **an emergency** |

| Case | `medical_severity` | `medical_emergency` | `requires_human_review` | `review_queue` |
|---|---|---|---|---|
| Medium (e.g. not eating) | medium | false | true | routine |
| Critical (e.g. unresponsive) | critical | true | true | urgent |
| Healthy, well documented | low | false | false | none |

The server enforces this: high, critical and unclear are always `urgent`; medium is always reviewed (`routine`, or `urgent` when there's an uncertainty, a conflict, poisoning, seizures or environmental danger); only low may be `none`. An assessment that broke these rules would be refused, not stored. Older rows are given derived values.

**Frontend:** use `medical_emergency` (or `severity`) for emergency styling and `review_queue` for the review lists. A medium case with `requires_human_review: true` is **not** an emergency. *(Checked: no current frontend or backend code treats `requires_human_review` as an emergency.)*

### AI INSIGHT and evidence parameters (in `ai_assessment`; additive, `null` for older assessments)
```json
"ai_insight": { "label": "AI INSIGHT", "text": "… Severity is HIGH because of: reported cannot stand (backend safety rules). …", "visible_findings": [], "reporter_information": ["cannot stand"],
  "severity": "high", "severity_reasons": ["reported cannot stand"], "uncertainty": [], "recommended_urgency": "urgent", "generated_by": "rules_from_validated_evidence", "model_calls": 0 },
"evidence_parameters": { "mobility": { "status": "positive", "visual": "negative", "reporter": "positive", "source": "image_and_reporter" }, "…": "12 parameters" },
"severity_basis": [ { "severity": "high", "urgency": "urgent", "reason": "reporter: cannot stand" } ]
```
- **Display:** show `ai_insight.text` under the heading **AI INSIGHT**. It always matches the final severity and urgency.
- **`evidence_parameters[*].status`** is one of `positive | negative | unknown | conflicting | not_visually_assessable`. **Never show `unknown` as "no".**
- **`provider`** can also be `ollama`.

### Reporter free-text claims (`text-claims-v1`; additive, `null` for older assessments)
```json
"reported_text_claims": [ { "rule": "vehicle_strike", "label": "hit or run over by a vehicle", "kind": "event", "field": "injury_or_condition",
  "start": 47, "end": 55, "matched": "run over", "sentence": "Suspected fractured lower limbs after being run over by a car",
  "negated": false, "near_miss": false, "hedged": true, "historical": false, "status": "active", "version": "text-claims-v1" } ],
"text_follow_ups": ["Was the animal hit by a vehicle or did it fall?"],
"severity_basis": [ { "severity": "high", "urgency": "urgent", "reason": "reporter text (not visually confirmed): hit or run over by a vehicle \"run over\" (reporter is unsure)", "source": "reporter_text" } ]
```
- **`photo_consistent: true`** marks a counted claim whose matching photo sign is present. Its severity reason then reads "reporter text (also seen in the photo)", and AI INSIGHT says "consistent with the photo" instead of "not confirmed by the photo".
- **Claim `status`:** one of `active | confirmed_by_answer | contradicted_by_answer | negated | near_miss | past`. Only `active` and `confirmed_by_answer` count.
- **Show text claims as the reporter's account,** for example "Reported (not confirmed by the photo): hit or run over by a vehicle". **Never show them as photo findings.**
- **`severity_basis[*].source`** is one of `reporter_answer | photo | reporter_text`.
- **Each symptom parameter in `evidence_parameters` also has `reporter_text`** (`positive | contradicted_by_answer | not_reported`). When the text is the only positive source, it also has `basis: "reporter_text_unconfirmed"`.
- **`ai_insight.reported_text`** lists the labels of the text claims that count.

### Evidence provenance: poisoning and seizures (in `ai_assessment`)
Neither can be seen in a photo. Both are **reporter evidence** with `visually_detected: false`. If the model claims to see them, that claim is removed and recorded in `safety_adjustments`.

`poisoning_evidence`:
```json
{ "status": "vet_confirmed | witnessed_ingestion | suspected | none", "label": "reporter saw the animal consume a potentially toxic substance",
  "claims": [ { "claim": "seen consuming a potentially toxic substance", "source": "reporter", "strength": "witnessed" },
              { "claim": "poisoning confirmed by a veterinarian", "source": "reporter_relayed_veterinarian", "strength": "confirmed", "note": "Relayed by the reporter; not yet verified by ResQLink staff." } ],
  "substance": "rat poison", "visually_detected": false }
```
- **Strength** (strongest first): `vet_confirmed` > `witnessed_ingestion` > `suspected`.
- **Severity:** all three are **high / urgent** (urgent veterinary assessment) and go to the urgent review queue. A vet confirmation only counts if poisoning was suspected or witnessed.
- **Overrides:** collapse, unresponsiveness and other critical signs make the case **critical**.

`seizure_evidence`: `{ "status": "…", "source": "reporter", "visually_detected": false, "note": "…" }`

| `status` | Severity |
|---|---|
| `ongoing` | critical / immediate |
| `repeated_without_recovery` | critical / immediate |
| `single_without_recovery` | critical / immediate |
| `repeated_with_recovery` | high / urgent |
| `single_with_recovery` | high / urgent (still urgent vet assessment) |
| `repeated_recovery_unknown` | high / urgent, follow-up `recovered_between_seizures` |
| `single_recovery_unknown` | high / urgent, follow-up `recovered_after_seizure` |
| `details_unknown` | high / urgent, follow-ups `seizure_ongoing`, `multiple_seizures` |
| `none` | — |

---

## 4. Rescue assignments

### `GET /api/rescue-assignments` (auth) — rescuers see their own; admins see all
Query: `status=Offered|Accepted|Declined|Expired|Cancelled|Completed`, `incident_id`.
```json
{ "data": [ { "id": "uuid", "incident_id": "uuid", "rescuer_id": "uuid", "status": "Offered", "distance_km": 1.22,
  "match_reason": "Skills: medical_rescue; 1.22 km away", "offered_via": "agent", "offered_at": "…", "responded_at": null, "expires_at": "…",
  "incident": { "title": "…", "category": "Medical attention", "species": "Dog", "area_locality": "Begur", "rescue_status": "Under review",
                "medical_attention_required": "Yes", "latitude": 12.88, "longitude": 77.62, "location_precision": "Exact" } } ] }
```

### `POST /api/rescue-assignments/:id/accept` (verified rescuer who was offered)
→ 200 `{ "ok": true, "assignment_id": "uuid", "incident_id": "uuid", "rescuer_id": "uuid", "rescue_status": "Assigned" }`
→ 409 `ALREADY_ASSIGNED` if another rescuer won (atomic; exactly one can win) · 409 `CONFLICT` (expired / not Offered) · 409 `CAPACITY` · 403.

### `POST /api/rescue-assignments/:id/decline` — body `{ "note": "Too far today" }` → `{ "id", "status": "Declined" }`
### `POST /api/rescue-assignments` (admin) — manual offer `{ "incident_id", "rescuer_id", "message" }` → 201 `{ assignment_id, notified: 1 }`

---

## 5. Notifications

### `GET /api/me/notifications?unread_only=true&limit=50` (auth)
```json
{ "data": [ { "id": "uuid", "type": "rescue_request", "title": "Rescue request: Medical attention (Dog) — 1.22 km away",
   "body": "Near Begur. Medical attention reported. Open ResQLink to accept or decline.",
   "incident_id": "uuid", "assignment_id": "uuid", "channel": "in_app", "read_at": null, "created_at": "…" } ],
  "unread_count": 3 }
```
`type`: `rescue_request` · `assignment_update` · `incident_update` · `rescuer_verification` · `system`.
### `POST /api/me/notifications/read` — `{ "ids": ["uuid"] }` or `{ "all": true }` → `{ "ok": true }`
Live push: §11.

---

## 6. Rescuers & volunteers

`rescuer_type`: `Animal welfare activist` · `Medical rescuer` · `Feeder` · `Transport volunteer` · `General volunteer` · `Rescue organisation` (legacy imported: `Rescuer`, `Volunteer`, …)
`skills`: `medical_rescue, first_aid, animal_rescue, transport, feeding, fostering, cruelty_response, large_animal, wildlife, lost_and_found, blood_donor_coordination`

Public rescuer object (coordinates rounded to ~1 km for the public; exact for self/operators):
```json
{ "id": "uuid", "name": "…", "rescuer_type": "Medical rescuer", "organization_name": null, "area_locality": "Indiranagar",
  "city": "Bengaluru", "species_focus": ["Dog"], "skills": ["medical_rescue","first_aid"], "is_available": true,
  "availability_notes": "Evenings", "public_contact_note": "Reach via ResQLink", "verification_status": "Verified",
  "latitude": 12.97, "longitude": 77.64, "location_precision": "Approximate", "service_radius_km": 5 }
```
Self/operators also get `capacity, is_active`. Phone numbers are never public; admins/verified rescuers get `private_contact` on `GET /api/rescuers/:id` (audited).

- `GET /api/rescuers` (public) — verified, active only. Query: `rescuer_type, skill, available=true, locality, page, page_size`.
- `GET /api/rescuers/:id` (public for verified)
- `POST /api/rescuers/apply` (auth) — become a rescuer; status `Pending` until an admin verifies. Role stays `user` until then.
```json
{ "name": "Asha R", "rescuer_type": "Medical rescuer", "organization_name": null, "skills": ["medical_rescue","first_aid","transport"],
  "species_focus": ["Dog","Cat"], "area_locality": "Indiranagar", "latitude": 12.9719, "longitude": 77.6412,
  "service_radius_km": 8, "capacity": 2, "is_available": true, "availability_notes": "Evenings",
  "public_contact_note": null, "phone": "+91 98xxxxxxx" }
```
- `GET /api/rescuers/me`, `PATCH /api/rescuers/me` (own profile only) — any of the fields above except `phone`. Toggle availability: `{ "is_available": false }`. Cannot change verification.
- `POST /api/rescuers/search` (operators) — `{ "latitude", "longitude", "skills": [], "radius_km": null, "require_available": true, "limit": 10 }` → same shape as `nearby.rescuers`.

---

## 7. Facilities

Types: `Veterinary Clinic` · `Animal Shelter` · `Boarding Facility` · `Rescue Organisation` · `NGO` · `Rescue Center` · `ABC / Sterilization Center` · `Other` (boarding ≠ shelter).
```json
{ "id": "uuid", "name": "Petsfirst", "facility_type": "Veterinary Clinic", "address": "…", "area_locality": "…", "city": "Bengaluru",
  "latitude": null, "longitude": null, "location_precision": "Approximate", "public_phone": "…", "public_email": null, "website_url": null,
  "operating_hours": "…", "emergency_24x7": false, "services": ["Veterinary Care"], "species_accepted": [], "capacity": null,
  "availability": "Unknown", "verification_status": "Unverified", "completeness_status": "Insufficient", "source_name": "…" }
```
- `GET /api/facilities` (public) — `facility_type, service, emergency_24x7, locality, verified_only, page, page_size`
- `GET /api/facilities/:id` (public)
- `POST /api/facilities/search` (public) — `{ "latitude", "longitude", "facility_types": ["Veterinary Clinic"], "services": [], "radius_km": null, "limit": 10 }` → `{ radius_km, radii_searched, results: [{ facility_id, name, facility_type, services, address, area_locality, latitude, longitude, distance_km, emergency_24x7, availability, public_phone, verification_status }] }`. Facilities without coordinates are not returned (cannot be ranked by distance).
- Admin: `POST /api/admin/facilities`, `PATCH /api/admin/facilities/:id` (fields as object above).

---

## 8. Community Help Board (separate from incidents, no direct messaging)

`post_type` (stored value → label): `Blood Donor`→Blood donor request · `Transport`→Transport assistance · `Feeder`→Feeding assistance · `Advice / Assistance`→Guidance / advice · `Volunteer`→Volunteer assistance · `Supplies`→Supplies / resources · `Other`
`status`: `Open` · `Partially fulfilled` · `Fulfilled` · `Closed` · `Expired`

```json
{ "id": "uuid", "post_type": "Blood Donor", "post_type_label": "Blood donor request", "direction": "Request",
  "title": "Need DEA 1.1 negative donor", "description": "…", "animal_type": "Dog", "urgency": "High",
  "location_text": null, "area_locality": "HSR Layout", "city": "Bengaluru", "latitude": null, "longitude": null,
  "location_precision": "Approximate", "needed_by": null, "status": "Open", "verification_status": "Unverified",
  "related_incident_id": null, "public_contact_note": "Reply here", "is_own_post": false, "reply_count": 2,
  "created_at": "…", "updated_at": "…" }
```
- `GET /api/community/posts` (public) — `post_type, status, open_only=true, urgency, locality, mine=true, page, page_size`
- `GET /api/community/posts/:id` (public) — post + `replies: [{ id, reply_text, reply_type, status, sender_name, sender_is_verified_rescuer, is_own_reply, created_at }]`
- `POST /api/community/posts` (auth) — `{ post_type, direction: "Request"|"Offer", title, description, animal_type, urgency: "Critical"|"High"|"Normal"|"Low", location_text, area_locality, latitude, longitude, needed_by, related_incident_id, public_contact_note, media_id }` → 201
- `PATCH /api/community/posts/:id/status` (creator or admin) — `{ "status": "Fulfilled", "note": null }`
- `GET /api/community/posts/:id/replies` (public) → `{ data: [replies] }`
- `POST /api/community/posts/:id/replies` (auth) — `{ "reply_text": "I can drive at 6pm", "reply_type": "Offer to help" | "Comment" }` → 201 (409 if post Closed/Expired)
- `PATCH /api/community/posts/:id/replies/:replyId` — `{ "status": "Hidden"|"Removed"|"Active" }` (admin; authors may only `Removed` their own)

---

## 9. Adoption / fostering / rehoming (discovery only)

**No applications are stored in ResQLink.** "I'm Interested" opens `application.url` (the team's existing Google Form) in a new tab. No account needed to browse or apply.

```json
{ "id": "uuid", "listing_type": "Adoption", "animal_name": "Bruno", "species": "Dog", "animal_type": "Dog", "breed": "Indie",
  "age_text": "8 months", "gender": "Male", "vaccination_status": "…", "sterilization_status": "…", "health_notes": "…",
  "medical_history": null, "temperament_notes": "…", "description": "…", "area_locality": "…", "city": "Bengaluru",
  "latitude": null, "longitude": null, "location_precision": "Approximate", "status": "Available",
  "verification_status": "Unverified", "public_contact_note": null, "posted_at": "…",
  "photos": [ { "id": "uuid", "media_type": "image", "url": "https://…signed…", "expires_in": 3600 } ],
  "application": { "method": "external_google_form", "url": "https://forms.gle/7ccnLe7uiRXcmzhTA", "prefilled": false,
                   "note": "Applications are handled by the ResQLink team outside the app. Submitting the form does not reserve the animal." } }
```
- `GET /api/adoptions` (public) — default shows `Available` + `On hold`. Query: `listing_type, status, species, gender, locality, include_closed, page, page_size`
- `GET /api/adoptions/:id` (public)
- Admin: `POST /api/admin/adoptions`, `PATCH /api/admin/adoptions/:id` — fields above + `media_ids` (from uploads with `purpose=listing`). Statuses: `Available`, `On hold`, `Adopted`, `Closed`.

Photo URLs are signed and expire (1 h): refetch rather than caching URLs.

---

## 10. Map — all five layers in one call

### `GET /api/map/layers?layers=incidents,community,adoptions,facilities,rescuers&incident_scope=active` (public)
```json
{ "layers": {
  "incidents":  { "type": "FeatureCollection", "features": [ … ], "meta": { "records_without_coordinates": 13 } },
  "community":  { "type": "FeatureCollection", "features": [ { "properties": { "layer": "community", "id", "title", "post_type", "post_type_label", "status", "urgency", "location_precision" } } ], "meta": { … } },
  "adoptions":  { "…": "properties: layer, id, listing_type, animal_name, animal_type, status, location_precision, area_locality" },
  "facilities": { "…": "properties: layer, id, name, facility_type, emergency_24x7, availability, verification_status, location_precision" },
  "rescuers":   { "…": "properties: layer, id, name, rescuer_type, is_available, skills, location_precision (Approximate for public)" } } }
```
- Each layer is independent; request only the toggled ones via `layers=`.
- Only records with stored coordinates appear; use `meta.records_without_coordinates` to show e.g. "13 reports without a map location — see list".
- `incident_scope=history` shows Rescued/Closed (incident history layer).
- Marker icons by category/type. **Don't use category colours for urgency/severity** (reserved for AI urgency display).
- OSM tiles: `https://tile.openstreetmap.org/{z}/{x}/{y}.png` with attribution `© OpenStreetMap contributors`; respect the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) (no heavy prefetching).
- Bangalore default view: center `[12.9716, 77.5946]`, zoom 12.

**Current data note:** none of the imported records have coordinates yet, so the map will be empty until new reports with pins are created or the dataset teammate adds coordinates. That is correct behaviour.

---

## 11. Realtime notifications (Supabase, in the browser)

```js
supabase.channel('my-notifications')
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${user.id}` },
      (payload) => showToast(payload.new))
  .subscribe()
```
RLS only delivers the signed-in user's own rows. Mark read via the API (§5).

---

## 12. Uploads (images)

### `POST /api/uploads` (auth, `multipart/form-data`) · 30/hour
Fields: `file` (JPEG/PNG/WebP, ≤ 5 MB — checked by file content, not extension), `purpose` = `incident` (default) | `community` | `listing` (admin).
```json
{ "id": "uuid", "storage_path": "incidents/<user>/<uuid>.jpg", "mime_type": "image/jpeg", "file_size_bytes": 182311,
  "created_at": "…", "url": "https://…signed…", "expires_in": 3600 }
```
Flow: upload first → send the returned `id` in `media_ids` (incidents/listings) or `media_id` (community post). Files live in a **private** bucket; only signed URLs are returned. Strip EXIF location client-side if possible.

---

## 13. Admin (`/api/admin/*` — admin role **and** MFA `aal2`)

- `GET /api/admin/users?role=&page=` → `{ data: [{ id, display_name, role, is_suspended, created_at }], … }`
- `PATCH /api/admin/users/:id` — `{ "role": "user"|"rescuer"|"admin", "is_suspended": true }` (cannot change self; `rescuer` requires a verified rescuer profile)
- `GET /api/admin/rescuers?verification_status=Pending` — rescuer applications
- `PATCH /api/admin/rescuers/:id/verification` — `{ "verification_status": "Verified"|"Rejected"|"Suspended"|"Pending", "note": "…" }` (Verified also grants role `rescuer`; cannot verify yourself)
- `GET /api/admin/audit-logs?action=&entity_type=&entity_id=&channel=api|mcp|agent|import&page=`
- Facilities/listings: §7, §9.

### `GET /api/admin/ai-usage?days=7` (admin + MFA) — OpenRouter usage from recorded attempts
```json
{ "window_days": 7, "assessments": 4, "completed": 3, "failed": 1, "skipped": 0, "in_progress": 0,
  "total_calls": 6, "rate_limited_429": 2, "repair_requests": 0, "average_calls_per_completed": 1.33,
  "calls_per_model": { "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free": { "calls": 4, "successful": 3, "failed": 1, "rate_limited_429": 0, "repairs": 0 } },
  "per_assessment": [ { "assessment_id": "uuid", "incident_id": "uuid", "status": "completed", "model_used": "…:free", "total_calls": 1, "rate_limited_429": 0, "repair_requests": 0, "duration_ms": 31000, "created_at": "…" } ],
  "cooldowns": [ { "model": "google/gemma-4-26b-a4b-it:free", "since": "…", "until": "…", "status": 429, "reason": "rate_limited" } ],
  "note": "Counts are HTTP requests sent by this backend. Whether each request … counts against the OpenRouter free allowance is not confirmed by the provider." }
```

### Locality reference points (admin)
Used only to draw an approximate circle for incidents that name a locality but have no coordinates. **Only `Verified` entries are used.**
- `GET /api/admin/localities?verification_status=Unverified|Verified|Rejected`
- `POST /api/admin/localities` `{ name, region?, latitude, longitude, radius_m (100–25000), source (required), source_ref?, notes? }` → 201, always `Unverified`
- `PATCH /api/admin/localities/:id` `{ verification_status?: "Verified"|"Rejected"|"Unverified", radius_m?, notes? }` (records who verified it and when)
CLI equivalent: `npm run localities` (proposes entries from OpenStreetMap as Unverified), `-- --verify "<name>" --by <admin email>`.

## 14. MCP keys (for MCP clients)
- `POST /api/me/mcp-keys` (verified rescuer/admin) — `{ "label": "Claude Desktop" }` → 201 `{ id, label, key_prefix, api_key: "rql_…", warning }` (shown once)
- `DELETE /api/me/mcp-keys/:id` → `{ id, revoked: true }`

## 15. Rate limits
Global 300/min per user or IP · reports 10/h · notifications 10/10 min · uploads 30/h · writes 30/min · AI re-runs 20/h. 429 body: `{ "error": { "code": "RATE_LIMITED", "message": "…" } }`.

## Change log
- 2026-12-01 v1 — initial contract.
- 2026-12-01 — §3c: `answers_revision` / `expected_revision` and 409 conflict `details`; review-field meanings; `poisoning_evidence`, `seizure_evidence`; new questions `recovered_after_seizure`, `vet_confirmed_poisoning`.
