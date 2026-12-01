/**
 * Reporter FREE-TEXT claims as severity evidence (deterministic, auditable). See docs/REPORTED_TEXT_EVIDENCE_PROPOSAL.md.
 *
 * - A versioned phrase lexicon (regular expressions); no LLM. Same text → same claims.
 * - Every claim keeps the field, the exact matched words, character offsets, the sentence and the lexicon version.
 * - A text claim is "reported, NOT visually confirmed": it never sets or changes a photo sign and never lowers anything.
 * - Negated ("not bleeding"), near-miss ("almost hit by a car") and past ("hit last year, healed") claims are recorded
 *   but add no floor. Hedged claims ("suspected", "maybe", "?") still add the floor, marked "reporter is unsure".
 * - Text alone is capped at HIGH (urgency may be "immediate"); a person confirms anything more.
 * - A definitive structured answer that contradicts a SYMPTOM claim wins (the disagreement is returned as a conflict).
 *   EVENTS (vehicle strike, fall from a height) have no question that can undo them.
 * - English only in this version; other languages simply produce no claims (behaviour as before).
 */
export const TEXT_CLAIMS_VERSION = 'text-claims-v1';

const V = '(?:car|cars|bike|motorbike|motorcycle|scooter|two[- ]?wheeler|auto|autorickshaw|auto[- ]rickshaw|rickshaw|bus|truck|lorry|van|tempo|cab|taxi|jeep|vehicle|tractor|train)';
const re = (s) => new RegExp(s, 'gi');

/**
 * kind: event | symptom. floor: [severity, urgency] or null (recorded only). twins: structured answers that mean the
 * same thing as [key, value meaning "concern present"]. metric: which evidence parameter the claim informs.
 * visual: photo signs that show the same thing (only used to word the claim as "also seen in the photo").
 */
