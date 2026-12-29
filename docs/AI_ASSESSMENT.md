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
| Order | Env var | Model ID | Image input | Request format |
|---|---|---|---|---|
| Primary | `OPENROUTER_VISION_MODEL` | `nvidia/nemotron-3.5-super-vl:free` | ✅ | ✅ strict JSON Schema (`OPENROUTER_STRUCTURED_OUTPUT_MODELS`) |
| Fallback | `OPENROUTER_FALLBACK_MODEL` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | ✅ | ❌ prompt-only JSON |
| Last resort | `OPENROUTER_SECONDARY_FALLBACK_MODEL` | `google/gemma-4-26b-a4b-it:free` (empty = none) | ✅ | JSON mode |

**Chain change, 2026-12-28:** a live report failed after about 3 minutes with both Nemotron models. Gemma 4 26B is back as the last resort, a timeout moves straight to the next model, and when every model is busy or slow the assessment is retried automatically (up to `AI_MAX_DEFERRALS` times). Admins can also press **Run AI again** on a case.

**Chain change, 2026-12-02 (approved):**
- **Removed:** Gemma 4 31B, which returned 429 on every benchmark request.
- **Active chain:** Nemotron 3.5 Super VL → Nemotron 3 Nano Omni.
- **Empty second fallback:** an empty `OPENROUTER_SECONDARY_FALLBACK_MODEL` means no second fallback, and a model listed twice is tried only once.
- **Gemma support kept:** the code stays (`OPENROUTER_JSON_MODE_MODELS`, benchmark registry, results), so Gemma can be added back through `.env`.

**Primary switched on 2026-12-02 (approved):**
- **Before:** Gemma 4 26B.
- **Why:** in the benchmark Gemma 4 26B answered every request with 429, while Nemotron 3.5 Super VL completed 5/5 with valid JSON on the first reply.
- **Request format:** Nemotron 3.5 gets the same strict JSON-Schema `response_format` it was benchmarked with (shared code in `schema.js`). Replies are still validated with zod.
- **Fallbacks:** changed separately; see "Chain change" above.
- **Local `.env` overrides the defaults:** the local `.env` was updated to match. Assessments use this chain only when `AI_PROVIDER` is `auto` or `openrouter`.

Catalogue check (2026-12-01 for the fallbacks; 2026-12-02 for Nemotron 3.5):
- **Pricing:** all prices are 0.
- **Image input:** yes for all three.
- **Endpoints:** NVIDIA for Nemotron 3.5 and Nano Omni, Google AI Studio for Gemma 4 31B.
- **Structured outputs:** only Nemotron 3.5 Super VL supports `structured_outputs`. Every reply is validated on the server regardless.

**Paid IDs are refused:** the server won't start if a vision model doesn't end in `:free`, and the client never calls one.

### Fallback rules
- The models are tried in order. The next one is used only when the current one is **unavailable** (404, "no endpoints" or 5xx), **rate-limited** (429), or **timed out or unreachable**.
- 5xx or network error: one retry on the same model (1.5 s backoff), then the next model. 429 or timeout: straight to the next model.
- If every model fails for a temporary reason, the assessment goes back in the queue and is tried again (at most `AI_MAX_DEFERRALS` times), then `failed`.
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

## Claude, limited to 10 reports
- **Turn it on:** set `ANTHROPIC_API_KEY` and `AI_PROVIDER=anthropic`. With `auto`, OpenRouter is used first whenever its key is set.
- **Limit:** `ANTHROPIC_MAX_REPORTS` (default 10) is the total number of reports that ever use Claude. It is counted from `ai_assessments` in the database, so a restart or redeploy doesn't reset it. Raise the number to allow more.
- **What counts:** each run takes a slot before the first paid call. An admin re-run, a timeout and an interrupted run each use a slot. A run where the API rejected every request (for example a wrong key) doesn't.
- **After the limit:** reports use the free OpenRouter models, or are recorded as `skipped` if `OPENROUTER_API_KEY` isn't set. If the count can't be read, Claude isn't used.
- **Not covered by Claude:** the fraud check stays rule-based. A Claude error doesn't switch to another provider; an admin can press **Run AI again**.

