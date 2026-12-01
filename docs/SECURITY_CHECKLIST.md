# ResQLink Security Checklist

Status legend:
- `[x]` Implemented and verified
- `[~]` Partially implemented
- `[ ]` Not implemented
- `[!]` Requires external configuration

## Authentication & Account Security
- [x] Supabase Auth JWT verification via `db().auth.getUser(token)` (`middleware/auth.js`)
- [x] Failed token & forbidden access attempts logged to `audit_logs` without logging tokens
- [~] Admin MFA (`aal2`) enforced on `/api/admin` and admin MCP key creation (`REQUIRE_ADMIN_MFA=true`) — requires frontend MFA enrollment UI
- [x] First admin bootstrapped via `admin_bootstrap_emails` only after email confirmation
- [ ] MFA enforcement for verified rescuers (recommended, not enforced)
- [!] Supabase Auth leaked-password protection & login rate limits (configure in Supabase Dashboard)

## Authorisation & RBAC
- [x] Three roles only (`user`, `rescuer`, `admin`) resolved from DB on every request (`lib/actor.js`)
- [x] REST and MCP share the same service layer (`services/*`)
- [x] AI agent identity (`AGENT_ACTOR`) blocked from verifying, accepting assignments, or changing rescue status
- [x] Admin without `aal2` MFA blocked from creating MCP API keys (`services/admin.js`)
- [x] Rescuer verification requires admin approval; self-verification blocked

## Database & RLS
- [x] RLS enabled on all `public` tables
- [x] `TRUNCATE` revoked from `anon` and `authenticated` (migration `0007`)
- [x] Security-definer role helpers isolated in `private` schema (migration `0006`)
- [x] `private_contacts` and `locality_reference` restricted to `service_role`
- [x] Atomic assignment acceptance (`accept_rescue_assignment` RPC + partial unique index)
- [x] `audit_logs` append-only (trigger + revoked `UPDATE`/`DELETE`)

## API, DDoS & Availability
- [x] `helmet()` security headers, `x-powered-by` disabled, restrictive `CORS_ORIGINS`
- [x] `zod` input validation, `cleanText()` XSS/control-char stripping, parameterised Supabase queries
- [x] Per-endpoint rate limiters + dedicated `mcpLimiter` (60/min) + bounded `toolLimiter` (`MAX_BUCKETS=10000`)
- [x] In-flight `concurrencyGuard` (`100` `/api`, `25` `/mcp`) returning `503 SERVICE_BUSY`
- [x] Request & HTTP server timeouts (30s `/api`, 45s `/mcp`, slowloris headers/keepAlive timeouts, 15s MCP tool timeout)
- [x] Graceful degradation when AI is unavailable (incident still saved)
- [~] Rate limiting uses in-memory store (single-instance safe; swap to Redis for multi-instance)
- [!] Edge L3/L4/L7 DDoS protection & WAF (Cloudflare / hosting proxy)

## File & Storage Security
- [x] Private `resqlink-media` bucket with 1-hour signed URLs
- [x] Magic-byte validation (`file-type`: JPEG/PNG/WebP), 5 MB limit, server UUID filenames, strict `purpose` allowlist
- [ ] Server-side EXIF/GPS metadata stripping
- [ ] Malware scanning on uploads

## Privacy
- [x] Reporter identity and contact are never in API responses. Rescuer phone numbers go to operators only, and each view is audited.
- [x] Sensitive incident locations and all public rescuer locations are rounded to about 1 km.
- [x] Only the report fields go to the AI (no reporter identity or contacts; tested for OpenRouter). Model output is stored separately and labelled provisional.
- [x] OpenRouter requests set `provider.data_collection: "deny"` and `require_parameters: true`. Images are sent only when flagged `contains_pii = false`.
- [x] No adoption application data is stored (Google Form only).

## Secrets & Deployment
- [x] `.env` and `seed_data.sql` in `.gitignore`; `.env.example` contains placeholders only
- [x] AI keys (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`) are read only by the backend and never exposed in `incident-map/`
- [!] Separate production secrets & CI dependency/secret scanning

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

## Suspicious Incident & Fraud Detection
- [x] Server-only `incident_fraud_assessments` table with HMAC-SHA256 hashed IPs (raw IPs never stored or exposed)
- [x] Configurable IP rolling-window frequency, short-interval, similarity, and coordinated-pattern detection (`services/fraud.js`)
- [x] AI suspicious content analysis with graceful fallback when AI is unavailable (`test/fraud.test.js`)
- [x] Admin-only `/api/admin/suspicious-activity*` review workflow (`requireAdminRoute` + `aal2` MFA) with audit logging
- [!] Apply migration `20261201000009_suspicious_activity_detection.sql` on Supabase project