export const CLAIM_RULES = [
  { id: 'vehicle_strike', label: 'hit or run over by a vehicle', kind: 'event', floor: ['high', 'urgent'], patterns: [
    re('\\b(?:run|ran|runs|running)\\s+over\\b'),
    re(`\\b(?:hit|struck|knocked(?:\\s+down)?|mowed\\s+down|dragged|crushed)\\s+by\\s+(?:a|an|the|some|one)?\\s*(?:speeding\\s+|passing\\s+|moving\\s+)?${V}\\b`),
    re(`\\b${V}\\s+(?:hit|ran\\s+over|knocked(?:\\s+down)?|struck|crushed|ran\\s+into)\\b`),
    re(`\\b(?:road|traffic|vehicle|${V})\\s+accident\\b`),
  ] },
  { id: 'fall_from_height', label: 'fell from a height', kind: 'event', floor: ['high', 'urgent'], patterns: [
    re('\\b(?:fell|fallen|falling|thrown|jumped)\\s+(?:off|from)\\s+(?:a|an|the)?\\s*(?:\\w+\\s+)?(?:building|terrace|roof|balcony|floor|storey|height|wall|bridge|flyover|stairs)\\b'),
  ] },
  { id: 'unspecified_accident', label: 'an accident (type not stated)', kind: 'event', floor: null, followUp: 'Was the animal hit by a vehicle or did it fall?', patterns: [
    re('\\b(?:met\\s+with\\s+(?:an?\\s+)?)?accident\\b'),
  ] },
  { id: 'unresponsive', visual: ['unresponsive_appearance'], label: 'not moving or not responding', kind: 'symptom', metric: 'responsiveness', twins: [['unresponsive', 'yes']], floor: ['high', 'immediate'], cappedFrom: 'critical', patterns: [
    re('\\bunconscious\\b'), re('\\bunresponsive\\b'), re('\\bcollapsed\\b'), re('\\blifeless\\b'),
    re('\\bnot\\s+(?:moving|responding|reacting)\\b'), re('\\b(?:barely|hardly)\\s+(?:moving|breathing|responding)\\b'),
  ] },
  { id: 'cannot_stand', visual: ['unable_to_stand'], label: 'cannot stand or walk', kind: 'symptom', metric: 'mobility', twins: [['can_stand_independently', 'no']], floor: ['high', 'urgent'], patterns: [
    re("\\b(?:can'?t|cannot|can\\s+not|unable\\s+to|not\\s+able\\s+to|couldn'?t|could\\s+not)\\s+(?:stand|get\\s+up|rise|walk(?!\\s+(?:properly|normally|well|straight)))\\b"),
    re('\\bdragging\\s+(?:its|his|her)?\\s*(?:hind|back|rear)?\\s*(?:legs?|body)\\b'),
    re('\\bparaly[sz](?:ed|is)\\b'),
    re('\\b(?:hind|back|rear)\\s+legs?\\s+(?:not\\s+working|paraly[sz]ed|dragging|useless)\\b'),
  ] },
  { id: 'suspected_fracture', visual: ['exposed_bone_or_open_fracture', 'abnormal_limb_position'], label: 'suspected fracture', kind: 'symptom', metric: 'mobility', twins: [['possible_fracture', 'yes']], floor: ['high', 'urgent'], patterns: [
    re('\\bfractur(?:e|ed|es)\\b'),
    re('\\bbroken\\s+(?:leg|legs|limb|limbs|bone|bones|paw|hip|back|spine|tail|jaw|pelvis)\\b'),
    re('\\b(?:leg|legs|limb|limbs|bone|hip|paw|pelvis|spine)\\s+(?:is\\s+|are\\s+|looks\\s+|seems\\s+|appears\\s+)?(?:broken|fractured|crushed|dangling|twisted)\\b'),
    re('\\bdangling\\s+(?:leg|limb|paw)\\b'),
  ] },
  { id: 'breathing_difficulty', label: 'difficulty breathing', kind: 'symptom', metric: 'respiratory', twins: [['difficulty_breathing', 'yes'], ['coughing_or_breathing_difficulty', 'yes']], floor: ['high', 'urgent'], patterns: [
    re('\\b(?:difficulty|trouble|struggling|problem)\\s+(?:in\\s+)?breathing\\b'), re('\\bgasping\\b'),
    re('\\b(?:heavy|laboured|labored|rapid|noisy)\\s+breathing\\b'), re('\\bbreathing\\s+(?:heavily|hard|with\\s+difficulty)\\b'),
  ] },
  { id: 'trapped', visual: ['entrapment'], label: 'trapped or entangled', kind: 'symptom', metric: 'environmental_danger', twins: [['trapped', 'yes']], floor: ['high', 'urgent'], patterns: [
    re('\\b(?:stuck|trapped|caught|entangled|tangled|jammed)\\s+(?:in|inside|under|between|with|on|into)\\b'),
    re('\\bhead\\s+(?:is\\s+)?(?:stuck|trapped|caught)\\b'),
    re('\\bfell\\s+(?:in|into)\\s+(?:a|an|the)?\\s*(?:open\\s+)?(?:drain|well|pit|manhole|gutter|canal|borewell)\\b'),
  ] },
  { id: 'seizure', label: 'seizures', kind: 'symptom', metric: 'other_symptoms', twins: [['seizures', 'yes']], floor: ['high', 'urgent'], patterns: [
    re('\\bseizures?\\b'), re('\\b(?:having|had|getting|got)\\s+fits\\b'), re('\\bconvuls(?:ing|ions?|ed)\\b'),
  ] },
  { id: 'poisoning', label: 'suspected poisoning', kind: 'symptom', metric: 'other_symptoms', twins: [['poisoning_suspected', 'yes'], ['seen_consuming_poison', 'yes']], floor: ['high', 'urgent'], patterns: [
    re('\\bpoison(?:ed|ing)?\\b'),
    re('\\b(?:ate|eaten|consumed|licked|swallowed)\\s+(?:some\\s+)?(?:rat\\s+(?:kill|bait)|pesticide|insecticide|chemicals?|antifreeze)\\b'),
  ] },
  { id: 'heavy_bleeding', visual: ['heavy_bleeding'], label: 'heavy bleeding', kind: 'symptom', metric: 'visible_injury', twins: [['visible_bleeding', 'yes'], ['wounds_bleeding_swelling_discharge', 'yes']], floor: ['high', 'immediate'], cappedFrom: 'critical', patterns: [
    re('\\bbleeding\\s+(?:a\\s+lot|heavily|profusely|badly|continuously|non[- ]?stop)\\b'),
    re('\\b(?:heavy|profuse|severe|excessive|lots?\\s+of|pool\\s+of|a\\s+lot\\s+of)\\s+(?:bleeding|blood)\\b'),
  ] },
  { id: 'bleeding', visual: ['visible_bleeding', 'heavy_bleeding'], label: 'bleeding', kind: 'symptom', metric: 'visible_injury', twins: [['visible_bleeding', 'yes'], ['wounds_bleeding_swelling_discharge', 'yes']], floor: ['medium', 'urgent'], patterns: [re('\\bbleed(?:ing|s)?\\b'), re('\\bblood(?:y|ied)?\\b')] },
  { id: 'limping', visual: ['abnormal_limb_position'], label: 'limping or not walking normally', kind: 'symptom', metric: 'mobility', twins: [['difficulty_walking', 'yes'], ['walks_normally_once_standing', 'no']], floor: ['medium', 'urgent'], patterns: [
    re('\\blimp(?:ing|s|ed)?\\b'),
    re("\\b(?:not|isn'?t|doesn'?t|won'?t|can'?t|cannot)\\s+(?:putting|put|bearing|bear)\\s+weight\\b"),
    re("\\b(?:can'?t|cannot|unable\\s+to|not\\s+able\\s+to)\\s+walk\\s+(?:properly|normally|well|straight)\\b"),
  ] },
  { id: 'wound', visual: ['open_wound', 'exposed_bone_or_open_fracture'], label: 'a wound, swelling or skin lesion', kind: 'symptom', metric: 'visible_injury', twins: [['wounds_bleeding_swelling_discharge', 'yes'], ['visible_wounds', 'yes']], floor: null, mild: true, patterns: [
    re('\\bwound(?:s|ed)?\\b'), re('\\blaceration\\b'), re('\\bgash\\b'), re('\\bburn(?:s|t|ed)?\\b'),
    re('\\bmaggots?\\b'), re('\\bmyiasis\\b'), re('\\b(?:lesion|swelling|swollen|abscess|tumou?r)\\b'), re('\\binjur(?:y|ies|ed)\\b'),
  ] },
  { id: 'prolonged_immobility', label: 'in the same place for a long time', kind: 'symptom', floor: null, followUpKey: 'can_stand_independently', patterns: [
    re('\\b(?:lying|lain|sitting|stuck)\\b[^.;!?]{0,40}?\\bfor\\s+(?:\\d+|two|three|four|five|six|several|many)\\s+(?:days|hours)\\b'),
    re("\\b(?:hasn'?t|has\\s+not|not)\\s+moved\\s+(?:for|since)\\b"),
  ] },
];

