# Reporter free text as severity evidence (`text-claims-v1`)

Status: **implemented on 2026-12-02 with the recommended defaults** (approved). See "Decisions" below.
- **Code:** `backend/src/lib/reportedTextClaims.js`, applied in `finalizeAssessment` (step 2b, after the reporter-answer and photo floors).
- **Tests:** `backend/test/reported-text.test.js`.
- **Read-only preview:** `node scripts/text-claims-preview.js [--db --run <benchmark folder>]`.
- **Unchanged:** the prompt, the database schema (the claims live in the existing JSON output) and every existing photo or answer floor.

## The problem
- **Text has no deterministic effect:** severity floors come only from **structured answers** (`reported_symptoms`) and **photo signs**. The reporter's own words ("run over by a car", "suspected fractured lower limbs") reach the vision model, but nothing deterministic acts on them.
- **The structured answers are empty:** none of the 17 real incidents has a single structured answer. Free text is the only reporter evidence there is.
- **The gap is now visible:**
  - prompt v6 (correctly) stops models from claiming "unable to stand" from a photo of a dog lying down;
  - on 2026-12-02 the car-accident case `inc_010` therefore ended **MEDIUM/urgent with routine review** (Nemotron Nano Omni) or **UNCLEAR** (Nemotron 3.5);
  - before, it reached HIGH only through an unsupported photo claim.

## The approach: a third, clearly labelled kind of evidence
| Evidence | Where from | Example | How sure | Can it set a floor today? |
|---|---|---|---|---|
| Photo | Vision model, validated flags | `entrapment: present` | Seen, by an AI | Yes (code floors) |
| Reporter answer | Structured question | `possible_fracture: yes` | Explicit statement | Yes (code floors) |
| **Reporter text (new)** | Deterministic phrase rules over the report text | "run over by a car" | Reported, **not confirmed** | Proposed: yes, capped and always reviewed |

**Rules of the proposal:**
1. **Deterministic and auditable.**
   - A versioned phrase lexicon (regular expressions), no LLM: the same text always gives the same claims.
   - Every claim stores the field, the exact matched words, the character offsets, the sentence and the lexicon version.
   - The model's own reading of the text (its `reporter_says`) is **not** used; it varies by model.
2. **Never visual.** A text claim never sets or changes a photo sign and is never shown as "seen". AI INSIGHT would say, for example: *"The reporter wrote 'run over'; the photo does not confirm an injury."*
3. **Never lowers anything.** Text adds floors only. "No injuries" is recorded but can't remove a floor or make LOW possible.
4. **Capped at HIGH.** Text alone never makes a case CRITICAL. Life-threat phrases ("not moving", "bleeding a lot") give HIGH with urgency *immediate*, and a person confirms.
5. **Always reviewed.** Every text-derived floor puts the case in the **urgent** review queue, with the reason "reporter text (not visually confirmed): '…'".
6. **Structured answers win.** If the reporter later answers the matching question (e.g. "Can it stand?" → yes), the answer replaces the text claim and the disagreement is recorded for review. **Events** ("run over", "fell from a height") have no question that can undo them: a vehicle strike needs a check even if the dog can stand.
7. **Modifiers are recorded, not guessed away:**
   - **Negated** ("not bleeding"), **near miss** ("almost hit by a car") or **past** ("hit last year, healed") → recorded, no floor (past events ask "Is this a current problem?").
   - **Hedged** ("suspected", "maybe", "?") → the floor still applies, marked "reporter is unsure". A suspicion is exactly why someone should check.

## Rules (lexicon `text-claims-v1`)
| Rule | Typical phrases | Matching structured answer | Floor from text |
|---|---|---|---|
| vehicle_strike (event) | run/ran over, hit by a car/bike/auto/bus, bike accident | none | HIGH / urgent |
| fall_from_height (event) | fell from the terrace / building / balcony / third floor | none | HIGH / urgent |
| unspecified_accident (event) | "met with an accident" with no vehicle or fall in the sentence | none | none; follow-up "Was it hit by a vehicle or did it fall?" |
| unresponsive | not moving, not responding, unconscious, collapsed | `unresponsive = yes` (CRITICAL) | **HIGH / immediate** (capped) |
| heavy_bleeding | bleeding a lot, heavy / profuse bleeding, pool of blood | none (photo sign is CRITICAL) | **HIGH / immediate** (capped) |
| cannot_stand | can't stand / get up / walk, dragging hind legs, paralysed | `can_stand_independently = no` | HIGH / urgent |
| suspected_fracture | fracture(d), broken leg/bone, leg dangling | `possible_fracture = yes` | HIGH / urgent |
| breathing_difficulty | difficulty breathing, gasping, laboured breathing | `difficulty_breathing = yes` | HIGH / urgent |
| trapped | stuck in / trapped in / entangled, head stuck, fell into a drain | `trapped = yes` | HIGH / urgent |
| seizure | seizure(s), having fits, convulsions | `seizures = yes` | HIGH / urgent |
| poisoning | poison(ed), ate rat kill / pesticide | `poisoning_suspected = yes` | HIGH / urgent |
| bleeding | bleeding, blood | `visible_bleeding = yes` | MEDIUM / urgent |
| limping | limping, not putting weight, can't walk properly | `difficulty_walking = yes` | MEDIUM / urgent |
| wound | wound, injured, swelling, lesion, burn, maggots | `wounds_bleeding_swelling_discharge = yes` | mild (only LOW → MEDIUM) |
| prolonged_immobility | lying there for 4 days, hasn't moved since | none | none; follow-up "Can it stand up independently?" |

