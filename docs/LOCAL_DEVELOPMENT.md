# Running ResQLink locally (frontend + backend + Supabase)

| Part | Where | Runs on |
|---|---|---|
| Frontend (React + Vite) | `frontend/` on `feature/frontend-map` | http://localhost:5173 |
| Backend API (Node ≥ 20, Express 5, MCP, AI agent) | `backend/` on `feature/backend-mcp` (no branch named `backend` exists on GitHub) | http://localhost:4000/api (`PORT`, default 4000) |
| Database, Auth, Storage, Realtime | Supabase project `resqlink-db` (`mfevwxeccikotpvitdpd`) | hosted |

Until the two branches are merged, keep the backend in a **separate git worktree** next to this folder (no branch switching, no risk to uncommitted frontend work):

```powershell
git -C C:\Projects\ResQLink fetch origin
git -C C:\Projects\ResQLink worktree add --detach ..\ResQLink-backend origin/feature/backend-mcp
```

## 1. Backend

```powershell
cd C:\Projects\ResQLink-backend\backend
npm ci
```

`backend/.env` (git-ignored) is created from `.env.example`. Required:

| Variable | Value | Secret? |
|---|---|---|
| `SUPABASE_URL` | `https://mfevwxeccikotpvitdpd.supabase.co` | no |
| `SUPABASE_ANON_KEY` | the publishable key (`sb_publishable_…`) | no |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Dashboard → Project Settings → API keys → **secret** key | **YES — paste it into the file yourself; never commit or share it** |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:4173` | no |
| `REQUIRE_ADMIN_MFA` | `true` (admin routes need an authenticator-app session) | no |
| `AI_PROVIDER` / `OPENROUTER_API_KEY` / `ANTHROPIC_API_KEY` | optional; without a key AI assessments are recorded as "skipped" and the rule-based fallback runs | keys are secret |

The server refuses to start without the three Supabase values.

```powershell
npm start            # or: npm run dev (auto-restart)
```

Health check:

```powershell
curl http://localhost:4000/api/health
```

Expected: `{"status":"ok","time":"…"}`. Also useful: `GET /api/meta` (enumerations), `GET /api/incidents`, `GET /api/facilities`.

Backend tests: `npm test` (147 tests; 146 passed on 2026-12-01 — the one failure is the AI-workflow hook test, which expects an AI provider key in the environment).

## 2. Frontend

```powershell
cd C:\Projects\ResQLink\frontend
npm install
npm run dev
```

`frontend/.env.local` (git-ignored):

```
VITE_API_BASE_URL=/api                # proxied by Vite to http://localhost:4000 (override with BACKEND_URL)
VITE_SUPABASE_URL=https://mfevwxeccikotpvitdpd.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_…   # publishable key only
VITE_DATA_MODE=hybrid                  # real records + retained demo records
VITE_USE_MOCKS=donations               # payments are not built
```

With the backend down the site still works on demo records (marked "Demo example").

### Other laptops and phones on the same Wi-Fi

The backend listens on `127.0.0.1` only (`HOST`, default `127.0.0.1`); other devices reach it through the frontend's `/api` proxy, so port 4000 is never exposed.

```powershell
npm run preview:lan    # production build over https on https://<host-LAN-IP>:4173 (recommended for phones and slower laptops)
npm run dev:lan        # dev server over https on https://<host-LAN-IP>:5173
```

Phones only share GPS with secure (https) pages, so use one of the `:lan` scripts. The certificate is self-signed: accept the browser warning once on each device. Allow ports 4173/5173 for private networks in Windows Firewall if devices cannot connect. Run the backend with `npm run dev` (auto-restarts on code changes) so new routes are never missing.

## 3. Accounts and roles

- Sign up in the app (`/signin` → create account). Role `user` (reporter) is automatic.
- Rescuer: apply at `/rescuers/apply` → status Pending → an admin approves → role `rescuer` + verified.
- Admin: the backend promotes the first admin from `admin_bootstrap_emails` (1 entry configured). Admin routes need two-factor: set up an authenticator app from the Admin page.
- Roles are always decided by the server (`GET /api/me`); the frontend only hides controls.

## 4. Production build

```powershell
cd C:\Projects\ResQLink\frontend
npm run build
npm run preview
```

For a deployed frontend, set `VITE_API_BASE_URL` to the API's full URL and add the site origin to the backend's `CORS_ORIGINS`.
