// Concurrency of answer submissions, review-field consistency, poisoning and seizure evidence provenance.
// No database, no network, no AI calls. The fake store enforces the same revision check (compare-and-swap) as the DB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { finalizeAssessment, reviewFieldViolations, seizureEvidence, poisoningEvidence } = await import('../src/agent/vision/finalize.js');
const { VISUAL_FLAG_KEYS } = await import('../src/agent/vision/schema.js');
const { toPublicIncident } = await import('../src/services/incidents.js');
const rq = await import('../src/services/reporterQuestions.js');

const ID = '3f1c2b9e-1d4a-4c7e-9a2b-5e6f7a8b9c0d';
const IMG = [{ media_id: 'm1', mime: 'image/jpeg', bytes: 1, dataUrl: 'data:,' }];
const NO_FLAGS = Object.fromEntries(VISUAL_FLAG_KEYS.map((k) => [k, 'not_visible']));
const HEALTHY = {
  eating_normally: 'yes', drinking_normally: 'yes', can_stand_independently: 'yes', walks_normally_once_standing: 'yes',
  weak_or_lethargic: 'no', vomiting_or_diarrhoea: 'no', coughing_or_breathing_difficulty: 'no', wounds_bleeding_swelling_discharge: 'no',
  seizures: 'no', seen_consuming_poison: 'no', poisoning_suspected: 'no',
};
const MODEL = (over = {}) => ({
  animal_type: 'Dog', animal_count: 1, image_observations: [{ observation: 'A dog lying on a pavement', basis: 'clearly_visible', image_index: 1 }],
  image_quality: 'good', visual_red_flags: { ...NO_FLAGS }, evidence_comparison: [], evidence_conflicts: [], unknown_information: [],
  incident_summary: 'm', severity: 'low', urgency_level: 'routine', urgency_reason: 'r', medical_attention: 'no',
  confidence_score: 0.9, recommended_assistance: [], missing_information: [], requires_human_review: false, ...over,
});
const INC = (answers, over = {}) => ({ id: 'i1', category: 'medical_attention', species: 'Dog', animal_count: 1, description: 'Dog near the market.', medical_attention_required: 'Unsure', reported_symptoms: answers, area_locality: 'Begur', latitude: 12.9, longitude: 77.6, rescue_status: 'Reported', ...over });
const run = (answers, modelOver = {}, incOver = {}, images = IMG) => finalizeAssessment(MODEL(modelOver), INC(answers, incOver), { images, modelId: 'm:free' });

// ---------------------------------------------------------------------------
// Fake store with compare-and-swap + a barrier to force a real interleaving
// ---------------------------------------------------------------------------
function concurrentHarness(initial = {}, { barrier = true } = {}) {
  const store = { answers: structuredClone(initial), derived: [], writes: 0 };
  let readers = barrier ? 0 : 2;
  let release;
  const bothRead = new Promise((r) => { release = r; });
  const aiOutput = run({});
  rq.setQuestionDepsForTests({
    repo: {
      // The first two reads of the incident wait for each other, so both requests prepare from the SAME revision.
      incident: async () => {
        const snapshot = { ...INC(structuredClone(store.answers)), reporter_id: 'u1' };
        if (readers < 2) { readers += 1; if (readers === 2) release(); await bothRead; }
        return snapshot;
      },
      latestAssessment: async () => ({ id: 'a1', status: 'completed', model: 'm:free', output: aiOutput }),
      latestCompleted: async () => ({ id: 'a1', status: 'completed', model: 'm:free', output: aiOutput }),
      saveAnswersIfRevision: async (id, expectedRev, patch) => {
        const cur = Number.isInteger(store.answers._rev) ? store.answers._rev : 0;
        if (cur !== expectedRev) return false;
        store.answers = patch.reported_symptoms;
        store.writes += 1;
        return true;
      },
      insertDerived: async (row) => { store.derived.push(row); return `d${store.derived.length}`; },
    },
    audit: async () => {}, queueAssessment: async () => ({ status: 'pending' }), afterAssessment: async () => {},
  });
  return store;
}
const REPORTER = { userId: 'u1', role: 'user' };
const RESCUER = { userId: 'r1', role: 'rescuer', isVerifiedRescuer: true };
const ADMIN = { userId: 'adm', role: 'admin' };

