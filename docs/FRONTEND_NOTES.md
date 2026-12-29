# Frontend ↔ backend notes

**No `docs/API_CONTRACT.md` existed when the frontend was built.** Every endpoint and field below is the frontend's *assumption*, used only when a domain is switched to live (`VITE_USE_MOCKS`). Please confirm or correct; the frontend changes are confined to `frontend/src/services/*`, `frontend/src/types/domain.ts` and `frontend/src/config/status.ts`.

## Conventions assumed
- JSON; errors as `{ message, code?, fieldErrors? }`.
- Auth: Supabase JWT sent as `Authorization: Bearer <token>`. Role read from `app_metadata.role` (`user` | `rescuer` | `admin`).
- Multipart uploads: field `payload` (JSON string) + repeated `photos` files.

## Endpoints the UI calls (assumed)
| Feature | Method + path |
|---|---|
| Incidents | `GET /incidents?status=active\|history\|all&category&animalType&severity&q`, `GET /incidents/:caseId`, `GET /incidents/mine`, `POST /incidents` (multipart), `PATCH /incidents/:caseId/status {status, note}`, `GET /incidents/:caseId/timeline` |
| AI severity | `GET /incidents/:caseId/assessment`, `POST /incidents/:caseId/assessment/review {action: confirm\|adjust, severity?, note?}` |
| Duplicates | `GET /incidents/:caseId/duplicates`, `POST /incidents/:caseId/duplicates/:otherCaseId {decision: linked\|separate}` |
| Volunteers | `GET /incidents/:caseId/volunteer-matches`, `POST /incidents/:caseId/volunteer-requests {rescuerId}` (acceptance comes from the volunteer side) |
| Vet | `GET /incidents/:caseId/nearby-vets`, `GET/POST /incidents/:caseId/vet-requests {facilityId, note?}` |
| Directory | `GET /facilities`, `GET /facilities/:id`, `GET /rescuers`, `GET /rescuers/:id`, `PATCH /rescuers/me/availability` |
| Community | `GET/POST /community/posts`, `GET/PATCH /community/posts/:id`, `POST /community/posts/:id/replies` |
| Lost & found | `GET/POST /lost-found`, `GET/PATCH /lost-found/:id`, `GET /lost-found/:id/matches` |
| Adoption | `GET /adoptions`, `GET /adoptions/:id` (applications go to the Google Form) |
| Donations | `GET /campaigns`, `GET /campaigns/:id`, `POST /campaigns/:id/checkout {amount}` → `{ checkoutUrl }` (provider-hosted). Not built: outside demo mode `/support` links to real charities instead |
| Platform | `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET /stats/summary`, `GET /activity` |
| Guest tracking | `POST /incidents` returns `trackingCode` ONCE (only to the reporter); `POST /incidents/:caseId/track {code}` → `{ ok }`, then the reporter's private view |
| Case assignment | `POST /incidents/:caseId/release` (admin), `POST /incidents/:caseId/assign {rescuerId}` (admin), `POST /incidents/:caseId/accept` (verified rescuer; first accept wins, atomically), `POST /incidents/:caseId/volunteer-requests {rescuerId}` = admin "offer" |
| Rescuer applications | `POST /rescuer-applications` (multipart: `payload` + `evidence` files), `GET /rescuer-applications/me`, `GET /admin/rescuer-applications`, `PATCH /admin/rescuer-applications/:id {decision: approve\|reject, reason?}` |
| Admin (not built yet) | `PATCH /admin/facilities/:id/verify`, `GET /admin/users`, `PATCH /admin/users/:id/role` |

## Enum values assumed (`frontend/src/config/status.ts`)
- Incident status: `received, assessment_pending, reviewed, volunteer_requested, volunteer_assigned, in_progress, at_vet, resolved, closed`
- Severity: `critical, high, moderate, low`
- Category: `injured, danger, abandoned, trapped, other`
- Animal: the UI now only OFFERS `dog` and `cat` (`ACTIVE_ANIMALS`). Older records with `cow, bird, monkey, other` still render (as their label or "Other animal"); please do not delete them. The API should reject new reports with other animals.
- Incident `assignment`: `{ state: held | open | assigned, releasedAt, releasedBy, assignedAt, assignedVia: admin | self | offer, offeredTo: rescuerId[] }`
- Rescuer `verification`: `pending | verified | rejected`. CurrentUser needs `verification` + `rescuer_id` (assumed in Supabase `app_metadata`).

## Permissions the API MUST enforce (the UI only hides controls)
| Action | Who |
|---|---|
| Submit a report | anyone (guest included) |
| See landmark, notes, rescuer names, photos of a case | the reporter (account or valid tracking code), verified rescuers, admins |
| Review AI priority, decide duplicates, release, assign, offer | admins |
| Accept a case | verified rescuers only, only if released or offered to them, only while unassigned (use a conditional update / row lock so two rescuers cannot both win) |
| Update status, request a vet | the assigned rescuer or an admin |
| Appear in `/rescuers`, be matched or assigned | `verification = verified` only |
| Review rescuer applications | admins |
Pending or rejected rescuers must get 403 on every case action even if they call the API directly.

## Privacy expectations
- Rescuer locations: an approximate `area` only, never a home location.
- Incident `landmark` and reporter contact (now REQUIRED: `contactName`, `contactPhone`, `occurredAt`): only returned to the reporter, the assigned rescuer and admins. (The UI also blurs public incident pins to ~100 m.)
- Rescuer application phone/email/evidence: admins only.
