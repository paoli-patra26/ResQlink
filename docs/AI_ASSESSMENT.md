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
| Reporter answers (medical) | see "Medical severity criteria" below (`reporterMedicalFloors`) | critical / high / medium floors; weakness alone → follow-up questions, not a floor |
| Visual critical | photo `present`: heavy_bleeding or unresponsive_appearance | at least **critical / immediate** |
| Visual high | photo `present`: entrapment, exposed_bone_or_open_fracture, abnormal_limb_position, unable_to_stand or immediate_environmental_hazard | at least **high / urgent** |
| Visual medium | photo `present`: visible_bleeding or open_wound | at least **medium / urgent** |
| Critical → immediate | severity is critical | urgency = immediate |
| Report vs photo | reporter answered "no" but the matching visual flag is `present` | a neutral conflict is added, which triggers human review |
| Medical attention | AI says "no" but the reporter says Yes **or** any visual flag is present | becomes "unsure" |
| **LOW / ROUTINE guard** | the model says low or routine | allowed **only if** there is a photo **and** image_quality = good **and** no visual flags **and** no reported red flags **and** no conflicts **and** the reporter isn't asking for medical help **and** confidence ≥ 0.7 (`LOW_MIN_CONFIDENCE`) **and** the report contains condition information (an answered symptom, a stated condition, or the reporter saying no medical help is needed) **and** the report isn't marked incomplete. Otherwise low → **unclear** and routine → **uncertain**, with the reasons recorded. |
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

**Limits to plan for:** OpenRouter publishes a daily request limit for free models on free-tier accounts. **We have not verified that limit from the API.** `/api/v1/key` returned `limit: 50, limit_remaining: 50`, which is most likely a credit limit and not a request counter. We also don't know whether a request answered with 429 counts against the allowance.
- Both Gemma free endpoints returned 429 throughout testing.
- With the per-model cooldown, a normal assessment costs **1 request** (Nemotron) while both Gemma models are cooling down, instead of 3 (see "Reliability").

## Reliability: recovery, cooldown, usage, review (2026-12-01)

### Per-model cooldown after a 429 (`agent/vision/cooldown.js`)
- **When it starts:** a 429 puts that model in cooldown.
  - The length is the provider's `Retry-After`, clamped to 30 s–60 min (`AI_MODEL_COOLDOWN_MIN_MS` / `_MAX_MS`).
  - Without that header it's `AI_MODEL_COOLDOWN_MS`, 10 minutes by default.
  - An existing longer cooldown is never shortened.
- **While it's active:** the model is **skipped without sending a request**, and recorded as `kind: "skipped_cooldown"` with `cooldown_until`. The fallback order is otherwise unchanged, and nothing is disabled permanently.
- **Logging:** each cooldown is logged as `[ai-cooldown] model=… error=rate_limited status=429 at=… cooldown_until=…`. The key is never logged.
- **If every model is cooling down:** no request is sent (`all_models_cooling_down`).
  - The assessment goes back to `pending` and is re-queued for when the earliest cooldown ends, at most `AI_MAX_DEFERRALS` (3) times. After that it's marked `failed`.
  - The incident is never affected.
- **What a cooldown can't change:** only `:free` models are ever called, and the `AI_MAX_CALLS_PER_ASSESSMENT` cap still applies.
- **After a restart:** cooldowns live in memory and would be lost. At startup, `recoverAssessments` rebuilds them from 429s recorded in the attempt logs of recent assessments (each attempt now has an `at` timestamp). **No new table or migration is needed.** The only remaining gap: a 429 that happened during an assessment that never saved its attempts (the process died mid-run) isn't remembered.