test('CONCURRENT conflicting submissions: one wins, the other gets 409, neither answer is silently lost', async () => {
  const store = concurrentHarness({ drinking_normally: 'yes' });
  const [a, b] = await Promise.allSettled([
    rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'no' } }),
    rq.submitAnswers(RESCUER, ID, { answers: { eating_normally: 'yes' } }),
  ]);
  const ok = [a, b].filter((x) => x.status === 'fulfilled');
  const failed = [a, b].filter((x) => x.status === 'rejected');
  assert.equal(ok.length, 1);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].reason.status, 409);
  assert.deepEqual(failed[0].reason.details.conflicting_keys, ['eating_normally']);
  // The stored answer is exactly the winner's; the loser was told the current value instead of overwriting it.
  const winnerValue = ok[0].value === undefined ? null : store.answers.eating_normally;
  assert.ok(['yes', 'no'].includes(winnerValue));
  assert.equal(failed[0].reason.details.current_answers.eating_normally, winnerValue);
  assert.equal(store.answers.drinking_normally, 'yes', 'unrelated answer untouched');
  assert.equal(store.answers._rev, 1);
  assert.equal(store.writes, 1);
});

test('CONCURRENT identical submissions: idempotent — one write, one re-evaluation, both succeed', async () => {
  const store = concurrentHarness({});
  const [a, b] = await Promise.all([
    rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes', welfare_status: 'lost' } }),
    rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes', welfare_status: 'lost' } }),
  ]);
  assert.deepEqual([a.changed.length + b.changed.length, store.writes, store.derived.length, store.answers._rev], [2, 1, 1, 1]);
});

test('CONCURRENT non-overlapping submissions: both applied (automatic re-read), nothing lost', async () => {
  const store = concurrentHarness({});
  await Promise.all([
    rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes' } }),
    rq.submitAnswers(RESCUER, ID, { answers: { drinking_normally: 'no' } }),
  ]);
  assert.deepEqual([store.answers.eating_normally, store.answers.drinking_normally, store.answers._rev, store.writes], ['yes', 'no', 2, 2]);
});

test('CONCURRENT corrections by two staff members: the second conflicting correction is rejected; history keeps only applied ones', async () => {
  const store = concurrentHarness({ eating_normally: 'no' });
  const results = await Promise.allSettled([
    rq.submitAnswers(RESCUER, ID, { answers: { eating_normally: 'yes' } }),
    rq.submitAnswers(ADMIN, ID, { answers: { eating_normally: 'unsure' } }), // "not sure" never replaces a definite answer
  ]);
  assert.ok(results.every((x) => x.status === 'fulfilled'));
  assert.equal(store.answers.eating_normally, 'yes');
  assert.deepEqual(store.answers._corrections.map((c) => [c.key, c.from, c.to, c.by]), [['eating_normally', 'no', 'yes', 'r1']]);
});

test('stale expected_revision → 409 with the current answers; matching revision → accepted', async () => {
  const store = concurrentHarness({ eating_normally: 'no', _rev: 3 });
  store.answers._rev = 3;
  rq.setQuestionDepsForTests({ repo: { ...{}, incident: async () => ({ ...INC(structuredClone(store.answers)), reporter_id: 'u1' }), latestCompleted: async () => null, latestAssessment: async () => null, saveAnswersIfRevision: async (id, rev, patch) => { if ((store.answers._rev ?? 0) !== rev) return false; store.answers = patch.reported_symptoms; return true; }, insertDerived: async () => 'x' } });
  await assert.rejects(rq.submitAnswers(REPORTER, ID, { answers: { drinking_normally: 'yes' }, expected_revision: 2 }), (e) => e.status === 409 && e.details.current_revision === 3);
  const ok = await rq.submitAnswers(REPORTER, ID, { answers: { drinking_normally: 'yes' }, expected_revision: 3 });
  assert.equal(ok.answers_revision, 4);
});

test('bookkeeping keys (_rev, _corrections) are never exposed: questions API and public incident view strip them', async () => {
  const stored = { eating_normally: 'no', _rev: 2, _corrections: [{ key: 'eating_normally', from: 'yes', to: 'no', by: 'secret-user' }] };
  rq.setQuestionDepsForTests({ repo: { incident: async () => ({ ...INC(stored), reporter_id: 'u1' }), latestAssessment: async () => null } });
  const q = await rq.getNextQuestions(REPORTER, ID);
  assert.deepEqual([q.answers, q.answers_revision], [{ eating_normally: 'no' }, 2]);
  const own = toPublicIncident({ ...INC(stored), reporter_id: 'u1' }, REPORTER);
  assert.deepEqual(own.reported_symptoms, { eating_normally: 'no' });
  assert.ok(!JSON.stringify(own).includes('secret-user'));
  const op = toPublicIncident({ ...INC(stored), reporter_id: 'u1' }, RESCUER);
  assert.deepEqual(op.reported_symptoms, { eating_normally: 'no' });
});

