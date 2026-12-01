# ResQLink AI Animal Assessment (multimodal) and Rescue Coordination

Status (2026-12-01): implemented and passing the mocked tests (`npm test`). The database migration `20261201000009` is written but needs approval before it's applied. Real OpenRouter image tests are **pending the `OPENROUTER_API_KEY`** (see "Testing").

## What it does
1. A reporter submits an incident (with optional photos and symptom answers). **The incident is saved first.**
2. An `ai_assessments` row is created with status `pending` (one active row per incident, enforced by the database).
3. A background job loads up to 3 photos from the **private** bucket on the server and sends them as base64 data URLs, together with the report text, to an OpenRouter **free** vision model, all in one message.
4. The model's JSON is validated with zod and then deterministic safety rules are applied. Only then is it saved as `completed`, together with a rescuer summary built from the validated fields.
5. **Only after a validated, saved assessment** does the existing MCP coordination agent run with it. It finds rescuers, vets and volunteers and sends capped notifications through the existing tools and permission checks.

Opening an incident never triggers the AI. Only an admin can request a re-run, and an assessment is re-run only when it failed or the report changed.

## Models (OpenRouter, free variants only)
| Order | Env var | Model ID | Image input | `response_format` |
|---|---|---|---|---|
| Primary | `OPENROUTER_VISION_MODEL` | `google/gemma-4-26b-a4b-it:free` | ✅ | ✅ JSON mode |
| Fallback 1 | `OPENROUTER_FALLBACK_MODEL` | `google/gemma-4-31b-it:free` | ✅ | ✅ JSON mode |
| Fallback 2 | `OPENROUTER_SECONDARY_FALLBACK_MODEL` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | ✅ | ❌ (prompt-only JSON) |

All three were checked against the OpenRouter catalogue on 2026-12-01:
- **Pricing:** input, output and image prices are all 0.
- **Image input:** yes for all three.
- **Providers:** one live endpoint each (Google AI Studio, Google AI Studio, NVIDIA), all at 100% uptime in the last 30 minutes.
- **Structured output:** none supports strict `structured_outputs`, so validation is done on the server.

**Paid IDs are refused:** the server won't start if a vision model doesn't end in `:free`, and the client never calls one.

### Fallback rules
- The models are tried in order. The next one is used only when the current one is **unavailable** (404, "no endpoints" or 5xx), **rate-limited** (429), or **timed out or unreachable**.
- 5xx, timeout or network error: one retry on the same model (1.5 s backoff), then the next model. 429: no retry on the same model.
- **No fallback** for 400/422 (invalid request), 401/403 (auth), 402 (payment) or 413 (too large). Those would fail on every model and waste the free quota.
- Invalid JSON or schema: **one** repair request to the same model, then `failed`. Bad output never triggers a fallback.
- At most `AI_MAX_CALLS_PER_ASSESSMENT` (5) requests per assessment. Jobs run one at a time, at least `AI_MIN_INTERVAL_MS` (4 s) apart.
- The model that was actually requested is stored in `ai_assessments.model`, and the model named in the response is in `output.response_model`. **The model's own claim about its name is ignored.**

## Data flow and privacy (disclose to reporters)
- **Sent to OpenRouter:**
  - report fields: description, category, animal details, reporter symptom answers, locality name, whether a map pin exists, date, comments;
  - photos.
- **Never sent:** reporter identity, contact details, the street address (`location_text`) or exact coordinates.
- **Photos are not sent when:**
  - they're flagged `contains_pii = true`;
  - they're not JPEG/PNG/WebP (checked from the file contents);
  - they're larger than 4.5 MB;
  - the reporter declined (`ai_photo_consent = false`; `AI_PHOTO_CONSENT_MODE=opt_in` requires an explicit yes).
- **Free endpoints may log or train on prompts and photos.** Requests send `provider.data_collection = allow`, because `deny` typically leaves no free endpoint. You can set `OPENROUTER_VISION_DATA_COLLECTION=deny`, but the free models will then probably be unavailable.
- **Disclosure text:** `GET /api/meta` returns `ai_photo_disclosure` and `reporter_safety_note`. **The report form must show both** (frontend task). The form should also send `ai_photo_consent`.

## Reporter inputs (all optional; "unsure" always allowed)
`POST /api/incidents` adds the following fields:
- `reported_symptoms`: each key takes `yes` / `no` / `unsure`. The keys are `visible_bleeding`, `visible_wounds`, `difficulty_breathing`, `difficulty_walking`, `unusual_weakness`, `possible_fracture`, `trapped`, `unresponsive`, `signs_of_distress` and `environmental_danger`.
- `someone_helping`: yes / no / unsure.
- `approximate_age`, stored in `age_group`.
- `reported_condition`, stored in `injury_or_condition`.
- `ai_photo_consent`: boolean.

These are stored on the incident as the **original report**, and the AI never writes to them.

## Assessment output (validated)
Model JSON is checked by `ModelAssessmentSchema` (`src/agent/vision/schema.js`):
- enums;
- types;
- confidence between 0 and 1;
- array limits;
- every key required.

