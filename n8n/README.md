# ResQLink n8n Prototype Workflow

This folder contains an import-ready n8n prototype workflow aligned with the **live** `resqlink-db` Supabase schema (`incidents`, `ai_assessments`, `rescue_assignments`, `notifications`, `audit_logs`).

- **Workflow file:** `resqlink_agent_workflow.json`

## What It Implements

### Flow 1 — Incident Intake & Provisional AI Triage (`POST /webhook/resqlink-incident-intake`)
1. **Webhook: Incident Saved** — receives the saved incident payload from your backend.
2. **AI Agent: Rescue Triage** — uses **Google Gemini Chat Model** + **MCP Client: ResQLink Tools** (`@n8n/n8n-nodes-langchain.toolMcp`) to:
   - Extract structured medical/urgency details and missing information.
   - Generate a short targeted `follow_up_question`.
   - Call real MCP read/search tools to find nearby verified, available rescuers and facilities.
   - Return strictly provisional JSON (`requires_human_review: true`).
3. **Code: Validate & Normalize Assessment** — enforces `urgency_level` (`critical | high | medium | low | uncertain`), clamps `confidence` (`0..1`), and falls back gracefully (`status: 'failed'`) if the LLM errors so the saved incident is never lost.
4. **Supabase: Save `ai_assessments`** & **Log Audit Event (`audit_logs`)** — persists the assessment and audit trail using server-side `SUPABASE_SERVICE_ROLE_KEY`.
5. **Respond to Backend** — returns `pending_human_review` + `assessment_id` + `follow_up_question`.

### Flow 2 — Human-Approved Dispatch (`POST /webhook/resqlink-admin-approve`)
1. **IF: Valid Admin Approval** — rejects requests missing `approved_by_admin_id` or `approved_rescuer_ids` with HTTP `403`.
2. **Supabase: Create Assignment Offer (`rescue_assignments`)** — inserts `status: 'Offered'`, `offered_via: 'agent'`.
3. **Supabase: Notify Verified Rescuer (`notifications`)** — sends an in-app `rescue_request` notification to each approved rescuer's `user_id`.

## Setup in n8n

1. Open n8n -> **Workflows** -> **Import from File** -> select `resqlink_agent_workflow.json`.
2. Configure n8n environment variables:
   - `SUPABASE_URL=https://mfevwxeccikotpvitdpd.supabase.co`
   - `SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>`
   - `RESQLINK_MCP_URL=<your-mcp-sse-endpoint-url>`
3. Add credentials in n8n for:
   - **Google Gemini (PaLM) API** on `Google Gemini Chat Model`.
   - **Bearer Auth** (your MCP API key) on `MCP Client: ResQLink Tools`.
4. Activate the workflow and point your backend's post-incident hook to `/webhook/resqlink-incident-intake`.