test('PUBLIC incident view (anonymous / other users) contains no reporter answers at all', () => {
  const stored = { eating_normally: 'no', other_symptoms: 'my number is 98xxxxxx', poison_substance: 'rat poison', vet_confirmed_poisoning: 'yes', _rev: 2, _corrections: [{ by: 'secret-user' }] };
  for (const viewer of [null, { userId: 'someone-else', role: 'user' }]) {
    const pub = toPublicIncident({ ...INC(stored), reporter_id: 'u1' }, viewer);
    assert.equal('reported_symptoms' in pub, false);
    const s = JSON.stringify(pub);
    for (const leak of ['98xxxxxx', 'rat poison', 'vet_confirmed', '_rev', '_corrections', 'secret-user', 'u1']) assert.ok(!s.includes(leak), leak);
  }
  // Older incidents without reported_symptoms still render for every audience.
  for (const viewer of [null, REPORTER, ADMIN]) assert.doesNotThrow(() => toPublicIncident({ ...INC(undefined), reporter_id: 'u1' }, viewer));
  assert.deepEqual(toPublicIncident({ ...INC(null), reporter_id: 'u1' }, REPORTER).reported_symptoms, {});
});

test('expected_revision is strict even in a race: a newer non-conflicting revision → 409, never auto-merged', async () => {
  const store = concurrentHarness({});
  const [a, b] = await Promise.allSettled([
    rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes' }, expected_revision: 0 }),
    rq.submitAnswers(RESCUER, ID, { answers: { drinking_normally: 'no' }, expected_revision: 0 }),
  ]);
  const statuses = [a, b].map((x) => (x.status === 'fulfilled' ? 200 : x.reason.status)).sort();
  assert.deepEqual(statuses, [200, 409]);
  assert.equal(store.writes, 1);
  assert.equal(store.answers._rev, 1);
});

test('answer save writes ONLY reported_symptoms (no stale completeness overwrite); a failed conflict writes nothing and re-evaluates nothing', async () => {
  const patches = [];
  const derived = [];
  let answers = { eating_normally: 'no', _rev: 1 };
  rq.setQuestionDepsForTests({
    repo: {
      incident: async () => ({ ...INC(structuredClone(answers)), reporter_id: 'u1' }),
      latestAssessment: async () => null,
      latestCompleted: async () => ({ id: 'a1', status: 'completed', model: 'm:free', output: run({}) }),
      saveAnswersIfRevision: async (id, rev, patch) => {
        patches.push(patch);
        if (rev !== 1) return false;
        // Simulate another rescuer's correction landing first: our CAS fails and the re-read shows a clash.
        answers = { eating_normally: 'yes', _rev: 2 };
        return false;
      },
      insertDerived: async (row) => { derived.push(row); return 'd'; },
    },
    audit: async () => { throw new Error('audit must not run on a conflict'); },
    afterAssessment: async () => { throw new Error('no reassessment on a conflict'); },
  });
  await assert.rejects(rq.submitAnswers(ADMIN, ID, { answers: { eating_normally: 'unsure', drinking_normally: 'yes' } }), (e) => e.status === 409 && e.details.conflicting_keys.includes('eating_normally'));
  assert.deepEqual(Object.keys(patches[0]), ['reported_symptoms']);
  assert.equal(derived.length, 0);
});

test('an older re-evaluation is skipped when a newer answer revision already exists (no out-of-order reassessment)', async () => {
  const derived = [];
  let answers = { _rev: 0 };
  rq.setQuestionDepsForTests({
    repo: {
      incident: async () => ({ ...INC(structuredClone(answers)), reporter_id: 'u1' }),
      latestAssessment: async () => null,
      latestCompleted: async () => ({ id: 'a1', status: 'completed', model: 'm:free', output: run({}) }),
      saveAnswersIfRevision: async (id, rev, patch) => {
        answers = patch.reported_symptoms;
        // Another writer saves revision 2 (on top of ours) right after our write.
        answers = { ...answers, drinking_normally: 'no', _rev: 2 };
        return true;
      },
      insertDerived: async (row) => { derived.push(row); return 'd'; },
    },
    audit: async () => {}, queueAssessment: async () => ({ status: 'pending' }), afterAssessment: async () => {},
  });
  const r = await rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'yes' } });
  assert.deepEqual([r.reevaluation.mode, r.reevaluation.answers_revision, r.reevaluation.latest_revision, derived.length], ['superseded', 1, 2, 0]);
});