### Restart / stuck-job recovery (`workflow.recoverAssessments`, `startRecoverySweeper`)
It runs at startup and then every `AI_RECOVERY_SWEEP_MS` (5 min).
1. **`pending` rows are re-queued.** `claim()` (pending → processing in one guarded update) ensures each row is processed once, even if recovery runs twice.
2. **`processing` rows older than `AI_STALE_PROCESSING_MINUTES` (15)** are marked `failed` with `Interrupted: still "processing" after 15 minutes…`.
   - This also covers rows with no `started_at` that haven't been updated for 15 minutes.
   - **Younger rows are left alone** because they may still be running. The periodic sweep picks them up if they really are stuck. (Before this fix, they stayed stuck for good.)
   - The update only applies while the row is still `processing`, so a job that finished in the meantime is never overwritten.
3. **At most `AI_RECOVERY_MAX_AUTO_RETRIES` (1) automatic retry per incident**, through the normal queue.
   - The DB unique index guarantees there's never a second active row.
   - There's no retry if the incident is unavailable or another assessment is already active.
   - The reason is reported in `not_retried`.
4. **History is preserved:** the interrupted row stays as `failed`, and the retry is a new row.

### Usage tracking (`agent/vision/usage.js`)
- **Per assessment:** every request is recorded in `ai_assessments.attempts` with:
  - `model`, `at`, `ok`, `status` (HTTP), `kind`, `repair`, `ms`, `finish_reason`;
  - cooldown skips are listed but **not counted as requests**.
- **Operator view** (`GET /api/incidents/:id` and `/assessments`):
  - `usage { total_calls, calls_per_model, rate_limited_429, repair_requests, successful_calls, failed_calls, skipped_for_cooldown, duration_ms }`;
  - `attempts` (no prompts, images or keys).
- **Admin summary:** `GET /api/admin/ai-usage?days=7` (admin with MFA). It returns:
  - totals: `assessments`, `completed`, `failed`, `skipped`, `in_progress`, `total_calls`, `calls_per_model`, `rate_limited_429`, `repair_requests`, `average_calls_per_completed`;
  - `per_assessment` rows;
  - current `cooldowns`;
  - a `note` that provider quota accounting isn't confirmed.
- **Log line:** each finished assessment logs `[ai-usage] incident=… assessment=… result=… model=… calls=… per_model=… 429=… repairs=… skipped_cooldown=… duration_ms=…`.
- **Not done:** no daily quota is assumed or invented.

### Mandatory human review (pilot)
- `requires_human_review` is **always true** for **high**, **critical** and **unclear** severity, and for **uncertain** urgency (`REVIEW_SEVERITIES` in `finalize.js`). This is on top of the existing triggers (visual flags, conflicts, text-only, image quality, confidence < 0.6, any safety adjustment).
- **Review never lowers severity.**
- The AI result never contains verification, rescue or assignment decisions; the API shows those only under `admin_confirmed`.

### Structured visual fields: what happens with a real model reply
| Reply | Handling |
|---|---|
| A flag or `image_quality` is missing | zod rejects it. **One repair request** goes to the same model, with the **full original text, images and previous reply**. Still invalid → assessment `failed` and no result is saved. **Never defaulted to `not_visible`.** |
| Invalid value (e.g. `"maybe"`) | Same as above |
| `cannot_determine` | No floor is applied, but a **LOW / ROUTINE result is blocked** (it becomes unclear/uncertain, and review is required) |
| No image | Every flag is forced to `no_image`, so invented "present" flags are removed and can't raise anything |
| Contradictory flags (heavy bleeding present but bleeding not; exposed bone present but open wound not) | Recorded as an "AI visual flags are inconsistent" conflict, so review is required. The higher floor still applies. |
| Any invalid reply | **Can't become an assessment**, low or otherwise: no severity is saved and coordination doesn't run |

### Proposal (not implemented): backend evidence-quality indicator
Keep `confidence_score` as the model's own number, and add a separate, code-calculated `evidence_quality` (high / medium / low) with the reasons listed:
- Start at high.
- **No usable photo** → low.
- `image_quality` poor → low; limited → at most medium.
- ≥ 3 visual flags `cannot_determine` → at most medium; ≥ 5 → low.
- Any conflict (report vs photo, or inconsistent flags) → at most medium.
- **Missing critical report information** (no description detail, no animal type, no location) → at most medium.
- Use: never show it as a probability. Low evidence quality forces review and blocks LOW, as `cannot_determine` already does.
- Tests to write first: a table of the input combinations above with the expected level and reasons, and a check that it never changes severity by itself.

