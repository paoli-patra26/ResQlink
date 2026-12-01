# Frontend ↔ Supabase integration

Project: `resqlink-db` (`mfevwxeccikotpvitdpd`, ap-northeast-1). Inspected through the Supabase connector on 2026-12-01.

## How the frontend gets data

```
Browser ──(Supabase Auth: sign-in, session, MFA, Realtime notifications)──▶ Supabase
Browser ──(Bearer <access_token>, via Vite proxy /api in dev)──▶ backend API (feature/backend-mcp, :4000/api) ──(server key)──▶ Supabase
```

- ResQLink tables are **not readable from the browser by design** (RLS + no table grants for `anon`/`authenticated`, except `notifications`/`profiles`). The frontend therefore never queries tables directly; it uses the backend API in `docs/API_CONTRACT.md` (backend branch). Verified in SQL: anon and ordinary users are denied direct reads/writes on `incidents`, `facilities`, `private_contacts`, `rescuers`, `profiles`, `rescue_assignments` and the `accept_rescue_assignment` RPC.
- Frontend code: `frontend/src/services/api/` — `supabase.ts` (one client), `types.ts` (contract shapes), `adapters.ts` (API → frontend models, used by every page), `live.ts` (every API call), `locate.ts` (approximate positions), `session.ts`. Pages only use React Query hooks in `services/queries.ts`.
- Env (browser-safe only): `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (publishable key), `VITE_DATA_MODE=hybrid|live|demo`. The service-role key is never used by the frontend.

## Real + retained demo records ("hybrid")

Lists = real records first, then demo records that have **no** real equivalent (`services/source.ts → hybrid()`):
- Duplicate keys: incidents by id; facilities by normalised name; rescuers by name; community posts by title; adoption listings by name + species + area; lost/abandoned by kind + description.
- Every record carries `origin: 'supabase' | 'demo'`; demo records show a "Demo example" tag, list headers show "Real + demo".
- Real records always win; demo values never overwrite them; nothing is uploaded to Supabase.
- If the API is down, demo records still show (and the error is kept), so the site never goes blank.
- Single records route by id: UUID → API, demo ids (`fac-1`, `DEMO-RQ-0101`) → demo store.
- Homepage numbers and the activity feed are computed from the same merged lists, so they always agree with the map and lists.

## Data inventory (at inspection time)

| Table | Rows | Used by |
|---|---|---|
| incidents | 13 (all dogs, none with coordinates) | map, Reports, tracking, stats, Lost / Abandoned (category `abandonment_lost_found`) |
| facilities | 3 (no coordinates) | Facilities, map, vet lookup |
| rescuers | 2 (both `Unverified` → hidden from the public by RLS) | directory, admin applications |
| community_posts | 2 | Community help board |
| adoption_listings | 8 | Adopt & foster |
| incident_media | 23 | photos (signed URLs, reporter/operators only) |
| ai_assessments | 1 | AI assessment tab |
| locality_reference | 9 (all `Unverified`) | backend approximate placement (verified entries only) |
| notifications, rescue_assignments, incident_status_history, help_replies, profiles | 0 | notifications, assignments, timeline, replies, roles |
| auth.users | 0 | — |
| storage bucket `resqlink-media` | private, 10 MB, images/video/audio/pdf | uploads via `POST /api/uploads` (signed URLs only) |
| Realtime | `notifications` published | live bell + case refresh |

## Approximate report locations

1. Own coordinates (API `map_position.kind = exact`) → pin.
2. API approximate position (rounded/uncertain coords, or a **Verified** locality centre) → dashed area with `radius_m`.
3. Otherwise the frontend **estimates an area from the locality named in the report** (built-in Bangalore list, else Photon/OpenStreetMap or Google), drawn as a 2 km dashed area labelled "estimated from the locality named in the report". Cached in the browser only; never written back; the original wording is kept.
4. Nothing resolvable (e.g. the "Forceful removal…" report with no locality) → not drawn; listed, and the map shows "N records have no map location · see list".

Note: the 9 `locality_reference` rows are Unverified, so the backend does not use them yet; one looks wrong (Hosakote at 12.70, 77.48 — Hosakote is around 13.07, 77.80). Verify them in Admin → localities before relying on them.

## Mutations

| Action | Status |
|---|---|
| Report an animal (with photo upload) | **Live** (`POST /uploads` → `POST /incidents`). Needs sign-in: the API has no guest reports. |
| Lost / found / abandoned report | **Live** as an incident (`category=abandonment_lost_found` + `incident_subtype` lost/found/abandonment — accepted by the backend schema). |
| Update case status | **Live** (`PATCH /incidents/:id/status`, server enforces who may set what). |
| Review of the AI priority | **Live**: admin → `POST /admin/incidents/:id/priority` (MFA); verified rescuer → `POST /incidents/:id/reviews` (second opinion). Report verification: `PATCH /incidents/:id/verification`. |
| Release a case to rescuers | **Live** = `POST /incidents/:id/notify-rescuers` (server matching; the real notified count is shown, 0 is reported as such). |
| Offer to a specific rescuer | **Live** (`POST /rescue-assignments`, admin). Direct assignment without the rescuer accepting does not exist in the API. |
| Rescuer accepts a case | **Live** (finds the rescuer's open offer, `POST /rescue-assignments/:id/accept`, atomic first-accept-wins). |
| Rescuer application | **Live** (`POST /rescuers/apply`; status Pending until an admin verifies; own status from `GET /rescuers/me` → `{ rescuer }`). Experience, previous cases, training and documents are collected but **not stored** (no fields — see gap 1/2). |
| Admin approve / reject rescuer | **Live** (`PATCH /admin/rescuers/:id/verification`, admin + MFA). |
| Community post / reply / status | **Live**. |
| Notifications read / all read | **Live** + Realtime. |
| Rescuer availability | **Live** (`PATCH /rescuers/me`). |
| Duplicate link/separate decisions, vet requests, adoption/listing admin edits, profile name edit, "mark reunited" by the poster, guest tracking codes, payments | **Demo only** — no API yet (see gaps). |

## Gaps that need backend / database work (proposed, NOT applied)

These are additive; nothing drops or rewrites existing data. They need the backend owner's agreement because the backend validates inputs and owns RLS.

```sql
-- 1. Rescuer application details the frontend collects but the schema cannot store
alter table public.rescuers
  add column if not exists years_experience int check (years_experience >= 0),
  add column if not exists experience_summary text,
  add column if not exists previous_cases text,
  add column if not exists training text;