test('a normal re-evaluation records the answers revision it was computed from', async () => {
  const store = concurrentHarness({}, { barrier: false });
  await rq.submitAnswers(REPORTER, ID, { answers: { eating_normally: 'no' } });
  assert.equal(store.derived[0].output.answers_revision, 1);
});

test('answers endpoint accepts expected_revision but still rejects unknown top-level fields', () => {
  assert.equal(rq.answersSchema.safeParse({ answers: { eating_normally: 'yes' }, expected_revision: 0 }).success, true);
  assert.equal(rq.answersSchema.safeParse({ answers: { eating_normally: 'yes' }, _rev: 5 }).success, false);
  assert.equal(rq.answersSchema.safeParse({ answers: { _rev: 5 } }).success, false, 'clients can never write bookkeeping keys');
});

// ---------------------------------------------------------------------------
// Review-field consistency
// ---------------------------------------------------------------------------
const fields = (r) => ({ medical_severity: r.medical_severity, medical_emergency: r.medical_emergency, requires_human_review: r.requires_human_review, review_queue: r.review_queue });

test('MEDIUM → medium / emergency false / review true / routine', () => {
  assert.deepEqual(fields(run({ ...HEALTHY, eating_normally: 'no' })), { medical_severity: 'medium', medical_emergency: false, requires_human_review: true, review_queue: 'routine' });
});

test('CRITICAL → critical / emergency true / review true / urgent', () => {
  assert.deepEqual(fields(run({ ...HEALTHY, unresponsive: 'yes' })), { medical_severity: 'critical', medical_emergency: true, requires_human_review: true, review_queue: 'urgent' });
});

test('LOW well-documented healthy → low / emergency false / review false / none', () => {
  assert.deepEqual(fields(run(HEALTHY)), { medical_severity: 'low', medical_emergency: false, requires_human_review: false, review_queue: 'none' });
});

test('the four review fields can never contradict each other (exhaustive sweep over answers × visual flags × model outputs)', () => {
  const answerSets = [{}, HEALTHY, { ...HEALTHY, eating_normally: 'no' }, { weak_or_lethargic: 'yes' }, { ...HEALTHY, can_stand_independently: 'no' },
    { ...HEALTHY, poisoning_suspected: 'yes' }, { ...HEALTHY, seizures: 'yes', seizure_ongoing: 'yes' }, { ...HEALTHY, environmental_danger: 'yes' },
    { ...HEALTHY, walks_normally_once_standing: 'no' }, { ...HEALTHY, trapped: 'no' }, Object.fromEntries(Object.keys(HEALTHY).map((k) => [k, 'unsure']))];
  const flagSets = [NO_FLAGS, { ...NO_FLAGS, entrapment: 'present' }, { ...NO_FLAGS, open_wound: 'present' }, { ...NO_FLAGS, heavy_bleeding: 'present', visible_bleeding: 'present' }, { ...NO_FLAGS, unable_to_stand: 'cannot_determine' }];
  const models = [['low', 'routine', 0.95], ['medium', 'routine', 0.8], ['high', 'urgent', 0.9], ['unclear', 'uncertain', 0.3], ['critical', 'immediate', 0.99], ['low', 'routine', 0.4]];
  let n = 0;
  for (const ans of answerSets) for (const flags of flagSets) for (const [sev, urg, conf] of models) for (const images of [IMG, []]) for (const quality of ['good', 'poor']) {
    const r = finalizeAssessment(MODEL({ severity: sev, urgency_level: urg, confidence_score: conf, visual_red_flags: flags, image_quality: quality }), INC(ans), { images, modelId: 'm' });
    assert.deepEqual(reviewFieldViolations(r), [], JSON.stringify({ ans, sev, urg, conf, quality, images: images.length }));
    n += 1;
  }
  assert.equal(n, 11 * 5 * 6 * 2 * 2);
});

test('no API consumer treats requires_human_review as an emergency (frontend and backend services checked)', () => {
  const files = ['../../incident-map/src/incidents/IncidentDetail.jsx', '../../incident-map/src/incidents/IncidentList.jsx', '../src/services/alerts.js', '../src/services/triage.js', '../src/agent/workflow.js'];
  for (const f of files) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!/requires_human_review[^\n]*(emergency|critical|immediate)/i.test(src), f);
  }
});