Each text floor equals the floor its structured twin already has, except for the cap.

## Example cases for review
The tables come from `node scripts/text-claims-preview.js --db --run eval-output/2026-12-01T22-35-58-openrouter` (read-only).

### Curated sentences (written for review, not real reports)
| # | Reporter text | Claims found | Floor it would add | Follow-up / notes |
|---|---|---|---|---|
| 1 | Dog was hit by a bike near the signal and is lying on the road. | vehicle_strike: "hit by a bike" | HIGH/urgent | — |
| 2 | Suspected fractured lower limbs after being run over by a car. | vehicle_strike: "run over" (hedged); suspected_fracture: "fractured" (hedged) | HIGH/urgent | — |
| 3 | The dog was almost hit by a car, it ran away and looks fine. | vehicle_strike: "hit by a car" (near miss) | none | recorded only: near miss |
| 4 | Hit by a car last year, the leg healed; now it just needs food. | vehicle_strike (past) | none | "Is this a current problem or an old one?" |
| 5 | Not bleeding, but it can't put weight on the back leg. | bleeding (negated); limping: "can't put weight" | MEDIUM/urgent | bleeding recorded only: negated |
| 6 | Puppy is not moving and not responding since morning. | unresponsive: "not moving", "not responding" | HIGH/**immediate** (capped from critical) | — |
| 7 | Maybe a fracture? The paw looks swollen. | suspected_fracture (hedged); wound: "swollen" | HIGH/urgent | — |
| 8 | Dog sleeping in the car park near the bus stop. | — | none | — |
| 9 | Cow stuck in an open drain since morning. | trapped: "stuck in" | HIGH/urgent | — |
| 10 | Bleeding a lot from the head after a bike accident. | vehicle_strike: "bike accident"; heavy_bleeding: "Bleeding a lot" | HIGH/**immediate** | — |
| 11 | No injuries, just lost and hungry. | wound (negated) | none | — |
| 12 | Dog met with an accident near Silk Board, unable to get up. | unspecified_accident; cannot_stand: "unable to get up" | HIGH/urgent | "Was it hit by a vehicle or did it fall?" |
| 13 | Fell from the third floor terrace, crying in pain. | fall_from_height | HIGH/urgent | — |
| 14 | Dogs were fighting; one is limping and bleeding a little. | bleeding; limping | MEDIUM/urgent | — |
| 15 | The dog had fits twice today. | seizure: "had fits" | HIGH/urgent | — |
| 16 | He ate rat poison an hour ago and is vomiting. | poisoning: "poison" | HIGH/urgent | — |
| 17 | Old wound on the back with maggots. | wound, maggots (both marked past) | none | **limitation:** "old" applies to the whole sentence |
| 18 | Gaadi ne takkar maari, kutta uth nahi pa raha. | — | none | **limitation:** Hindi / Kannada not covered |

### Real incidents (read-only; only matched words shown)
| Incident | Claims found | Floor it would add |
|---|---|---|
| `inc_010` | vehicle_strike "run over" / "ran over"; suspected_fracture "fractured" (hedged) | HIGH/urgent |
| `inc_011` | trapped "trapped in", "stuck inside" | HIGH/urgent |
| minor leg wound (benchmark case) | bleeding "bleeding"; limping "Limping" | MEDIUM/urgent |
| 4 KB test upload (integration test) | limping "limping" | MEDIUM/urgent |
| `4f2ce846` (no key) | limping "Limping"; wound "swelling", "injured" | MEDIUM/urgent |
| `cd9b827e` (no key) | limping "limping" | MEDIUM/urgent |
| `inc_001` | prolonged_immobility "lying at location for 4 days" | none; follow-up "Can it stand up independently?" |
| `inc_012` | wound "lesion" | mild only |
| `inc_008` | wound "Wound"; a second "wound" marked past ("recovered distemper") | mild only |
| 8 others (`inc_002` … `inc_013`) | none | none |

No false positives were found in these 17 reports, but 17 is far too few to estimate precision.

### Benchmark results: before vs after `text-claims-v1`
The saved 2026-12-02 model outputs were re-finalized with the implemented rules; no new model calls. The result matches the proposal exactly.

| Case | Model | Before | After |
|---|---|---|---|
| `inc_010` run over by a car | Nemotron 3.5 Super VL | UNCLEAR / uncertain | **HIGH / urgent** (urgent review) |
| `inc_010` run over by a car | Nemotron 3 Nano Omni | MEDIUM / urgent, routine review | **HIGH / urgent** (urgent review) |
| 4 KB test upload ("limping") | both models | UNCLEAR / uncertain | **MEDIUM / urgent** (urgent review) |
| healthy, minor wound, entrapment | both models | unchanged | unchanged |

## What is shown and stored
- **`output.reported_text_claims`:** one entry per claim. It sits in the existing JSON output, so **no migration** is needed. Each entry has:
  - `rule`, `label`, `kind` and `field`;
  - `start` and `end` (character offsets), `matched`, `sentence`;
  - the flags `negated`, `near_miss`, `hedged` and `historical`;
  - `status` (`active | confirmed_by_answer | contradicted_by_answer | negated | near_miss | past`) and `version`.
- **More output fields:** `output.text_claims_version` and `output.text_follow_ups` (questions for the reviewer, e.g. "Was the animal hit by a vehicle or did it fall?"). Prolonged immobility adds the structured question `can_stand_independently` to `follow_up_questions` when it hasn't been answered.
- **`severity_basis`:** every entry now has a `source` — `reporter_answer`, `photo` or `reporter_text`.
- **Review:**
  - a text floor adds the urgent review reason "severity raised by the report text (not visually confirmed)";
  - any active claim adds the routine reason "concern described in the report text";
  - an active claim also counts as condition information.
- **AI INSIGHT:**
  - adds *"From the report text (the reporter's account, not confirmed by the photo): …"*;
  - the "why" names the text rule;
  - when the severity rests only on text, it adds *"this severity rests on the reporter's description, which the photo does not confirm; confirm on site"*;
  - `ai_insight.reported_text` lists the labels.
- **AI INSIGHT wording fixes (2026-12-02):**
  - a text claim whose matching photo sign is present is described as "consistent with the photo", with the reason "reporter text (also seen in the photo)"; the claim gets `photo_consistent: true`;
  - answers that report no concern say "The reporter's answers report no definite concern" instead of "has not answered";
  - a text-vs-answer contradiction is named as such ("the report text and the reporter's answers disagree"), not as a photo disagreement.
- **Rescuer summary:** adds *"The report text mentions … (reporter's account, not confirmed by the photo)."*
- **Evidence parameters:** the five states are unchanged. Each symptom parameter gains `reporter_text`:
  - `positive` / `contradicted_by_answer` / `not_reported`;
  - with `basis: "reporter_text_unconfirmed"` when the text is the only positive source;
  - a contradicted claim makes the parameter `conflicting`;
  - text never creates `negative`.
- **API view:** `reported_text_claims` and `text_follow_ups` (null for older rows).
- **Re-evaluation:** the rules-only re-evaluation after reporter answers runs the same extraction with no model call, so an answer that contradicts a text claim takes effect at once.
- **Order:** text floors are applied **after** the answer and photo floors (weakest evidence last). When the photo already shows the sign, the adjustment cites the photo, and the text appears only in `severity_basis`.

## Risks and limits
- **False positives:**
  - Location phrases can match (tested example: "near the bike accident spot"), and reporters can exaggerate.
  - **Mitigations:** the cap at HIGH, mandatory urgent review, the stored matched words, and the existing fraud-risk signals.
- **False negatives:**
  - Typos, other languages (Kannada, Hindi or romanised text) and indirect wording ("doesn't seem able to stand").
  - **Effect:** those reports behave exactly as today, so nothing gets worse.
- **Coarse modifiers:** negation, hedging and past markers work on a sentence or clause; example 17 shows the cost.
- **Not medical advice:** the floors mirror the existing structured-answer floors. Items such as maggot wounds, burns or animal attacks need a veterinarian's view before they get floors.

## Decisions (approved 2026-12-02: the recommended defaults)
1. **Cap:** text-only claims stay at **HIGH**. "Not moving" and "bleeding a lot" give HIGH with *immediate* urgency; the structured answer "unresponsive = yes" still gives CRITICAL.
2. **Hedged claims** ("maybe a fracture?") apply the floor, marked "reporter is unsure".
3. **"Met with an accident"** with no vehicle word asks the follow-up question only, with no floor.
4. **A text floor replaces UNCLEAR,** as structured answers do.
5. **English only** in v1. Other languages produce no claims, so nothing changes for them.
6. **No floors** for maggots, burns or animal attacks (mild only) until a vet reviews them. Prolonged immobility asks "Can it stand up independently?".

## Changes to existing behaviour and tests
- **Three existing tests now use neutral report text** so they still test what they were written for: a poor photo with no other evidence, a genuinely low report, and the redflags jar case. Their shared fixture text "cannot get up" now (correctly) counts as evidence.
- **One test was updated:** test 2 now expects HIGH, because "cannot get up" is the text twin of the answer "cannot stand".
- **Benchmark scoring:**
  - "poor photo handled" now judges the model: poor/limited quality, no signs claimed, not LOW;
  - the poor-quality case accepts MEDIUM (the reporter wrote "limping").

## Lexicon changes
Every change bumps `TEXT_CLAIMS_VERSION` and adds positive and negative examples to `test/reported-text.test.js`.
- `text-claims-v1` (2026-12-02): the first version, the rules above.
