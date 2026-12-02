# ResQLink Backend (REST API + MCP server + AI coordination agent)

Node.js 20+ · Express 5 · Supabase (Postgres, Auth, Storage, Realtime) · MCP TypeScript SDK · GenAI via OpenRouter or Anthropic.

```
src/
  app.js, server.js        Express app (helmet, CORS allowlist, rate limits, error handler)
  middleware/auth.js       Verifies Supabase JWT → loads role from DB → req.actor
  services/*.js            ALL business rules + permission checks (shared by REST and MCP)
  routes/index.js          REST endpoints (docs/API_CONTRACT.md)
  mcp/server.js            MCP tools → services (same checks)
  mcp/http.js, stdio.js    MCP transports (Streamable HTTP at /mcp, stdio)
  agent/                   AI assessment (structured output) + Claude↔MCP tool loop
scripts/                   CSV importer, MCP key creation, end-to-end demo
supabase/migrations/       (repo root) schema, RLS, grants
```

## Setup
```powershell
cd backend
npm install
copy .env.example .env     # then fill in the secrets (see below)
npm test                   # unit + MCP permission tests (no DB needed)
npm run dev                # http://localhost:4000/api/health
```

### Secrets you must add to `backend/.env`
| Variable | Where to get it |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Dashboard → Project Settings → API Keys → **Secret keys** (`sb_secret_…`) or the legacy `service_role` key. Server only. |
| `OPENROUTER_API_KEY` | openrouter.ai/keys. Used when set (`AI_PROVIDER=auto`). Model: `OPENROUTER_MODEL` (default `anthropic/claude-opus-5.5`; it must support tools and structured outputs). |
| `ANTHROPIC_API_KEY` | console.anthropic.com → API keys. Used when OpenRouter isn't configured, or with `AI_PROVIDER=anthropic`. |

Both AI keys are optional. With neither, the labelled rule-based fallback runs and no AI urgency is produced. `AI_PROVIDER` = `auto` | `openrouter` | `anthropic` | `none`. The server logs the provider in use at startup. **Restart the server after editing `.env`** (`--watch` doesn't reload `.env`).

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `ADOPTION_FORM_URL` are already filled in.
For local testing of admin routes without MFA, set `REQUIRE_ADMIN_MFA=false` (don't do this in production).

## First admin
Add your first admin's address in Supabase (SQL editor: `insert into public.admin_bootstrap_emails(email) values ('<your admin email>');` — the migration only contains the placeholder **admin@example.org**; never commit a real address), then sign up in the app with that address and confirm the email. The database trigger makes that account `admin`. Other admins are promoted from `PATCH /api/admin/users/:id`.

## The rescue workflow
1. `POST /api/incidents` saves the report, then starts the agent in the background.
2. The agent (`src/agent/workflow.js`):
   - **Assessment:** the model (OpenRouter or Anthropic) returns validated structured output (urgency, reason, confidence, help types, missing info, follow-up question), stored in `ai_assessments`.
   - **Coordination:** the model is given the ResQLink **MCP tools** over an in-process MCP client. It calls `find_nearby_rescuers`, `find_nearby_vets` and so on against the real database, then `notify_eligible_rescuers`, which is capped and runs once per incident.
   - If the AI is down, a rule-based fallback runs the same MCP tools, and the result is labelled as such.
3. Notifications are rows in `notifications`, pushed to the rescuer's open app by Supabase Realtime.
4. The rescuer calls `POST /api/rescue-assignments/:id/accept`. This is atomic: exactly one rescuer can win.
5. The rescuer then moves the status through `PATCH /api/incidents/:id/status` (Attending → In progress → Rescued).

Demo with real accounts (the rescuers must be verified, available and have coordinates):
```powershell
npm run demo:workflow -- --reporter user@x.com --rescuer r1@x.com --rescuer2 r2@x.com --lat 12.9716 --lng 77.5946
```

## MCP
- **Remote (Streamable HTTP):** `POST http://localhost:4000/mcp` with `Authorization: Bearer rql_…`
- **Local (stdio)**, e.g. Claude Desktop / Claude Code / MCP Inspector:
  ```json
  { "mcpServers": { "resqlink": { "command": "node", "args": ["D:/rithackathon/backend/src/mcp/stdio.js"],
      "env": { "MCP_API_KEY": "rql_…" } } } }
  ```
  (It reads the rest from `backend/.env`.) Inspector: `npx @modelcontextprotocol/inspector node src/mcp/stdio.js`
- Create a key: `POST /api/me/mcp-keys` (verified rescuer or admin), or `npm run mcp:key -- you@x.com "Claude Desktop"`.

Tools: `create_incident, get_incident, find_nearby_rescuers, find_available_volunteers, find_nearby_vets, notify_eligible_rescuers, accept_rescue_assignment, update_incident_status, verify_incident, find_adoption_listings, find_community_support`.
Each tool runs as the key's owner, with that owner's current role.

## AI assessment
OpenRouter **free** vision models assess photo + report, produce a validated triage and a rescuer summary, then the existing MCP agent coordinates. See `../docs/AI_ASSESSMENT.md`. Real test: `npm run vision:smoke -- --incident inc_011 --each-model`.

## Incident locations (Layer 1)
- Categories: `medical_attention`, `suspected_cruelty`, `abandonment_lost_found` (+ optional `incident_subtype` abandonment/lost/found). Old labels are still accepted as input.
- The API returns `map_position` / `location_display` (exact / approximate / unlocated) for every incident. Nothing is ever written back to the incident.
- Localities without coordinates are placed only via **Verified** `locality_reference` entries:
  ```powershell
  npm run localities                     # dry run: OpenStreetMap proposals for localities used by incidents
  npm run localities -- --commit         # save them as Unverified
  npm run localities -- --list
  npm run localities -- --verify "Yelahanka" "KR Puram" --by admin@example.org   # after checking each on a map
  npm run localities -- --reject "Hosakote" --by admin@example.org
  ```
- `DEMO_DATA_ENABLED=true` serves 18 synthetic DEMO incidents at `GET /api/demo/incidents` (never stored, never dispatched).
- UI: `../incident-map` (React + Leaflet).

## Dataset import
See `docs/DATASET_IMPORT.md`. Run `npm run import:csv -- file.csv` for a dry run, then add `--commit` to write.

## Deployment
Use a long-running Node host such as Render or Railway (one instance; in-memory rate limits). Set the same environment variables there, set `CORS_ORIGINS` to the deployed frontend URL, and start with `npm start`. Vercel serverless isn't recommended for this service: the background agent runs and the MCP endpoint need a persistent process.