// ---------------------------------------------------------------------------
// Poisoning evidence
// ---------------------------------------------------------------------------
test('WITNESSED potential toxic ingestion → high/urgent, evidence "witnessed_ingestion" from the reporter', () => {
  const r = run({ ...HEALTHY, seen_consuming_poison: 'yes', poison_substance: 'chocolate' });
  assert.deepEqual([r.severity, r.urgency_level, r.review_queue], ['high', 'urgent', 'urgent']);
  assert.equal(r.poisoning_evidence.status, 'witnessed_ingestion');
  assert.deepEqual(r.poisoning_evidence.claims.map((c) => [c.source, c.strength]), [['reporter', 'witnessed']]);
  assert.equal(r.poisoning_evidence.visually_detected, false);
  assert.ok(r.review_reasons.includes('witnessed potential toxic ingestion'));
});

test('SUSPECTED poisoning without witnessed ingestion → high/urgent, evidence "suspected" (weaker), never visual', () => {
  const r = run({ ...HEALTHY, poisoning_suspected: 'yes' });
  assert.deepEqual([r.severity, r.urgency_level], ['high', 'urgent']);
  assert.equal(r.poisoning_evidence.status, 'suspected');
  assert.deepEqual(r.poisoning_evidence.claims.map((c) => c.strength), ['suspicion']);
  assert.ok(r.review_reasons.includes('suspected poisoning'));
  assert.ok(Object.values(r.visual_red_flags).every((v) => v !== 'present'));
});

test('VETERINARIAN-confirmed poisoning (relayed by the reporter) → strongest evidence, source kept as relayed', () => {
  const r = run({ ...HEALTHY, poisoning_suspected: 'yes', vet_confirmed_poisoning: 'yes', examined_by_vet: 'yes' });
  assert.equal(r.poisoning_evidence.status, 'vet_confirmed');
  const vet = r.poisoning_evidence.claims.find((c) => c.strength === 'confirmed');
  assert.equal(vet.source, 'reporter_relayed_veterinarian');
  assert.deepEqual([r.severity, r.urgency_level], ['high', 'urgent']);
  assert.ok(r.review_reasons.includes('veterinarian-confirmed poisoning (relayed)'));
  // A vet "confirmation" with no poisoning claim at all is ignored (nothing to confirm).
  assert.equal(poisoningEvidence({ vet_confirmed_poisoning: 'yes' }).status, 'none');
});

test('poisoning + collapse → critical override', () => {
  for (const ans of [{ seen_consuming_poison: 'yes' }, { poisoning_suspected: 'yes' }, { poisoning_suspected: 'yes', vet_confirmed_poisoning: 'yes' }]) {
    assert.equal(run({ ...HEALTHY, ...ans, unresponsive: 'yes' }).severity, 'critical');
  }
});

// ---------------------------------------------------------------------------
// Seizure evidence
// ---------------------------------------------------------------------------
const S = (extra) => ({ ...HEALTHY, seizures: 'yes', ...extra });

test('ONGOING seizure → critical/immediate, evidence "ongoing" (reporter)', () => {
  const r = run(S({ seizure_ongoing: 'yes' }));
  assert.deepEqual([r.severity, r.urgency_level, r.seizure_evidence.status, r.seizure_evidence.source], ['critical', 'immediate', 'ongoing', 'reporter']);
});

test('PREVIOUS single seizure with recovery → high/urgent (still urgent vet assessment)', () => {
  const r = run(S({ seizure_ongoing: 'no', multiple_seizures: 'no', recovered_after_seizure: 'yes' }));
  assert.deepEqual([r.severity, r.urgency_level, r.seizure_evidence.status, r.review_queue], ['high', 'urgent', 'single_with_recovery', 'urgent']);
});

test('REPEATED seizures without recovery → critical; with recovery → high', () => {
  const without = run(S({ seizure_ongoing: 'no', multiple_seizures: 'yes', recovered_between_seizures: 'no' }));
  assert.deepEqual([without.severity, without.seizure_evidence.status], ['critical', 'repeated_without_recovery']);
  const withRec = run(S({ seizure_ongoing: 'no', multiple_seizures: 'yes', recovered_between_seizures: 'yes' }));
  assert.deepEqual([withRec.severity, withRec.seizure_evidence.status], ['high', 'repeated_with_recovery']);
});

