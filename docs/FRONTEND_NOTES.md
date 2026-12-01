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
| Donations | `GET /campaigns`, `GET /campaigns/:id`, `POST /campaigns/:id/checkout {amount}` → `{ checkoutUrl }` (provider-hosted) |
| Platform | `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET /stats/summary`, `GET /activity` |
| Admin (not built: UI shows disabled actions) | `PATCH /admin/rescuers/:id/verify`, `/reject`, `PATCH /admin/facilities/:id/verify`, `GET /admin/users`, `PATCH /admin/users/:id/role` |

## Enum values assumed (`frontend/src/config/status.ts`)
- Incident status: `received, assessment_pending, reviewed, volunteer_requested, volunteer_assigned, in_progress, at_vet, resolved, closed`
- Severity: `critical, high, moderate, low`
- Category: `injured, danger, abandoned, trapped, other`; animal: `dog, cat, cow, bird, monkey, other`

## Privacy expectations
- Rescuer locations: an approximate `area` only, never a home location.
- Incident `landmark` and reporter contact: only returned to the reporter and verified rescuers. (The UI also blurs public incident pins to ~100 m.)