const NEGATORS = new Set(['no', 'not', 'never', 'without', "isn't", 'isnt', "wasn't", 'wasnt', "aren't", "doesn't", 'doesnt', "didn't", 'didnt', "hasn't", "hadn't", 'nor', 'none', 'neither', 'free']);
const CLAUSE_BREAK = new Set(['but', 'and', 'however', 'though', 'although', 'yet', 'while', 'so']);
const NEAR_MISS = /\b(?:almost|nearly|narrowly|about\s+to|could\s+have|could'?ve|might\s+have\s+been)\s*$/i;
const HEDGE = /\b(?:suspect(?:ed)?|maybe|might|possibly|probably|perhaps|likely|looks?\s+like|seems?|appears?|i\s+think|not\s+sure|unsure|could\s+be)\b|\?/i;
const HISTORICAL = /\b(?:last\s+(?:week|month|year)|\d+\s+(?:weeks?|months?|years?)\s+ago|(?:weeks?|months?|years?)\s+ago|recovered|healed|old\s+(?:injury|wound|scar|fracture)|previously|used\s+to|was\s+treated|had\s+been\s+treated)\b/i;
const PAST_QUESTION = 'Is this a current problem or an old one?';

function sentences(text) {
  const out = [];
  const rx = /[^.!?;\n]+[.!?;]?/g;
  let m;
  while ((m = rx.exec(text))) if (m[0].trim()) out.push({ text: m[0], start: m.index });
  return out;
}

/** Up to 4 words before the match in the same clause (stops at "but", "and", commas). */
function windowBefore(sentence, relStart) {
  const clause = sentence.slice(0, relStart).split(/,/).at(-1);
  const words = clause.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = words.length - 1; i >= 0 && out.length < 4; i--) {
    const w = words[i].replace(/[^\w']/g, '');
    if (CLAUSE_BREAK.has(w)) break;
    out.unshift(w);
  }
  return { words: out, raw: clause };
}

/** Every phrase match in the reporter's free-text fields, with provenance and modifiers. */
export function extractTextClaims(inc) {
  const fields = {
    injury_or_condition: inc.injury_or_condition, description: inc.description,
    additional_information: inc.additional_information, other_symptoms: inc.reported_symptoms?.other_symptoms,
  };
  const claims = [];
  for (const [field, value] of Object.entries(fields)) {
    const text = String(value ?? '');
    if (!text.trim()) continue;
    for (const s of sentences(text)) {
      const taken = [];
      const inSentence = (rule) => claims.some((c) => c.field === field && c.sentence_start === s.start && c.rule === rule);
      for (const rule of CLAIM_RULES) {
        for (const p of rule.patterns) {
          p.lastIndex = 0;
          let m;
          while ((m = p.exec(s.text))) {
            const a = m.index; const b = a + m[0].length;
            if (taken.some(([x, y]) => a < y && b > x)) continue;
            if (rule.id === 'unspecified_accident' && (inSentence('vehicle_strike') || inSentence('fall_from_height'))) continue;
            if (rule.id === 'bleeding' && inSentence('heavy_bleeding')) continue;
            taken.push([a, b]);
            const win = windowBefore(s.text, a);
            claims.push({
              rule: rule.id, label: rule.label, kind: rule.kind, field, start: s.start + a, end: s.start + b, matched: m[0],
              sentence: s.text.trim().slice(0, 140), sentence_start: s.start,
              negated: win.words.some((w) => NEGATORS.has(w)) || /\bno\s+sign\s+of\s*$/i.test(win.raw),
              near_miss: NEAR_MISS.test(win.raw), hedged: HEDGE.test(s.text), historical: HISTORICAL.test(s.text),
            });
          }
        }
      }
    }
  }
  return claims;
}

/**
 * Evaluate claims against the structured answers. Returns:
 *  claims    every claim with `status`: active | confirmed_by_answer | contradicted_by_answer | negated | near_miss | past
 *  floors    [{ severity, urgency, rule, reason, capped_from? }] from active/confirmed claims (capped at HIGH)
 *  mild      labels of active mild claims (a model "low" becomes "medium")
 *  followUps questions for the reviewer/reporter; followUpKeys structured question keys still unanswered
 *  conflicts neutral sentences for evidence_conflicts (report text vs the reporter's own answer)
 *  metrics   { metric: 'present' | 'contradicted' } for the evidence parameters
 */
export function evaluateTextClaims(inc, answers = {}, { flags = {} } = {}) {
  const raw = extractTextClaims(inc);
  const floors = []; const mild = []; const followUps = new Set(); const followUpKeys = new Set(); const conflicts = []; const metrics = {};
  const claims = raw.map((c) => {
    const rule = CLAIM_RULES.find((r) => r.id === c.rule);
    let status = c.negated ? 'negated' : c.near_miss ? 'near_miss' : c.historical ? 'past' : 'active';
    if (status === 'active' && rule.twins) {
      const answered = rule.twins.filter(([k]) => ['yes', 'no'].includes(answers[k]));
      if (answered.some(([k, concern]) => answers[k] === concern)) status = 'confirmed_by_answer';
      else if (answered.length) status = 'contradicted_by_answer';
    }
    return { ...c, status, version: TEXT_CLAIMS_VERSION };
  });
  for (const rule of CLAIM_RULES) {
    const list = claims.filter((c) => c.rule === rule.id);
    if (!list.length) continue;
    const live = list.filter((c) => ['active', 'confirmed_by_answer'].includes(c.status));
    const quote = [...new Set(live.map((c) => `"${c.matched}"`))].slice(0, 3).join(', ');
    if (list.some((c) => c.status === 'contradicted_by_answer') && !live.length) {
      const answered = rule.twins.filter(([k]) => ['yes', 'no'].includes(answers[k])).map(([k]) => `${k} = ${answers[k]}`);
      const words = [...new Set(list.filter((c) => c.status === 'contradicted_by_answer').map((c) => `"${c.matched}"`))].join(', ');
      conflicts.push(`The report text mentions ${rule.label} (${words}); the reporter's answer (${answered.join(', ')}) says otherwise. The answer is used.`);
      if (rule.metric) metrics[rule.metric] ??= 'contradicted';
    }
    if (list.some((c) => c.status === 'past') && !live.length && rule.floor) followUps.add(PAST_QUESTION);
    if (!live.length) continue;
    if (rule.metric) metrics[rule.metric] = 'present';
    const seen = (rule.visual ?? []).some((k) => flags[k] === 'present');
    for (const c of live) c.photo_consistent = seen;
    if (rule.followUp) followUps.add(rule.followUp);
    if (rule.followUpKey && !['yes', 'no'].includes(answers[rule.followUpKey])) followUpKeys.add(rule.followUpKey);
    if (rule.mild) mild.push(rule.label);
    if (rule.floor) {
      floors.push({
        severity: rule.floor[0], urgency: rule.floor[1], rule: rule.id,
        reason: `reporter text (${seen ? 'also seen in the photo' : 'not visually confirmed'}): ${rule.label} ${quote}${live.some((c) => c.hedged) ? ' (reporter is unsure)' : ''}`,
        ...(rule.cappedFrom ? { capped_from: rule.cappedFrom } : {}),
      });
    }
  }
  const active = claims.filter((c) => ['active', 'confirmed_by_answer'].includes(c.status));
  return { claims, active, floors, mild, followUps: [...followUps], followUpKeys: [...followUpKeys], conflicts, metrics, version: TEXT_CLAIMS_VERSION };
}

/** Distinct labels of the claims that count (for summaries). photo: true = only those the photo also shows, false = only unconfirmed. */
export const activeLabels = (claims = [], { photo } = {}) => [...new Set(claims
  .filter((c) => ['active', 'confirmed_by_answer'].includes(c.status) && (photo === undefined || !!c.photo_consistent === photo))
  .map((c) => c.label))];

/** Sentence describing the counted text claims, split into unconfirmed and photo-consistent ones. */
export function textClaimSentence(claims, list) {
  const unconfirmed = activeLabels(claims, { photo: false });
  const consistent = activeLabels(claims, { photo: true });
  return [
    unconfirmed.length ? `From the report text (the reporter's account, not confirmed by the photo): ${list(unconfirmed)}.` : '',
    consistent.length ? `The report text also describes ${list(consistent)}, consistent with the photo.` : '',
  ].filter(Boolean).join(' ');
}
