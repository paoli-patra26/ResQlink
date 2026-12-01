# ResQLink Security Checklist (backend / database / MCP)

Status as of 2026-12-01 (backend branch). ✅ = implemented and tested · 🟡 = implemented, not yet tested end to end · ❌ = not done. The cybersecurity teammate owns the review; please challenge anything here.

## Authentication
- ✅ Supabase Auth. The API checks every bearer token with `auth.getUser` (never by decoding it alone).
- 🟡 Admin routes require MFA (`aal2`) when `REQUIRE_ADMIN_MFA=true` (the default). The frontend MFA enrolment UI is needed for this to work.
- ✅ The first admin is set up by email (`admin_bootstrap_emails`), and only after that email is **confirmed**.
- 🟡 Rescuer permissions need admin verification; an admin cannot verify themselves.
- ❌ MFA for rescuers is recommended, not enforced.

## Authorisation
- ✅ The role is read from the DB on each request. Role values from the client are ignored.
- ✅ REST and MCP share one service layer, so MCP cannot skip a check (tests: `test/mcp.test.js`).
- ✅ The AI agent has its own identity. It cannot verify, accept, change status or mark rescued (tested).
- 🟡 IDOR: reports, assignments, posts, rescuer profiles and notifications are all checked against the owner ID on the server.

## Database
- ✅ RLS is on for all 16 public tables. The Supabase security advisor reports no warnings (2 INFO notices about server-only tables with no policies, which is intended).
- ✅ **Fixed:** every table had `TRUNCATE` granted to `anon`/`authenticated` (TRUNCATE bypasses RLS). Revoked in migration 0007.
- ✅ Browser roles have no table privileges except own `notifications` (Realtime) and own `profiles`. Verified: anon gets *permission denied* on incidents, facilities and private_contacts, and cannot insert or call search functions.
- ✅ Security-definer helpers live in the `private` schema, which PostgREST doesn't expose (`/rpc` can't probe other users' roles).
- ✅ Only one accepted assignment per incident is possible (row lock plus a partial unique index; tested).
- ✅ `audit_logs` is append-only (trigger, plus UPDATE/DELETE revoked from service_role).
- ✅ The service-role key only ever appears in `backend/.env` (git-ignored).

## API
- ✅ zod validation on every input. Text is cleaned of control characters and `<>`. Lat/lng must come as a pair and within range.
- ✅ Queries are built with the Supabase client (parameterised, no SQL string building). `ilike` input is escaped.
- ✅ helmet security headers, CORS allowlist (`CORS_ORIGINS`), 200 kB JSON limit.
- ✅ Rate limits: global, report creation, notifications, uploads, writes, AI runs. MCP tools have their own limits.
- ✅ Errors never leak DB internals; unexpected errors are logged on the server and return a generic 500.
- 🟡 In-memory rate limits assume a single backend instance.

## Files
- ✅ Private bucket. The real type is detected from the file's magic bytes (JPEG/PNG/WebP only), max 5 MB, the server picks the filename, and media is only reachable through 1-hour signed URLs.
- ✅ The bucket policy that let any authenticated user read all media was removed.
- ❌ EXIF/GPS metadata is not stripped on the server (the frontend is asked to strip it).
- ❌ No malware scanning.

## Privacy
- ✅ Reporter identity and contact are never in API responses. Rescuer phone numbers go to operators only, and each view is audited.
- ✅ Sensitive incident locations and all public rescuer locations are rounded to about 1 km.
- ✅ Only the report fields go to the AI (no reporter identity or contacts; tested for OpenRouter). Model output is stored separately and labelled provisional.
- ✅ OpenRouter requests set `provider.data_collection: "deny"` (route only to providers that don't store or train on prompts) and `require_parameters: true`. Images are sent only when flagged `contains_pii = false`.
- ✅ No adoption application data is stored (Google Form only).

## MCP
- ✅ Hashed API keys (SHA-256), revocable. Each key acts as its owner's *current* role. Only verified rescuers and admins can create keys.
- ✅ Tool inputs are validated with zod. Errors come back in a structured form. Denials and tool calls are audited.
- 🟡 Keys owned by admins don't need MFA per call (MFA is enforced when the key is created through the API).

## AI assessment (see docs/AI_ASSESSMENT.md)
- ✅ Only OpenRouter `:free` vision models are used; paid IDs are refused at startup and never called. Coordination via an OpenRouter LLM is off unless `OPENROUTER_MODEL` is set explicitly.
- 🟡 Photos and report text go to OpenRouter free endpoints, which may log or train on them. The disclosure is in `GET /api/meta → ai_photo_disclosure`, **and the report form must show it** (frontend). Reporter identity, contacts, street address and coordinates are never sent.
- ✅ Photos are read from the private bucket on the server (base64). Nothing is made public. Photos flagged as containing personal data are excluded.
- ✅ Model output is validated before it's saved. Coordination runs only on a validated, saved assessment. The AI cannot verify, accept or change statuses.
- ✅ Opening an incident never calls the model. Re-runs are admin-only with MFA and cached by input hash. A DB unique index prevents duplicate concurrent runs.

## Secrets
- ✅ `.env` is git-ignored; `.env.example` holds placeholders only.
- ✅ AI keys (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`) are read only by the backend. They go out only in the Authorization header to the provider and are never logged or returned. There are none in `incident-map/` (any `VITE_` variable ends up in the browser).
- ❌ No separate production secrets yet (they get set when the backend is deployed).
