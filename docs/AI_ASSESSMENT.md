# ResQLink AI Animal Assessment (multimodal) and Rescue Coordination

Status (2026-12-01): **working end to end against the live database and real OpenRouter free models** (migration 0009 applied). See "Real test results".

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

**Structured visual red flags** (prompt v3; the model fills them in, code enforces them).
- `image_quality` is one of good / limited / poor / no_image.
- `visual_red_flags` has fixed keys, each with exactly one value: `present` / `not_visible` / `cannot_determine` / `no_image`.
  - Keys: `heavy_bleeding`, `visible_bleeding`, `open_wound`, `exposed_bone_or_open_fracture`, `abnormal_limb_position`, `entrapment`, `unresponsive_appearance`, `unable_to_stand`, `immediate_environmental_hazard`.
  - All keys are required, with no other values allowed (zod).
  - Only `present` triggers a rule. **`not_visible` and `cannot_determine` never lower anything.**

**Safety rules** (`finalize.js` → `finalizeAssessment`). These are **deterministic code**: a floor can raise the model's answer but never lower it.

| Rule | Trigger | Effect |
|---|---|---|
| Reporter critical flags | reporter "yes" to unresponsive or difficulty breathing | at least **high / urgent** |
| Reporter serious flags | reporter "yes" to bleeding, possible fracture, trapped, environmental danger or difficulty walking | at least **medium / urgent** |
| Visual critical | photo `present`: heavy_bleeding or unresponsive_appearance | at least **critical / immediate** |
| Visual high | photo `present`: entrapment, exposed_bone_or_open_fracture, abnormal_limb_position, unable_to_stand or immediate_environmental_hazard | at least **high / urgent** |
| Visual medium | photo `present`: visible_bleeding or open_wound | at least **medium / urgent** |
| Critical → immediate | severity is critical | urgency = immediate |
| Report vs photo | reporter answered "no" but the matching visual flag is `present` | a neutral conflict is added, which triggers human review |
| Medical attention | AI says "no" but the reporter says Yes **or** any visual flag is present | becomes "unsure" |
| **LOW / ROUTINE guard** | the model says low or routine | allowed **only if** there is a photo **and** image_quality = good **and** no visual flags **and** no reported red flags **and** no conflicts **and** the reporter isn't asking for medical help **and** confidence ≥ 0.7 (`LOW_MIN_CONFIDENCE`). Otherwise low → **unclear** and routine → **uncertain**, with the reasons recorded. |
| Text-only | no photo was analysed | flags are forced to `no_image` (an invented "present" is removed and can't raise anything) and image_quality = no_image |
| Human review | text-only, any conflict, any safety adjustment, any visual flag present, image quality poor or limited, confidence < 0.6 (`REVIEW_BELOW_CONFIDENCE`), unclear or critical severity, uncertain urgency | `requires_human_review = true` |

Every applied rule is listed in `safety_adjustments`. The jar case is now enforced by code: entrapment `present` → high/urgent plus human review, whatever severity the model chose (regression test in `test/redflags.test.js`).
- The reporter's answers in `evidence_comparison` always come from the report.
- Without a photo, "image observations" are removed.
- **High severity without any trigger above doesn't require review.** For example, high, good photo, no flags, confidence 0.9.

**Rescuer summary** (`buildRescuerSummary`):
- It's assembled from validated fields only. The model's free text is kept separately as `model_incident_summary`, for audit.
- It separates what the reporter said from what the photo appears to show, and lists "AI-observed red flags in the photo", plus a note when image quality is poor or limited.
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

## Real test results (2026-12-01, real photos from the private bucket)
| Test | Result |
|---|---|
| inc_011 photo, each model on its own | gemma-4-26b: **429** (Google AI Studio free endpoint rate-limited upstream) · gemma-4-31b: **429** (same) · **nemotron-3-nano-omni ✅**: saw the dog's head stuck in a white plastic jar **and read the utility pole marking "129/FC/BN/B6/5"**, which is only visible in the photo. Result: high/urgent, medical yes, 0.9 |
| inc_010 photo, normal chain | gemma-26b 429 → gemma-31b 429 → **nemotron ✅** (3 requests, 38 s, cost 0). "Brown dog lying on a dirt surface; appears unable to stand." Result: high/urgent, human review |
| Live lifecycle (inc_011, real workflow + DB) | pending → processing → **completed** with the same incident ID. A duplicate trigger was refused (`already_queued`). Summary saved. Coordination ran afterwards (no coordinates → no proximity search). The incident's status, verification, category and description were unchanged |
| API | `/api/meta` serves the disclosure and safety note. Anonymous `GET /incidents/:id` contains **no** `ai_assessment`. History, re-run and create all return 401 without a valid session |

**Fixed because of the real tests:**
1. Nemotron spends part of `max_tokens` on hidden reasoning (2,360 of 3,000), which cut off the JSON. `AI_VISION_MAX_TOKENS` now defaults to 12000.
2. The repair request now keeps the original text, images and previous reply.
3. The prompt now treats entrapment (head stuck in a container, entangled, stuck in a drain) as at least urgent. Before this, the model rated it "routine".

**Limits to plan for:** OpenRouter free-tier keys get **50 free-model requests a day**. One assessment uses 1–5 requests; with both Gemma endpoints rate-limited, each one currently costs 3. Both Gemma free endpoints returned 429 throughout testing. Adding credit to the account raises the daily free limit, and the models stay free.

## Testing
- **Automated** (`npm test`): 55 tests in total, including 31 new vision and lifecycle tests with mocked models.
- **Real OpenRouter image test** (needs the key; read-only):
  ```powershell
  cd backend
  npm run vision:smoke -- --incident inc_011 --each-model   # each free model with the real photo
  npm run vision:smoke -- --incident inc_011                # the normal chain
  ```
