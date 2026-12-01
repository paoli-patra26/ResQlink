# ResQLink Security Architecture

## 1. Authentication Flow
- **Browser / API:** Clients authenticate with Supabase Auth and send `Authorization: Bearer <jwt>`.
- **Server-side verification:** `backend/src/middleware/auth.js` (`authenticate`) calls `db().auth.getUser(token)` on Supabase Auth — JWTs are never trusted from client-side decoding alone. Invalid/expired tokens return `401` and log `auth.invalid_token` to `audit_logs` (never logging the token).
- **Admin MFA:** `requireAdminRoute` and `createMcpKey` (for admins) enforce `aal === 'aal2'` when `REQUIRE_ADMIN_MFA=true` (default).
- **MCP HTTP (`/mcp`):** Server-to-server callers authenticate with `Authorization: Bearer rql_<token>`. Keys are SHA-256 hashed in `public.mcp_api_keys`, revocable, and resolve to the owner's **live** database role via `loadActor()` on every request.

## 2. Authorisation & RBAC
- Exactly three application roles exist in `public.profiles`: `user`, `rescuer`, `admin`.
- `loadActor()` resolves `role` and `isVerifiedRescuer` (`role === 'rescuer' && verification_status === 'Verified' && is_active`) from the database on every request — never from request bodies or editable user metadata.
- REST routes and MCP tools (`backend/src/mcp/server.js`) delegate to the exact same service layer (`backend/src/services/*`).
- The internal AI agent runs as `AGENT_ACTOR` (`role: 'system'`, `channel: 'agent'`) and is restricted to `AGENT_TOOLS` (`get_incident`, `find_nearby_rescuers`, `find_available_volunteers`, `find_nearby_vets`, `find_community_support`, `notify_eligible_rescuers`). It cannot verify incidents, accept assignments, change rescue status, or approve rescuers.

## 3. Database Security & RLS
- Row Level Security (RLS) is enabled on all 16+ `public` tables.
- `TRUNCATE` was revoked from `anon` and `authenticated` across all tables (migration `0007`).
- Role-helper functions are isolated in the `private` schema (migration `0006`) so PostgREST `/rpc` cannot probe user roles.
- `public.private_contacts` and `public.locality_reference` have no browser-role privileges; only `service_role` accesses them.
- `public.audit_logs` is append-only (trigger + `UPDATE`/`DELETE` revoked from `service_role`).
- Atomic assignment acceptance uses `accept_rescue_assignment` RPC (row lock + partial unique index preventing multiple `Accepted` assignments per incident).

## 4. API & DDoS / Availability Controls
- **Headers & Parsing:** `helmet()`, `app.disable('x-powered-by')`, restrictive `cors()` allowlist (`CORS_ORIGINS`), `200kb` JSON body limit, structured error handler (no stack traces or DB internals leaked).
- **Rate Limiting & Concurrency:**
  - `concurrencyGuard(100)` on `/api` and `concurrencyGuard(25)` on `/mcp` (returns `503 SERVICE_BUSY` when saturated).
  - `globalLimiter` (300/min), `mcpLimiter` (60/min), `reportLimiter` (10/hr), `notifyLimiter` (10/10min), `uploadLimiter` (30/hr), `writeLimiter` (30/min), `agentLimiter` (20/hr).
  - Bounded `toolLimiter.js` (`MAX_BUCKETS = 10,000`) for MCP tool quotas.
- **Timeouts:** HTTP response timeouts (`30s` `/api`, `45s` `/mcp`), Node HTTP server `requestTimeout`/`headersTimeout`/`keepAliveTimeout` (slowloris defense), and `15s` per-tool timeout in `agent/workflow.js`.
- **Graceful Degradation:** Incident creation (`POST /api/incidents`) saves the incident first and runs AI assessment asynchronously; if AI fails or is unconfigured, the incident remains saved and accessible.

## 5. File & Storage Security
- Private bucket `resqlink-media` with signed URLs (`SIGNED_URL_SECONDS=3600`).
- `uploadImage()` validates `purpose` allowlist (`incident`, `community`, `listing`), enforces `MAX_UPLOAD_BYTES` (5 MB), ignores client-supplied filenames and MIME types, verifies magic bytes via `file-type` (`image/jpeg`, `image/png`, `image/webp` only), and stores under server-generated UUID paths.

## 6. Suspicious Incident & Fraud Detection
- **Migration:** `supabase/migrations/20261201000009_suspicious_activity_detection.sql` adds server-only `public.incident_fraud_assessments` (no `anon`/`authenticated` privileges).
- **IP-Based Detection (`backend/src/services/fraud.js`):** Hashes `req.ip` with HMAC-SHA256 (`FRAUD_IP_HASH_SECRET`) so raw IPs are never stored or exposed. Tracks rolling window frequency (`FRAUD_WINDOW_MINUTES`, `FRAUD_MAX_REPORTS_PER_WINDOW`), short-interval bursts (`FRAUD_SHORT_INTERVAL_SECONDS`), text similarity (`FRAUD_SIMILARITY_THRESHOLD`), and coordinated category/locality patterns.
- **AI Content Detection:** Reuses `resolveAiProvider(config)` to score repetitive, contradictory, or potentially fabricated text (`0–100`), degrading gracefully to `skipped`/`failed` if the AI provider is unavailable.
- **Combined Risk & Human Review:** Combines IP + AI signals without double-counting similarity, routes flagged reports (`>= FRAUD_MEDIUM_RISK_THRESHOLD`) to `Pending Review` without deleting or blocking genuine rescues, and exposes `/api/admin/suspicious-activity*` (protected by `requireAdminRoute` + `aal2` MFA) with full `audit_logs` & `incident_status_history` tracking.

## 7. External Infrastructure Dependencies
- **Edge DDoS / WAF:** Backend rate limits and concurrency guards do **not** replace edge L3/L4/L7 DDoS mitigation. Production requires Cloudflare (or equivalent WAF/CDN) in front of both the frontend and backend API, while Supabase API and Storage endpoints remain protected by Supabase's edge + RLS + signed URLs.
- **Distributed Rate Limiting:** Current `express-rate-limit` and `toolLimiter` use in-memory stores (suitable for single-instance deployment; swap to Redis `rate-limit-redis` if horizontally scaled).
