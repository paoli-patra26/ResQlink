# ResQLink Database Schema

Supabase project `resqlink-db` (Postgres 17). Owner of field names: backend. Migrations: `supabase/migrations/` (applied in filename order).

The eight base tables were created directly by the dataset teammate before migrations existed. Every migration after that only adds to the schema. Legacy values found in imported rows are still accepted, and nothing was deleted.

## Access model
- **Browser (anon / authenticated key):** no table privileges, except reading your own `notifications` (Realtime) and your own `profiles` row. All reads and writes go through the Node API.
- **Backend (service role):** select, insert, update and delete, used only after the API or MCP layer has checked the caller's identity and role.
- RLS is on for every table. Policies are defence in depth in case grants are ever widened.
- Role helpers (`private.app_role`, `private.is_admin`, `private.is_verified_rescuer`) live in a schema that the REST API does not expose.

## Tables

### Module A: Incidents
**`incidents`**: one row per report.
| Column | Notes |
|---|---|
| id uuid PK, external_key text unique | `external_key` = source reference from the dataset (duplicate guard) |
| title, category, incident_subtype, sub_category, description | category ∈ `medical_attention` / `suspected_cruelty` / `abandonment_lost_found` (migration 0008 mapped the old labels). `incident_subtype` ∈ abandonment / lost / found, only for abandonment_lost_found, NULL when unknown. `sub_category` stays free text from the source |
| species (API: `animal_type`), breed_or_appearance, animal_count, age_group, injury_or_condition | |
| medical_attention_required | Yes / No / Unsure, kept separate from category |
| location_text, area_locality, city, latitude, longitude | lat and lng are both null or both set; range is checked |
| location_precision | Exact / Approximate / Unknown. Never Exact without coordinates |
| location_uncertainty_m | optional radius (m) around approximate coordinates; NULL = unknown |
| location_is_sensitive | if true, the public sees the location rounded to about 1 km |
| incident_occurred_at, incident_date, incident_time, incident_date_precision | when the incident happened… |
| reported_at | …which is kept separate from when it was reported |
| reporter_id → auth.users, reporter_contact_id → private_contacts, reporter_type | never returned publicly |
| additional_information | follow-ups are appended with timestamps; the original description is never overwritten |
| rescue_status | Reported, Under review, Verified, Assigned, Attending, In progress, Rescued, Closed, Unknown (legacy: outcome not known) |
| completeness_status, missing_information text[] | calculated, never filled in |
| verification_status, verified_by, verified_at | Unverified / Reviewed / Verified / Flagged / Rejected (human only) |
| assigned_rescuer_id → rescuers, assigned_facility_id → facilities | |
| potential_duplicate_of, duplicate_confidence, flag_for_review, review_notes | |
| source_name, source_message_refs text[], image_reference | provenance |

**`incident_status_history`** (append-only): incident_id, field (rescue_status / verification_status), from_value, to_value, note, actor_id, channel, created_at.
**`incident_media`**: files in the private bucket `resqlink-media`. Columns: incident_id / community_post_id / adoption_listing_id, storage_path, mime_type, contains_pii, contains_sensitive_content, uploaded_by, and the dataset's matching fields.
**Migration 0009 (applied 2026-12-01; see docs/AI_ASSESSMENT.md):** `incidents.reported_symptoms` jsonb, `someone_helping`, `ai_photo_consent`. `ai_assessments`: statuses pending/processing/completed, plus severity, urgency, medical_attention, rescuer_summary, assessment_mode, images_analysed, input_hash, attempts, coordination_status/summary, requested_by, started_at, completed_at, updated_at, and a unique partial index allowing one active run per incident.

**`ai_assessments`**: AI output, stored separately from the reporter's data. Columns: status (succeeded / failed / skipped), provider (`openrouter` / `anthropic` / `rules`), model, urgency_level (critical / high / medium / low / uncertain), urgency_reason, confidence, requires_human_review, recommended_help_types, missing_information, follow_up_question, output jsonb, tool_calls jsonb (the MCP calls the agent made).

