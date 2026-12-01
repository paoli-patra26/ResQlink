# ResQLink Role & Permission Matrix

Roles are read from `profiles.role` on **every** request (REST and MCP). The role sent by the frontend is ignored.
A **verified rescuer** has role `rescuer` **and** a linked `rescuers` row that is `Verified` and active.
The **Agent** is the AI coordination agent's own identity. It has no user account and no human privileges.

| Action | Anonymous | User | Verified rescuer | Admin | Agent (AI) |
|---|:-:|:-:|:-:|:-:|:-:|
| Browse map, incident list/detail (public view) | ✅ | ✅ | ✅ (+ operational fields) | ✅ (+ operational fields) | ✅ public view |
| Report an incident / upload photos | ❌ | ✅ | ✅ | ✅ | ❌ |
| Track own reports, see their status history and AI assessment | – | ✅ own | ✅ | ✅ | – |
| Add follow-up info to a report | – | own | ✅ | ✅ | ❌ |
| Proximity search for rescuers | ❌ | ❌ | ✅ | ✅ | ✅ |
| Facility search / directory | ✅ | ✅ | ✅ | ✅ | ✅ |
| Rescuer directory (verified only, location rounded ~1 km) | ✅ | ✅ | ✅ exact location | ✅ all statuses | – |
| Rescuer private contact details | ❌ | ❌ | ✅ (audited) | ✅ (audited) | ❌ |
| Notify eligible rescuers (create offers) | ❌ | ❌ | ✅ | ✅ | ✅ capped: once per incident, max N |
| Accept / decline an assignment | ❌ | ❌ | own offers only | ❌ (offers manually instead) | ❌ |
| Mark incident Under review | ❌ | ❌ | ✅ | ✅ | ❌ |
| Set Attending / In progress / Rescued | ❌ | ❌ | assigned rescuer only | ✅ | ❌ |
| Set Closed / any status | ❌ | ❌ | ❌ | ✅ | ❌ |
| Verify / flag / reject an incident | ❌ | ❌ | ✅ (not own report) | ✅ (not own report) | ❌ |
| Apply to become a rescuer | ❌ | ✅ | – | – | – |
| Edit own rescuer availability, area, skills, capacity | – | own (Pending profile) | own | own | ❌ |
| Edit another rescuer's profile | ❌ | ❌ | ❌ | via verification | ❌ |
| Approve / reject / suspend rescuers | ❌ | ❌ | ❌ | ✅ (not self, MFA) | ❌ |
| Change roles / suspend users | ❌ | ❌ | ❌ | ✅ (not self, MFA) | ❌ |
| Community: browse posts and replies | ✅ | ✅ | ✅ | ✅ (incl. hidden) | ✅ |
| Community: create post, reply | ❌ | ✅ | ✅ | ✅ | ❌ |
| Community: mark Fulfilled / Closed | ❌ | own posts | own posts | ✅ | ❌ |
| Community: hide / restore replies | ❌ | remove own | remove own | ✅ | ❌ |
| Adoption listings: browse, open Google Form | ✅ | ✅ | ✅ | ✅ | ✅ |
| Adoption listings: create / edit | ❌ | ❌ | ❌ | ✅ (MFA) | ❌ |
| Facilities: create / edit | ❌ | ❌ | ❌ | ✅ (MFA) | ❌ |
| Audit logs | ❌ | ❌ | ❌ | ✅ (MFA) | ❌ |
| Re-run the AI assessment (only if failed/skipped or the report changed) | ❌ | ❌ | ❌ | ✅ (MFA) | ❌ |
| View AI assessment history and coordination log | ❌ | ❌ | ✅ | ✅ | – |
| Create MCP API key | ❌ | ❌ | ✅ | ✅ | – |
| MCP tools | – | as user | as verified rescuer | as admin | AGENT_TOOLS subset |

There is no adopter/foster role, no adoption coordinator role, and no in-app application workflow.

Where each rule is enforced: the service layer (`backend/src/services/*`), which REST and MCP share. Admin routes also go through `requireAdminRoute` (role plus `aal2`). In the database, the browser roles have no privileges, RLS applies, and the accept function re-checks verification and ownership.