test('UNKNOWN recovery status → high + the right follow-up question (never assumed recovered)', () => {
  const rep = run(S({ seizure_ongoing: 'no', multiple_seizures: 'yes' }));
  assert.deepEqual([rep.severity, rep.seizure_evidence.status, rep.follow_up_questions], ['high', 'repeated_recovery_unknown', ['recovered_between_seizures']]);
  const single = run(S({ seizure_ongoing: 'no', multiple_seizures: 'no' }));
  assert.deepEqual([single.severity, single.seizure_evidence.status, single.follow_up_questions], ['high', 'single_recovery_unknown', ['recovered_after_seizure']]);
  const details = run(S({}));
  assert.deepEqual([details.seizure_evidence.status, details.follow_up_questions], ['details_unknown', ['seizure_ongoing', 'multiple_seizures']]);
  // A single seizure WITHOUT returning to normal is treated like an unrecovered episode: critical.
  assert.equal(seizureEvidence(S({ seizure_ongoing: 'no', multiple_seizures: 'no', recovered_after_seizure: 'no' })).status, 'single_without_recovery');
  assert.equal(run(S({ seizure_ongoing: 'no', multiple_seizures: 'no', recovered_after_seizure: 'no' })).severity, 'critical');
});

test('the AI cannot claim seizures (or poisoning) were detected from an image', () => {
  const r = run(S({ seizure_ongoing: 'no', multiple_seizures: 'no', recovered_after_seizure: 'yes' }), {
    image_observations: [{ observation: 'The dog appears to be having a seizure', basis: 'apparent', image_index: 1 }, { observation: 'Dog lying on its side', basis: 'clearly_visible', image_index: 1 }],
    evidence_comparison: [{ item: 'seizures', reporter_says: 'yes', image_shows: 'consistent', note: 'convulsing' }, { item: 'poisoning_suspected', reporter_says: 'no', image_shows: 'possibly_conflicting', note: 'x' }],
  });
  assert.deepEqual(r.image_observations.map((o) => o.observation), ['Dog lying on its side']);
  assert.deepEqual(r.evidence_comparison.map((c) => c.image_shows), ['cannot_determine', 'cannot_determine']);
  assert.ok(r.safety_adjustments.some((s) => /cannot be seen in a photo/.test(s)));
  assert.equal(r.seizure_evidence.visually_detected, false);
  assert.match(r.incident_summary, /Seizures \(reporter account, not visible in a photo\)/);
});

test('follow-up questions carry parameter_id, skip visually confirmed bleeding/standing, and persist _answer_meta without duplicates', async () => {
  const { mergeAnswers, nextAssessmentStep } = await import('../src/services/reporterQuestions.js');
  const { answersOnly } = await import('../src/lib/symptoms.js');

  const step = nextAssessmentStep({}, {
    assessment_mode: 'image_and_text',
    image_quality: 'good',
    visual_red_flags: { visible_bleeding: 'present', unable_to_stand: 'present' },
  });
  const ids = step.questions.map((q) => q.question_id);
  assert.ok(!ids.includes('wounds_bleeding_swelling_discharge'));
  assert.ok(!ids.includes('can_stand_independently'));
  assert.ok(step.questions.every((q) => q.parameter_id && q.question_text && q.answer_type && q.why_this_information_is_needed));

  const actor = { userId: 'u1', role: 'user' };
  const first = mergeAnswers({}, { weak_or_lethargic: 'unsure', examined_by_vet: 'not_applicable' }, actor, '2026-12-02T00:00:00Z', 'inc-1');
  assert.equal(first.merged._answer_meta.weak_or_lethargic.parameter_id, 'responsiveness');
  assert.equal(first.merged._answer_meta.examined_by_vet.answer, 'not_applicable');
  const updated = mergeAnswers(first.merged, { weak_or_lethargic: 'yes' }, actor, '2026-12-02T00:01:00Z', 'inc-1');
  assert.equal(updated.merged._answer_meta.weak_or_lethargic.answer, 'yes');
  assert.equal(Object.keys(updated.merged._answer_meta).length, 2);
  assert.equal(answersOnly(updated.merged)._answer_meta, undefined);
});

test('incident view carries the working priority so lists and map can show the AI severity (null until assessed)', () => {
  const pub = toPublicIncident({ ...INC({}), operational_priority: 'unclear' }, null);
  assert.equal(pub.operational_priority, 'unclear');
  const fresh = toPublicIncident(INC({}), null);
  assert.equal(fresh.operational_priority, null);
});