### Rescue workflow
**`rescue_assignments`**: incident_id, rescuer_id, status (Offered / Accepted / Declined / Expired / Cancelled / Completed), distance_km, match_reason, offered_by, offered_via (api / mcp / agent), expires_at, responded_at.
- `unique (incident_id, rescuer_id)`
- **partial unique index on incident_id where status = 'Accepted'**, so the database can never hold two accepted rescuers for one incident.
- `accept_rescue_assignment(assignment, user)` locks the incident row (`FOR UPDATE`), re-checks ownership, verification, expiry and capacity, then accepts this offer and expires the others. Callable by the service role only.

**`notifications`**: recipient_id, type, title, body, incident_id, assignment_id, channel `in_app`, read_at. This table is in the `supabase_realtime` publication.

### Module B: Community Help Board
**`community_posts`**: post_type (Blood Donor / Transport / Feeder / Advice / Assistance / Volunteer / Supplies / Other), direction (Request / Offer), title, description, species, urgency, location fields plus location_precision, needed_by, status (Open / Partially fulfilled / Fulfilled / Closed / Expired), creator_id, related_incident_id, public_contact_note, provenance.
**`help_replies`**: community_post_id, reply_text, reply_type (Comment / Offer to help), status (Active / Hidden / Removed), sender_id, rescuer_id, moderated_by.

### Module C: Adoption listings (discovery only)
**`adoption_listings`**: listing_type (Adoption / Fostering / Rehoming), animal_name, species, breed, age_text, gender, vaccination_status, sterilization_status, health_notes, medical_history, temperament_notes, description, location fields, status (Available / On hold / Adopted / Closed), caretaker links, contact_id → private_contacts, created_by.
There are **no application tables**. Applications go to the Google Form.

### Module D: Facilities, rescuers
**`facilities`**: name, facility_type (Veterinary Clinic / Animal Shelter / Boarding Facility / Rescue Organisation / NGO / Rescue Center / ABC / Sterilization Center / Other), address, locality, coordinates, location_precision, public_phone / email / website, operating_hours, emergency_24x7, services[], species_accepted[], capacity, availability (Available / Limited / Full / Closed / Unknown), verification_status.
**`rescuers`**: user_id → auth.users (unique), name, role (API: `rescuer_type`), organization_name, skills[], species_focus[], area_locality, latitude/longitude, location_precision, service_radius_km, is_available, capacity, verification_status (Unverified / Pending / Reviewed / Verified / Rejected / Suspended), verified_by/at, is_active, private_contact_id.
**`private_contacts`**: phone, WhatsApp, email and raw contact text. Server only (RLS on, no policies, no grants).

### Users, security
**`profiles`**: id → auth.users, display_name, role (user / rescuer / admin), is_suspended. Created by a trigger on sign-up.
**`admin_bootstrap_emails`**: an address listed here becomes admin once its email is **confirmed**. Server only.
**`locality_reference`**: reference centre points for localities (name, name_key unique, region, latitude, longitude, radius_m, source, source_ref, verification_status Unverified / Verified / Rejected, verified_by/at, notes). Server only. The API uses **Verified** rows only, to draw approximate circles for incidents that have a locality but no coordinates. Never copied into `incidents`, never used for dispatch.
**`audit_logs`**: append-only (a trigger blocks UPDATE and DELETE). Columns: actor_id, actor_role, channel (api / mcp / agent / system / import), action, entity_type, entity_id, details, ip.
**`mcp_api_keys`**: user_id, label, key_prefix, key_hash (SHA-256), last_used_at, revoked_at.

## Functions
- `distance_km(lat1, lng1, lat2, lng2)`: haversine distance. PostGIS isn't needed at city scale.
- `find_eligible_rescuers(lat, lng, radius_km, skills[], roles[], require_available, limit)`: verified, active, available, has free capacity, has coordinates, within the search radius **and** the rescuer's own service radius, with overlapping skills. Ordered by distance.
- `find_nearby_facilities(lat, lng, radius_km, types[], services[], limit)`
- `accept_rescue_assignment(assignment_id, user_id)`: see above.