The server then adds `reporter_reported_symptoms` and `reported_description` (taken from the incident row, not the model), `model_used`, `assessment_status`, `assessment_mode` (`image_and_text` / `text_only`), `images_analysed` and `safety_adjustments`.

**Safety rules** (`finalize.js`, deterministic):
- **Reporter red flags set a floor; the AI can raise but never lower it.**
  - Unresponsive or difficulty breathing: at least high/urgent.
  - Bleeding, possible fracture, trapped, environmental danger or difficulty walking: at least medium/urgent.
- Critical severity always means immediate urgency.
- Confidence below 0.5: "low" becomes "unclear" and "routine" becomes "uncertain". **Low confidence is never treated as low urgency.**
- If the reporter says medical attention is required, an AI answer of "no" becomes "unsure" and is recorded as a conflict.
- **Human review is required for:** text-only assessments, any conflict, any safety adjustment, confidence below 0.6, unclear or critical severity, and uncertain urgency.
- With no photo, any "image observations" are removed.
- The reporter's answers in `evidence_comparison` always come from the report itself.

**Rescuer summary** (`buildRescuerSummary`):
- It's assembled from validated fields only. The model's free text is kept separately as `model_incident_summary`, for audit.
- It separates what the reporter said from what the photo appears to show.
- It says "the photo does not clearly confirm X; this does not mean it is absent".
- It ends with the disclaimer that it's an AI-generated triage summary and not a veterinary diagnosis.

## Storage (`ai_assessments`, migration 0009)
| Column | Meaning |
|---|---|
| `status` | `pending` → `processing` → `completed` / `failed` / `skipped` (legacy `succeeded` is still accepted) |
| `severity`, `urgency`, `medical_attention`, `confidence`, `requires_human_review` | validated triage |
| `urgency_level` (legacy) | severity mapped to the old enum, so older readers keep working |
| `rescuer_summary` | the rescuer summary |
| `output` | full validated assessment JSON |
| `assessment_mode`, `images_analysed`, `model`, `provider`, `attempts` | provenance |
| `input_hash` | the cache key: report fields, photo IDs, prompt version and model list |
| `coordination_status`, `coordination_summary`, `tool_calls` | MCP coordination result |
| `started_at`, `completed_at`, `requested_by` | lifecycle |

- One row per run, which gives the history.
- A unique partial index allows only one `pending`/`processing` row per incident.
- On restart, interrupted `processing` rows become `failed` and `pending` rows are re-queued.
- RLS is unchanged: the table is server-only.

The incident's `rescue_status`, `verification_status`, category, subtype and description are **never** changed by the AI.

## Coordination (existing MCP agent)
- **What the agent receives:** `assessmentForAgent()`, which contains validated fields only.
- **Which model coordinates:**
  - The **Anthropic** agent runs if `ANTHROPIC_API_KEY` is set. That's the existing agent, unchanged except that it now receives the validated assessment.
  - An **OpenRouter** model coordinates only if `OPENROUTER_MODEL` is set explicitly. **It may be paid, so it's off by default.**
  - Otherwise, **deterministic** coordination calls the same MCP tools: find rescuers (skills matched from `recommended_assistance`), find vets (when medical attention is yes/unsure), and find volunteers (transport/feeding/fostering). It then notifies **only** if severity is at least medium, unclear or uncertain, or medical attention isn't "no", and eligible rescuers exist. The notification message reads "Priority: HIGH / urgent… (AI-generated, not a diagnosis)".
- **Unchanged:**
  - the existing tool allowlist (`AGENT_TOOLS`);
  - the per-run tool cap and the once-per-incident dispatch cap;
  - radius expansion, capacity and service-area checks, and the atomic accept.
- **What the AI agent can't do:** verify, approve rescuers, accept, change status, mark rescued or change roles. This is enforced in the service layer and tested.

## API
- **`POST /api/incidents`** now also returns `ai_assessment_status` (`pending` / `already_queued` / `not_queued`) and `ai_assessment_id`.
- **`GET /api/incidents/:id`** (reporter or operator) returns `ai_assessment` in these sections:
  - `reporter_provided`;
  - `ai_image_observations`;
  - `ai_conclusions`;
  - `admin_confirmed` (human decisions only);
  - plus `rescuer_summary`, `severity`, `urgency`, `confidence`, `requires_human_review`, `assessment_status`, `model_used`, `assessed_at`, `can_retry` and `failure_reason`.
  
  Operators also get `coordination`, `attempts` and `skipped_media`.
- **`GET /api/incidents/:id/assessments`** (operators): history, newest first.
- **`POST /api/incidents/:id/assessment`** (**admin with MFA**) re-runs the assessment:
  - returns `already_queued` while one is running;
  - returns `409` if the last assessment completed for exactly the same inputs (no model call);
  - otherwise queues a new one.

## Testing
- **Automated** (`npm test`): 55 tests in total, including 31 new vision and lifecycle tests with mocked models.
- **Real OpenRouter image test** (needs the key; read-only):
  ```powershell
  cd backend
  npm run vision:smoke -- --incident inc_011 --each-model   # each free model with the real photo
  npm run vision:smoke -- --incident inc_011                # the normal chain
  ```
