# ResQLink — Report. Rescue. Reunite. Rehome.

ResQLink is an animal rescue and welfare coordination platform for Bengaluru, India, built with Supabase (PostgreSQL + Auth + Storage + Realtime), an Express REST API, a Model Context Protocol (MCP) server, an incident coordination workflow, and a React + Leaflet map frontend.

---

## Repository Structure

```text
resqlink/
├── backend/              # Express 5 API, MCP server (HTTP + stdio), coordination agent, tests
├── incident-map/         # React + Vite + Leaflet Layer 1 (Animal Incidents map & list)
├── supabase/migrations/  # PostgreSQL schema, RBAC, RLS policies, atomic assignment RPCs
├── docs/                 # API contract, DB schema, role matrix, security architecture & tests
└── n8n/                  # Optional n8n prototype workflow & setup guide
```

---

## Quick Start

### 1. Backend API & MCP Server

```zsh
cd backend
cp .env.example .env   # Fill in SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
npm install
npm test               # Runs unit, MCP, and security tests (29/29 passing)
npm start              # Starts REST API on :4000/api and MCP HTTP on :4000/mcp
```

### 2. Frontend (`incident-map`)

```zsh
cd incident-map
cp .env.example .env   # Point VITE_API_BASE_URL to your backend (e.g. http://localhost:4000/api)
npm install
npm run dev
```

---

## Security & Architecture Highlights

- **Three Roles Only:** `user`, `rescuer` (admin-verified), and `admin` — resolved from `public.profiles` and `public.rescuers` on every request, never from client input.
- **MFA for Admins:** Admin routes (`/api/admin/*`) and admin MCP API key creation (`POST /api/me/mcp-keys`) enforce `aal2` MFA when `REQUIRE_ADMIN_MFA=true`.
- **Database & RLS:** Row Level Security enabled on all `public` tables; `private_contacts` and `locality_reference` restricted to `service_role`; `audit_logs` is append-only; assignment acceptance is atomic via `accept_rescue_assignment`.
- **API, MCP & DDoS Hardening:** `helmet`, restrictive `CORS_ORIGINS`, `zod` validation, magic-byte upload checks (`resqlink-media` private bucket + 1-hr signed URLs), per-route rate limits, dedicated `/mcp` limiter, bounded tool limiter, in-flight concurrency guards (`503 SERVICE_BUSY`), and HTTP/tool timeouts.

See [docs/SECURITY_ARCHITECTURE.md](docs/SECURITY_ARCHITECTURE.md), [docs/SECURITY_CHECKLIST.md](docs/SECURITY_CHECKLIST.md), [docs/SECURITY_TEST_RESULTS.md](docs/SECURITY_TEST_RESULTS.md), and [docs/REMAINING_SECURITY_RISKS.md](docs/REMAINING_SECURITY_RISKS.md) for full details.