## Coordination (existing MCP agent)
- **What the agent receives:** `assessmentForAgent()`, which contains validated fields only.
- **Which model coordinates:**
  - The **Anthropic** agent runs only for reports that Claude also assessed (see "Claude, limited to 10 reports"), so its calls are covered by the same limit.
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
  - then broadcasts an in-app alert to opted-in verified rescuers (`services/alerts.js`): those whose service radius covers the incident, or every one of them when the incident has no coordinates. It's never an assignment.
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

**Reporter free text (`text-claims-v1`, 2026-12-02; `src/lib/reportedTextClaims.js`).** Deterministic phrase rules over `injury_or_condition`, `description`, `additional_information` and `other_symptoms` add floors labelled **"reporter text (not visually confirmed)"**. They're applied after the answer and photo floors:

| Text | Floor |
|---|---|
| Hit or run over by a vehicle; fell from a height | High/urgent |
| Suspected fracture; cannot stand or walk; difficulty breathing; trapped; seizures; poisoning | High/urgent |
| Not moving or not responding; heavy bleeding | High/**immediate** (capped: never critical from text) |
| Bleeding; limping | Medium/urgent |
| Wound, swelling, burn, maggots | Mild only (a model "low" becomes medium) |
| "Met with an accident" (no vehicle word); lying in one place for days | Follow-up question only, no floor |

- **Never counted:** negated, near-miss and past phrases are recorded only.
- **Answers win:** a structured answer that contradicts a symptom claim takes precedence, and the disagreement is recorded as a conflict (urgent review). Events can't be undone by an answer.
- **Limits:** text never sets a photo sign, never lowers anything, and always puts the case in urgent review. English only.
- **Details and examples:** [REPORTED_TEXT_EVIDENCE_PROPOSAL.md](REPORTED_TEXT_EVIDENCE_PROPOSAL.md).

**Confidence** stays separate. A confident "low" never overrides a critical or high floor.

**Human review** is required for high, critical and unclear severity, uncertain urgency, conflicts, any safety adjustment (including serious symptoms with insufficient information), poor or limited photos and confidence < 0.6. It **isn't** required for a well-documented healthy low case or a mild medium case.

### Revision 2 (2026-12-01): mobility split, seizures and poisoning, review queues
*Supersedes the mobility and review wording above.*

**Mobility** is two questions: "Can the animal stand up independently?", then (only if yes) "Once standing, can it walk normally?". It replaces the earlier combined question, which was never pushed.
- Can stand but limps → **medium/urgent**. **Limping is never critical.**
- Can't stand independently → **high/urgent**.
- Collapsed or unresponsive → **critical/immediate**.

**Seizures:** "Has the animal had seizures?" leads to the follow-ups "Is it currently having a seizure?" and "More than one seizure?", and then "Returned to normal between episodes?".
- Ongoing → **critical**.
- Repeated **without** recovery → **critical**.
- Any reported seizure (single, or repeated with recovery) → **high/urgent**.
- Repeated with recovery unknown → high, plus a follow-up question.

**Poisoning:** "Seen consuming a potentially poisonous substance?" and "Is poisoning suspected?", with optional "What substance?" text if either is yes.
- Either yes → **high/urgent** (urgent veterinary assessment, even without visible symptoms).
- With collapse → **critical**.
- The reporter is never asked to diagnose poisoning or shock.
- Seizures and poisoning are **reporter-only evidence** (`assessment_metrics.seizures` and `.poisoning`, `source: reporter_only`). There is no visual flag for either.

**Review queues** (`review_queue` + `review_reasons`, separate from `medical_emergency`):
| Queue | When |
|---|---|
| `urgent` | critical, high or unclear severity · uncertain urgency · contradictory evidence · suspected poisoning · seizure reported · immediate environmental danger |
| `routine` | medium severity · model-requested review · text-only · a safety rule adjusted the AI result · limited or poor photo · confidence < 0.6 · a visible warning sign |
| `none` | a sufficiently documented low case |

`requires_human_review` = `review_queue !== "none"`, so **medium cases now require (routine) review**; before this revision, a well-documented medium case could skip it. A documented mild medium case keeps **routine** urgency rather than being forced to "uncertain".

**Answer storage (`incidents.reported_symptoms`, jsonb; no migration):**
- **Merge:** new keys are added, and "not sure" can be refined to yes/no. **A definite answer is never replaced by "not sure" or left empty.**
- **Corrections:** only a verified rescuer or admin can change a definite answer, and it's audited from → to. A reporter's attempt is returned in `not_changed` and not applied.
- **Repeats:** identical resubmissions change nothing; no re-evaluation and no new record are created.
- **Closed incidents:** answers on Rescued or Closed incidents are refused (409).
- **Welfare:** `welfare_status` sits in the same object but is never counted as a symptom or as condition information, and **isn't sent to the model**.
- **Re-evaluation:** this creates a **new** `ai_assessments` row (`provider: rules`, `output.derived_from_assessment_id`), shown as `assessment_kind: "rules_reevaluation"`. Original AI rows show as `"ai"` and are never modified. The priority-history reason reads "Rules re-evaluation after reporter answers (no AI call)".
- **Old incidents:** an empty `{}` or a missing `reported_symptoms`, or older assessment rows without the new fields, still work; tested.

**Prompt v5** (`PROMPT_VERSION = vision-v5`):
- adds rule 11: a healthy-looking photo isn't evidence of good health (seizures, poisoning, weakness, appetite and drinking can't be seen in a still photo);
- adds rule 12: reporter answers are never visual evidence, and seizures and poisoning have no visual flag;
- sends `other_symptoms_reported` and `suspected_substance_reported` as **reporter text**;
- **doesn't send the welfare situation.**

Rules 9 and 10 (welfare isn't medical; no diagnosis of dehydration, fever or internal disease) are unchanged.

**Prompt v6** (`PROMPT_VERSION = vision-v6`, 2026-12-02), for every provider (OpenRouter and Ollama):
- **adds rule 13:** a still photo can't show whether an animal is conscious, responds or can stand. Lying down, lying on its side, resting, sleeping or eyes closed is **not** evidence of either. The model must never mark `unresponsive_appearance` or `unable_to_stand` `present` from a photo:
  - `not_visible` when the animal is visibly alert, standing or walking;
  - otherwise `cannot_determine`, with the posture described in `image_observations`.

  These signs come from the reporter's answers.
- **Rule 3 example:** "appears unable to stand" is replaced by "lying on its side".
- **Unchanged:** the severity rules, which is why a `present` claim would still raise the floor if a model ignores the rule. The benchmark reports such claims as unsupported.
- **Why:** the local `qwen3.5:4b` run read "lying down" as "unable to stand" or "unresponsive" and over-escalated two cases.

**Cache-key impact.** `PROMPT_VERSION` and the reporter answers are part of `input_hash`, which is **only** used by the admin re-run check (`POST /incidents/:id/assessment`).
- **Effect:** after this change, an admin *may* re-run an older incident that was previously cached.
- **No automatic reassessment:** nothing re-assesses historical incidents on its own. There's no startup or sweep job that compares hashes.
- **Answers:** new reporter answers re-evaluate the rules on the stored output with **no AI call**.

### Revision 3 (2026-12-01): concurrency, review-field consistency, evidence provenance
**Concurrent answer submissions (optimistic concurrency, no migration).**
- **Revision counter:** the answers carry `_rev` inside the `reported_symptoms` jsonb. The write is a compare-and-swap: `UPDATE … WHERE id = ? AND reported_symptoms->>'_rev' = ?`, or "missing or 0" for answers written before this change.
- **Lost race:** the server re-reads once.
  - Identical answers become a no-op.
  - Answers to other questions are merged.
  - A **different definite answer** to the same question → **409**, with `current_revision`, `conflicting_keys` and `current_answers`. Nothing is overwritten.
- **Client check:** clients may send `expected_revision` (from `answers_revision` in `GET /questions`); a stale value gives 409.
- **Correction history:** corrections are appended to `_corrections` ({key, from, to, by, role, at}). Only the **most recent 100** are kept there; older ones drop out of the incident.
  - **Complete history:** the immutable `audit_logs` row written after each save (`details.corrections`).
  - **Not atomic:** that audit insert is a separate statement and is best-effort.
  - `_rev` and `_corrections` are stripped from every API response, and clients can't write them (the schema is strict).
- **Strict mode:** with `expected_revision`, a lost race always gives 409; nothing is auto-merged.
- **Answers-only write:** the save writes only `reported_symptoms`. Completeness fields are no longer rewritten from a possibly stale read.
- **Superseded re-evaluation:** if a newer answer revision exists after the save, the re-evaluation is skipped (`mode: superseded`). Each derived row records `answers_revision`.
- **Public view:** `reported_symptoms` is now returned only to the reporter and operators.
- **Unchanged:** the merge policy and the permissions are the same as in revision 2.

**Review fields can't contradict each other.** `finalizeAssessment` checks `reviewFieldViolations()` before returning, and an inconsistent result throws instead of being stored:
- `medical_severity === severity`;
- `medical_emergency` ⇔ high or critical;
- `requires_human_review` ⇔ `review_queue !== "none"`;
- high, critical or unclear ⇒ `urgent`;
- medium ⇒ `routine` or `urgent`;
- `none` ⇒ low only.

The API view derives the missing fields for older rows. A sweep of 1,320 combinations (answers × visual flags × model outputs × photo / no photo × quality) found no violation. A code check found no consumer that treats `requires_human_review` as an emergency.

**Poisoning evidence** (`poisoning_evidence`): strongest first, `vet_confirmed` (relayed by the reporter, `source: reporter_relayed_veterinarian`, not staff-verified) > `witnessed_ingestion` > `suspected`.
- **Provenance:** every claim keeps its `source` and `strength`, and `visually_detected` is always false.
- **Severity:** all three are high/urgent, with different evidence labels in the summary and `review_reasons`. Critical signs override them.
- **New question:** `vet_confirmed_poisoning` (only after a poisoning yes).

**Seizure evidence** (`seizure_evidence.status`):
- critical: `ongoing`, `repeated_without_recovery`, `single_without_recovery`;
- high/urgent: `repeated_with_recovery` and `single_with_recovery` (a seizure that has passed still needs urgent vet assessment);
- high plus a follow-up question: `*_recovery_unknown` and `details_unknown`.

New question: `recovered_after_seizure` (a single, non-ongoing seizure).

**Reporter-only signs can't be "seen."** Two things are corrected, each logged in `safety_adjustments`:
- If the model marks a reporter-only item (seizures, poisoning, eating or drinking, vomiting, vet examination, worsening) as `consistent` or `possibly_conflicting` with the photo, it's reset to `cannot_determine`.
- Photo observations mentioning seizures, convulsions, poisoning, toxins, ingestion, dehydration or fever are removed.

### Assessment metrics (12, independent; `assessment_metrics`)
The metrics are `visible_injury`, `mobility`, `responsiveness`, `hydration_concern` (reporter only), `eating_drinking`, `vomiting_diarrhoea`, `respiratory`, `other_symptoms`, `environmental_danger`, `image_quality`, `information_completeness` and `contradictions`.
- **Status:** each has a `status` of present · not_reported · not_visible · cannot_determine · not_applicable.
- **Raw evidence:** where relevant, each also keeps `image` (the photo status) and `reporter` (`present` / `not_present_reported` / `cannot_determine` / `not_reported`), so a reporter's "no" is kept but never treated as proof of absence.
- **Not a score:** the metrics are explanations. **There's no points-based score.**

## Local provider: Ollama (`AI_PROVIDER=ollama`, development)
- **Configuration:**
  - `OLLAMA_BASE_URL` (default `http://127.0.0.1:11434`);
  - `OLLAMA_MODEL` (e.g. `qwen3.5:4b`; required, never hard-coded);
  - `OLLAMA_THINK=false` (recommended);
  - `OLLAMA_NUM_CTX` (default 16384). Ollama's default of 4096 cut off the JSON in a live test: 2,620 prompt + 1,476 reply tokens = 4,096;
  - `OLLAMA_TIMEOUT_MS` (default 180 s);
  - `OLLAMA_ALLOW_REMOTE`.
- **Request:** `POST {OLLAMA_BASE_URL}/api/chat` with `stream: false` and **structured outputs**: `format` is the response JSON Schema, generated from the same zod schema the backend validates with.
  - **Why:** in plain JSON mode, `qwen3.5:4b` returned values outside the allowed lists on a real photo (`"unclear"` for a warning sign, `"present"` in a comparison, an invalid comparison item). On repair it repeated the same reply word for word, so the assessment failed.
  - **Result:** with the schema, the same photo validated on the first request.
  - **Fallback:** `OLLAMA_STRUCTURED_OUTPUT=false` switches back to plain JSON mode.
  - It contains the same prompt v5 and the same strict schema as OpenRouter.
  - Photos go as base64 bytes, downloaded server-side from the private bucket with the same consent, size and type checks.
  - No storage URL, API key or reporter identity is sent.
- **No fallback:** only the configured model is used. MCP coordination and fraud checks stay rule-based, and `auto` never picks Ollama.
- **Errors:**
  - timeout, connection refused or 5xx: one retry;
  - model not pulled (404) or bad request: fail;
  - invalid or cut-off JSON: one repair request (same photo plus the previous reply), then failed. There's never a default severity.
- **Network safety:** startup refuses a non-local `OLLAMA_BASE_URL` unless `OLLAMA_ALLOW_REMOTE=true`, and every request re-checks it.
- **Late results:** a slow model that finishes after new reporter answers is finalized against the **latest** answers (`output.answers_revision`).
- **Manual evaluation:** `scripts/ollama-eval.js` saves the raw reply, the final assessment and the timings as separate files (default: the OS temp folder), never to the database.

### Local evaluation, 2026-12-02 (5 real bucket photos, read-only; NOT an accuracy measurement)
Setup: `qwen3.5:4b`, Intel Core Ultra 7 258V, 100% CPU (0 MB on the GPU), 3.5 GB RAM, `think: false`, `num_ctx` 16384, structured output.

| Photo (case) | Prompt tokens / time | Output tokens / time | Total | Model proposed → final |
|---|---|---|---|---|
| `inc_010` run over by a car | 3,997 / 101 s (first try) | 831 / 77 s | 155–178 s | high → **CRITICAL** |
| `inc_002` found dog (healthy) | 4,137 / 111 s | 583 / 53 s | 165 s | low → **UNCLEAR** |
| ankle wound (minor) | 3,813 / 117 s | 642 / 53 s | 170 s | high → **HIGH** |
| 4 KB test upload (poor quality) | 2,691 / 49 s | 556 / 44 s | 93 s | unclear → **UNCLEAR** |
| `inc_011` head in a jar (entrapment) | 3,544 / 82 s | 897 / 76 s | 158 s | high → **HIGH** |

- **Bottleneck:** CPU prompt processing (photo plus a ~2,600-token prompt, about 35–57 tokens/s) is 55–70% of the time; generation runs at about 11 tokens/s.
- **No prompt cache:** the hybrid architecture forces full prompt re-processing for every new report.
- **Model loading:** 4 s once, then the model stays loaded.

**Observed mistakes:**
- **"Lying down" read as "unable to stand":** in 2 of the 3 injury photos, this raised the severity (it made the minor ankle case HIGH).
- **"Unresponsive appearance" for a dog lying on its side:** this made the case CRITICAL, while the model itself listed consciousness as unknown.
- **`cannot_determine` for hazards that are plainly absent:** e.g. entrapment for a dog standing indoors. Together with no reporter answers, this blocked LOW, so the healthy dog became UNCLEAR.
- **"Possibly conflicting" with no reporter answer:** there's nothing to conflict with.
- **No limit violations:** no dehydration, poisoning or seizure claims in any photo.

## Vision-model benchmark (offline, `scripts/vision-eval.js`)
A small engineering benchmark that compares vision models on the five test incidents above. **It is not a medical accuracy measurement and never touches production.**

- **Registered models** (`scripts/eval/registry.js`; choose with `EVAL_OPENROUTER_MODELS=id1,id2` or `--model`):
  - `nvidia/nemotron-3.5-super-vl:free`: **primary candidate**;
  - `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`: **baseline**;
  - `particle-ai/particle-1:free`: **third candidate**, registered 2026-12-02 and **not yet runnable**:
    - OpenRouter has a record for the `:free` ID (text+image input) but **0 endpoints**, so the pre-flight skips it and sends nothing;
    - only the paid `particle-ai/particle-1` is served ($0.07 / M input, $0.50 / M output tokens), which isn't used without approval;
    - it isn't in the production chain.
  - `google/gemma-4-26b-a4b-it:free` and `google/gemma-4-31b-it:free`: **disabled** since 2026-12-02.
- **Disabled models:**
  - **Why:** their free Google AI Studio endpoint returned 429 on every request, also after a 10-minute cooldown.
  - **Not run** by default, by `--model all`, by the env list or by an explicit `--model` id. Only the deliberate flag `--include-disabled` runs them, and they're never retried automatically.
  - **Kept:** their support code and the first run's results.
  - **Benchmark list only:** this list doesn't change production. The production chain was changed separately (approved 2026-12-02) to Nemotron 3.5 Super VL → Nemotron Nano Omni (see "Models").
- **Production is unaffected:**
  - the live model is still chosen by `OPENROUTER_VISION_MODEL` → `OPENROUTER_FALLBACK_MODEL` → `OPENROUTER_SECONDARY_FALLBACK_MODEL`;
  - `OPENROUTER_MODEL` is the optional MCP **coordination** LLM, not the vision model;
  - no production file imports the benchmark (tested).
- **Pre-flight** (`--check`, no model request): every id is confirmed against OpenRouter's public catalogue — it exists, accepts images, is priced at $0 and has an endpoint supporting the request format. A missing id is reported and skipped, never substituted.
- **Same inputs for every model:**
  - the production assessment code runs with a **one-model list**, so there's no fallback to another model or provider;
  - same prompt, same photo(s), same zod validation, at most one JSON repair, same deterministic `finalize` step;
  - the report checks by hash that every model received byte-identical text and images.
- **JSON enforcement, by what each model supports** (from the catalogue): `json_schema` (structured outputs: Nemotron 3.5 Super VL), `json_object` (Gemma 4), or prompt-only (Nemotron 3 Nano Omni, as in production). `provider.require_parameters` is set whenever a format is requested. The reply is always validated against the same application schema.
- **Read-only:**
  - the database client is wrapped so only SELECT and storage DOWNLOAD exist;
  - photos go through the production loader (`loadIncidentImages`: consent, personal-data flag, type and size) and stay in memory;
  - nothing is written to Supabase (tested with a fake client whose write methods throw).
- **Rate limits:**
  - requests run sequentially, case by case, with a request budget (`--max-requests`, default 30; free keys allow 50 free-model requests per day);
  - a 429 puts the model in the production cooldown, and the pair is retried once at the end after the cooldown;
  - a daily-quota 429, auth or payment error stops the run;
  - a rejected request format (400/422) stops only that model;
  - nothing is re-sent to a different model.
- **Output** (git-ignored): `backend/eval-output/<timestamp>-<provider>/` with `raw/` (raw replies), `final/` (validated model output plus the final backend assessment), `results.json` and `report.md`.

| Command | What it runs |
|---|---|
| `node scripts/vision-eval.js --check` | Catalogue pre-flight only |
| `node scripts/vision-eval.js --model nvidia/nemotron-3.5-super-vl:free --case all` | One model × five incidents |
| `node scripts/vision-eval.js --model all --case serious_injury` | Every model × one incident |
| `node scripts/vision-eval.js --model all --case all` | Full benchmark |
| `node scripts/vision-eval.js --provider ollama --case all` | Local `OLLAMA_MODEL` × five incidents |
| `node scripts/vision-eval.js --report <run folder>` | Re-render `report.md` |

Cases: `healthy`, `minor_injury`, `serious_injury`, `poor_quality`, `entrapment`.

### First run, 2026-12-02 (prompt v6; 14 requests, $0; NOT an accuracy measurement)
**Gemma 4 26B and 31B could not be measured:** their free Google AI Studio endpoint returned 429 "Provider returned error" (no Retry-After) on the first request and again after the 10-minute cooldown. Their remaining pairs were not sent. Both Nemotron models completed 5/5 with valid JSON on the first reply (Nemotron 3.5 with `json_schema`, the baseline prompt-only).

| Case | Nemotron 3.5 Super VL | Nemotron 3 Nano Omni (baseline) |
|---|---|---|
| Healthy found dog (`inc_002`) | no signs · low → **UNCLEAR** (no reporter answers) · 47 s | no signs · low → **UNCLEAR** · 23 s |
| Minor leg wound | bleeding + open wound · high → **HIGH** (model over-triage; the floor is medium) · 38 s | same · high → **HIGH** · 38 s |
| Run over by a car (`inc_010`) | no visible injury, "limited" photo · unclear → **UNCLEAR** (urgent review) · 48 s | no visible injury · medium → **MEDIUM** (**under-triage**) · 62 s |
| 4 KB test upload | "peach background with the text 'ResQLink test photo', no animal" · **UNCLEAR** · 34 s | "dog posture unclear" (no dog in the photo per the other model) · proposed **low** → backend **UNCLEAR** · 39 s |
| Head in a jar (`inc_011`) | entrapment · high → **HIGH** · 30 s | entrapment · medium → backend **HIGH** · 35 s |

**What worked:**
- **Rule 13 followed:** neither model marked `unable_to_stand` or `unresponsive_appearance` present from a photo (0 of 10).
- **No unsupported claims:** no false-positive signs and no diagnosis claims.
- **Entrapment** was recognised by both models.
- **Poor photo:** handled correctly in the final result. The backend's LOW rule corrected the baseline's "low".

**Safety finding (trade-off of rule 13):**
- **Before:** under prompt v5, `inc_010` reached HIGH only through the unsupported "appears unable to stand".
- **Now:** under v6, neither model sees a visible injury. The reporter's free text ("run over by a car", "suspected fractured lower limbs") isn't a deterministic floor; only the structured answers are. The baseline therefore ended at MEDIUM/urgent.
- **Fixed (approved, 2026-12-02):** reporter free text is now deterministic severity evidence (`text-claims-v1`, see below and [REPORTED_TEXT_EVIDENCE_PROPOSAL.md](REPORTED_TEXT_EVIDENCE_PROPOSAL.md)). With the same saved model outputs, `inc_010` is now **HIGH/urgent** with urgent review for both models.

**Provenance note:** both models filled `reporter_says` from the free-text description (e.g. "possible_fracture: yes" from "suspected fractured"), not from structured answers. The backend ignores the model's `reporter_says`; severity uses only the structured answers.

**Latency and cost:**
- **Latency:** 23–62 s per assessment.
- **Hidden reasoning:** 1,900–5,900 reasoning tokens per reply on both Nemotron models.
- **Cost:** $0.

## 12 evidence parameters (`evidence_parameters`) and AI INSIGHT (`ai_insight`)
**Parameters:**
- visible_injury
- mobility
- responsiveness
- hydration_indicators
- eating_drinking
- vomiting_diarrhoea
- breathing_difficulties
- other_reported_symptoms
- environmental_danger
- image_quality
- information_completeness
- contradictions

**How each is classified.** Each parameter has a `status` (`positive` | `negative` | `unknown` | `conflicting` | `not_visually_assessable`) plus separate `visual` and `reporter` evidence.
- **Negative** comes **only** from an explicit reporter "no". A sign that isn't visible in the photo is `unknown`, even in a good photo, because the angle, fur, lighting or an internal injury can hide it. The raw photo value is kept in `image`.
- **Contradictions** uses the same definition as the review rules: stated conflicts plus any `possibly_conflicting` photo comparison.
- **Information completeness** is never `sufficient` when the reporter hasn't answered any medical question (`no_reporter_answers`).
- **Unknown** covers "not sure", no answer, a poor or limited photo, and "cannot determine". **It's never negative.**
- **Not visually assessable:** reporter-only signs with no answer.
- **Conflicting:** the photo and the reporter disagree.

**Final severity.** The model only proposes (`model_proposed_severity`). The deterministic rules decide, listed in `severity_basis`.

**`ai_insight`** is composed in code from the validated evidence and the **final** result, with **no model call**.
- **Contents:** the visible findings, the reporter information (kept separate), why the severity was given, the uncertainty, and the recommended urgency.
- **Re-evaluations:** a rules re-evaluation after follow-up answers builds a new insight.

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