-- 2. Supporting documents for applications (private; admin + owner read)
alter table public.incident_media add column if not exists rescuer_id uuid references public.rescuers(id) on delete cascade;
create index if not exists incident_media_rescuer_id_idx on public.incident_media(rescuer_id);
-- RLS: extend "media scoped read" so the owner (rescuers.user_id = auth.uid()) and admins can read rows with rescuer_id.

-- 3. Guest reporting + tracking codes (store only a hash)
alter table public.incidents add column if not exists tracking_code_hash text;
-- API: POST /api/incidents/guest (rate-limited, captcha) returning the code once; POST /api/incidents/:id/track {code}.

-- 4. Duplicate decisions by reviewers
create table if not exists public.incident_duplicate_decisions (
  incident_id uuid not null references public.incidents(id) on delete cascade,
  other_incident_id uuid not null references public.incidents(id) on delete cascade,
  decision text not null check (decision in ('linked','separate')),
  decided_by uuid references auth.users(id),
  decided_at timestamptz not null default now(),
  primary key (incident_id, other_incident_id)
);
alter table public.incident_duplicate_decisions enable row level security;

-- 5. Vet coordination requests
create table if not exists public.vet_requests (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents(id) on delete cascade,
  facility_id uuid not null references public.facilities(id),
  state text not null default 'sent' check (state in ('sent','accepted','declined','no_response')),
  note text,
  requested_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.vet_requests enable row level security;
create index if not exists vet_requests_incident_idx on public.vet_requests(incident_id);
```

Also useful: `GET /api/stats/summary` (server-side counts, so totals are not limited to the first 100 records), accepting `incident_subtype` on `POST /api/incidents`, `PATCH /api/me` (display name), and a public "mark reunited" for the original poster.

## Security notes
- Frontend role checks only shape the UI; the server re-checks every action (verified in the database above).
- Admin routes need a two-factor session: the Admin page now shows an authenticator-app setup / 6-digit verification panel when the session is not `aal2`.
- Supabase security advisor: only INFO notices (3 tables with RLS and no policies: intentionally locked).