## Human-in-the-loop (migration 0010)
- **After every assessment** (completed, failed or skipped), `services/triage.applyAiOutcome`:
  - sets the operational priority from the AI severity. It's raise-only, and `unclear` → `needs_urgent_review`;
  - or, on failure, flags the incident for urgent review;
  - then broadcasts an in-app alert to every opted-in verified rescuer (`services/alerts.js`). There's no distance filter, and it's never an assignment.
- **If the AI is slow,** a 2-minute fallback timer alerts anyway, and recent incidents are re-checked at startup. The dedupe key prevents duplicates.
- **Rescuer second opinions** (`rescuer_reviews`) are stored separately. They can raise the priority immediately but never lower it; lowering is admin-only, with a reason. Every change is written to `incident_priority_events`.
- **Data kept separate for future training:**
  - the report (`incidents`);
  - the AI result and visual observations (`ai_assessments`);
  - each rescuer opinion (`rescuer_reviews`);
  - admin-confirmed priority (`incident_priority_events` with `source = admin`);
  - the working priority (`incidents.operational_priority`).

See API_CONTRACT §3b.

## Welfare status vs medical severity (redesign, 2026-12-01)
Two **independent** outputs, which never derive from each other:

| Output | Values | Meaning | Source |
|---|---|---|---|
| `welfare_status` | abandoned · lost · community_animal · unknown | **Why** the animal needs help | The reporter's stage-1 answer. Otherwise the report category (`abandonment` → abandoned, `lost`/`found` → lost). Otherwise **unknown**. **Never guessed** from "outdoors" or "alone", and **never a medical input**. |
| `severity` (= `medical_severity`) | low · medium · high · critical · unclear | The **medical** condition | AI plus deterministic rules |
| `rescue_requirement` | yes · assess · community_support | Whether a rescue/welfare response is needed | yes = abandoned, lost, environmental danger, or medium+ severity · assess = unknown welfare or unclear severity · community_support = e.g. a healthy community animal |
| `medical_emergency` | true/false | true for high or critical | derived |
| `environmental_danger` | true/false | reported danger or trapped, or a photo hazard or entrapment | reporter and image |

**Example:** a healthy abandoned dog gets welfare **abandoned**, medical **low**, rescue requirement **yes** and medical emergency **no**. A documented, healthy low case does **not** enter the urgent review queue.

### Two-stage reporter assessment
- **Stage 1, situation:** "What is the situation with this animal?" The answers are abandoned / lost or separated from its owner / community or street animal / I am not sure. This is asked **first** when the photo shows no visible warning sign; otherwise it's asked after the medical questions.
- **Stage 2, medical:** each question is answered Yes / No / **Not sure, unable to observe**:
  - eating normally;
  - drinking normally;
  - standing and walking normally (*if no → "Can it stand up at all?"*);
  - unusually weak or lethargic;
  - vomiting or diarrhoea;
  - coughing or difficulty breathing;
  - wounds, bleeding, swelling or discharge;
  - seizures;
  - examined by a vet;
  - *if any concern → "Is its condition getting worse?"*;
  - other symptoms (optional text).
- **Already-answered questions are never asked again**, and "not sure" counts as answered: the uncertainty is kept, never assumed to be healthy.
- **Storage:** `incidents.reported_symptoms` (jsonb), so **no migration is needed**. The 10 original keys are still accepted.
- **Submitting answers re-evaluates the rules** on the stored, validated AI output (`model_raw`) **with no new AI call**. This creates a new `ai_assessments` row (`provider: rules`, `derived_from_assessment_id`); the original AI row is never changed. If no AI output exists yet, the normal AI assessment is queued.

