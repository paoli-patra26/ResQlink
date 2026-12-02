# ResQLink — Report. Rescue. Reunite. Rehome.

**Project Category:** Agentic Civic / Animal Welfare Coordination Platform (Web + MCP + AI)  
**Target Region:** Bengaluru, India

ResQLink connects people reporting animal-related incidents with verified rescuers, volunteers, veterinary clinics, shelters, and community support through an authenticated REST API, real-time MCP server, AI triage workflow, and interactive Leaflet map.

## Tech Stack
- Express 5 (Node.js)
- Supabase (PostgreSQL, Auth, Storage, Realtime, RLS)
- Model Context Protocol (MCP SDK)
- AI Coordination Agent (OpenRouter / Anthropic)
- React 19 + Vite + Leaflet (OpenStreetMap)

## Repository Structure
```text
resqlink/
├── backend/              # Express 5 API, MCP server (HTTP + stdio), AI workflow & tests
├── incident-map/         # React + Vite + Leaflet map & incident list UI
├── supabase/migrations/  # PostgreSQL schema, RBAC, RLS policies & atomic RPCs
├── docs/                 # API contract, DB schema, role matrix & security docs
├── scripts/              # wHACKiest commit classifier & personalized README generator
└── .githooks/            # Git hooks enforcing wHACKiest commit conventions
```

## MCP Server Capabilities (`backend/src/mcp/server.js`)
Exposes **11 real MCP tools** backed by the same RBAC & service layer as the REST API:
- `create_incident`
- `get_incident`
- `find_nearby_rescuers`
- `find_available_volunteers`
- `find_nearby_vets`
- `notify_eligible_rescuers`
- `accept_rescue_assignment`
- `update_incident_status`
- `verify_incident`
- `find_adoption_listings`
- `find_community_support`

## Quick Start

### 1. Backend API & MCP Server
```zsh
cd backend
cp .env.example .env   # Configure SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
npm install
npm test               # Run unit, MCP, security, and wHACKiest tests
npm start              # REST API on :4000/api | MCP HTTP on :4000/mcp
```

### 2. Frontend (`incident-map`)
```zsh
cd incident-map
cp .env.example .env   # Set VITE_API_BASE_URL=http://localhost:4000/api
npm install
npm run dev
```

### 3. wHACKiest Git Commit Hooks
```zsh
sh scripts/install-hooks.sh
```
Automatically classifies staged changes into `whack`, `unbreak`, `polish`, `brainwave`, `experiment`, `blueprint`, `scribble`, `tune`, or `checkpoint`.

## Database & Security
- **Migrations (11):** `20261201000001_core_roles_and_extensions.sql`, `20261201000002_extend_modules.sql`, `20261201000003_rescue_workflow.sql`, `20261201000004_rls_policies.sql`, `20261201000005_mcp_keys_column_privileges.sql`, `20261201000006_private_role_helpers.sql`, `20261201000007_explicit_grants.sql`, `20261201000008_incident_categories_and_locations.sql`, `20261201000009_multimodal_ai_assessment.sql`, `20261201000009_suspicious_activity_detection.sql`, `20261201000010_broadcast_alerts_and_rescuer_reviews.sql`
- **Roles:** `user`, `rescuer` (admin-verified), `admin` (`aal2` MFA enforced for admin routes & MCP keys).
- **Storage:** Private `resqlink-media` bucket with magic-byte validation and 1-hour signed URLs.

## Documentation
- [docs/AI_ASSESSMENT.md](docs/AI_ASSESSMENT.md)
- [docs/API_CONTRACT.md](docs/API_CONTRACT.md)
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md)
- [docs/DATASET_IMPORT.md](docs/DATASET_IMPORT.md)
- [docs/FRONTEND_NOTES.md](docs/FRONTEND_NOTES.md)
- [docs/LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md)
- [docs/REMAINING_SECURITY_RISKS.md](docs/REMAINING_SECURITY_RISKS.md)
- [docs/REPORTED_TEXT_EVIDENCE_PROPOSAL.md](docs/REPORTED_TEXT_EVIDENCE_PROPOSAL.md)
- [docs/ROLE_PERMISSION_MATRIX.md](docs/ROLE_PERMISSION_MATRIX.md)
- [docs/SECURITY_ARCHITECTURE.md](docs/SECURITY_ARCHITECTURE.md)
- [docs/SECURITY_CHECKLIST.md](docs/SECURITY_CHECKLIST.md)
- [docs/SECURITY_TEST_RESULTS.md](docs/SECURITY_TEST_RESULTS.md)
- [docs/SUPABASE_INTEGRATION.md](docs/SUPABASE_INTEGRATION.md)