### Medical severity criteria (`finalize.js`, `reporterMedicalFloors` + visual flags)
Signs are **reported or observed, never diagnosed**: dehydration is "reduced drinking (reported)", and fever or poisoning must be reporter-reported or vet-confirmed. A photo can't show that an animal has no internal disease.

| Level | Triggers (code) |
|---|---|
| **Critical** | Reporter: collapsed or unresponsive (now critical; was high). Photo: heavy bleeding, unresponsive appearance. *Severe poisoning, ongoing seizures without recovery and shock have no reliable reporter or photo signal yet: the AI may still call them critical, and humans review them.* |
| **High** | Unable to stand · weakness with worsening, inability to stand or vomiting/diarrhoea · reduced drinking plus another concerning sign (suspected significant dehydration) · vomiting/diarrhoea with worsening · difficulty breathing (original question) · coughing/breathing difficulty with weakness or worsening · seizures · suspected fracture · trapped · environmental danger (reporter; **was medium**) · Photo: entrapment, open fracture, abnormal limb position, unable to stand, environmental hazard |
| **Medium** | Floors with urgent urgency: bleeding; limping/not walking normally. **Mild concerns** (no floor; a model "low" becomes medium): reduced appetite, reduced drinking (mild suspected dehydration), vomiting/diarrhoea, coughing, small wounds or discharge, unusual tiredness without collapse (walking normally, not worsening). Photo: visible bleeding, open wound. |
| **Low** | Only with positive evidence: a good photo, no visual flags or undetermined signs, **no reported concerns**, no conflicts, the reporter isn't asking for medical help, confidence ≥ 0.7, **condition information present** (a definite answer, a stated condition, or the reporter saying no medical help is needed), and the report isn't marked incomplete. |
| **Unclear** | Otherwise: unknown symptoms ("not sure" everywhere), poor photo, conflicts, incomplete report, or **weakness reported with unknown mobility/progression** (follow-up questions are returned). Unclear never silently becomes low, and isn't turned into an emergency; it requires human review. |

**Removed:** the blanket rule "weakness / dehydration ⇒ at least medium/urgent" (added in `74c35ee`). Weakness alone now triggers follow-up questions and review.

**Confidence** stays separate. A confident "low" never overrides a critical or high floor.

**Human review** is required for high, critical and unclear severity, uncertain urgency, conflicts, any safety adjustment (including serious symptoms with insufficient information), poor or limited photos and confidence < 0.6. It **isn't** required for a well-documented healthy low case or a mild medium case.

### Assessment metrics (12, independent; `assessment_metrics`)
The metrics are `visible_injury`, `mobility`, `responsiveness`, `hydration_concern` (reporter only), `eating_drinking`, `vomiting_diarrhoea`, `respiratory`, `other_symptoms`, `environmental_danger`, `image_quality`, `information_completeness` and `contradictions`.
- **Status:** each has a `status` of present · not_reported · not_visible · cannot_determine · not_applicable.
- **Raw evidence:** where relevant, each also keeps `image` (the photo status) and `reporter` (`present` / `not_present_reported` / `cannot_determine` / `not_reported`), so a reporter's "no" is kept but never treated as proof of absence.
- **Not a score:** the metrics are explanations. **There's no points-based score.**

## Synthetic dataset (`synthetic_test_incidents`)
- **Contents:** 200 rows, **0 images** (only placeholder text), all dogs, generated from one seed. Every label is a fixed lookup of 15 symptom phrases.
- **Unsuitable for:** fine-tuning or example retrieval, because answers would leak through the symptom text and there's no visual content.
- **Used for:** offline tests of the deterministic rules only (see SECURITY_TEST_RESULTS, "Offline rule tests"). It isn't part of any prompt or memory.

## Testing
- **Automated** (`npm test`): 55 tests in total, including 31 new vision and lifecycle tests with mocked models.
- **Real OpenRouter image test** (needs the key; read-only):
  ```powershell
  cd backend
  npm run vision:smoke -- --incident inc_011 --each-model   # each free model with the real photo
  npm run vision:smoke -- --incident inc_011                # the normal chain
  ```
