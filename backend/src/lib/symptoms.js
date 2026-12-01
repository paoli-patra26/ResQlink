import { z } from 'zod';
import { cleanText } from './validate.js';

/**
 * Reporter answers, stored in incidents.reported_symptoms (jsonb, no migration needed).
 * Every answer is yes | no | unsure ("not sure / unable to observe"); a missing key = not asked / not provided.
 *
 *  - LEGACY_SYMPTOM_KEYS: the original 10 questions (still accepted; existing clients keep working).
 *  - MEDICAL_QUESTIONS: stage-2 questions. polarity "normal" = "yes" is the healthy answer (e.g. eating normally),
 *    polarity "symptom" = "yes" means a problem is present.
 *  - welfare_status: stage-1 situation answer (why the animal needs help). Never a medical input.
 *  - other_symptoms: optional free text.
 */
export const LEGACY_SYMPTOM_KEYS = [
  'visible_bleeding', 'visible_wounds', 'difficulty_breathing', 'difficulty_walking', 'unusual_weakness',
  'possible_fracture', 'trapped', 'unresponsive', 'signs_of_distress', 'environmental_danger',
];

export const MEDICAL_QUESTIONS = [
  { key: 'eating_normally', text: 'Is the animal eating normally?', polarity: 'normal', concern: 'not eating normally' },
  { key: 'drinking_normally', text: 'Is it drinking water normally?', polarity: 'normal', concern: 'not drinking normally (reported; dehydration is not diagnosed from a photo)' },
  // Mobility is two separate questions: standing up independently, then walking once standing.
  { key: 'can_stand_independently', text: 'Can the animal stand up independently?', polarity: 'normal', concern: 'cannot stand up independently' },
  { key: 'walks_normally_once_standing', text: 'Once standing, can it walk normally?', polarity: 'normal', concern: 'not walking normally (e.g. limping)', askIf: (a) => a.can_stand_independently === 'yes' },
  { key: 'weak_or_lethargic', text: 'Does it appear unusually weak or lethargic?', polarity: 'symptom', concern: 'unusual weakness or lethargy' },
  { key: 'condition_worsening', text: 'Is its condition getting worse?', polarity: 'symptom', concern: 'condition getting worse', askIf: (a) => hasConcern(a) },
  { key: 'vomiting_or_diarrhoea', text: 'Have you noticed vomiting or diarrhoea?', polarity: 'symptom', concern: 'vomiting or diarrhoea' },
  { key: 'coughing_or_breathing_difficulty', text: 'Have you noticed coughing or difficulty breathing?', polarity: 'symptom', concern: 'coughing or difficulty breathing' },
  { key: 'wounds_bleeding_swelling_discharge', text: 'Are there wounds, bleeding, swelling or unusual discharge?', polarity: 'symptom', concern: 'wounds, bleeding, swelling or discharge' },
  { key: 'seizures', text: 'Has the animal had seizures?', polarity: 'symptom', concern: 'seizures' },
  { key: 'seizure_ongoing', text: 'Is the animal currently having a seizure?', polarity: 'symptom', concern: 'seizure happening now', askIf: (a) => a.seizures === 'yes' },
  { key: 'multiple_seizures', text: 'Has it experienced more than one seizure?', polarity: 'symptom', concern: 'more than one seizure', askIf: (a) => a.seizures === 'yes' },
  { key: 'recovered_after_seizure', text: 'Has it regained consciousness and returned to normal since the seizure?', polarity: 'normal', concern: 'not back to normal after the seizure', askIf: (a) => a.seizures === 'yes' && a.multiple_seizures === 'no' && a.seizure_ongoing !== 'yes' },
  { key: 'recovered_between_seizures', text: 'Has it regained consciousness and returned to normal between episodes?', polarity: 'normal', concern: 'not returning to normal between seizures', askIf: (a) => a.multiple_seizures === 'yes' },
  { key: 'seen_consuming_poison', text: 'Was the animal seen consuming a potentially poisonous substance?', polarity: 'symptom', concern: 'seen consuming a potentially poisonous substance' },
  { key: 'poisoning_suspected', text: 'Is poisoning suspected?', polarity: 'symptom', concern: 'poisoning suspected by the reporter (not diagnosed)' },
  { key: 'vet_confirmed_poisoning', text: 'If a veterinarian has examined the animal, did they confirm poisoning?', polarity: 'symptom', concern: 'poisoning confirmed by a veterinarian (as relayed by the reporter)', askIf: (a) => a.poisoning_suspected === 'yes' || a.seen_consuming_poison === 'yes' },
  { key: 'examined_by_vet', text: 'Has a veterinarian examined it?', polarity: 'info', concern: null },
];
export const MEDICAL_KEYS = MEDICAL_QUESTIONS.map((q) => q.key);
export const ANSWER_OPTIONS = [
  { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unsure', label: 'Not sure / unable to observe' },
];
export const OTHER_SYMPTOMS_QUESTION = { key: 'other_symptoms', text: 'Are there any other symptoms?', type: 'text', max_length: 500 };
/** Optional text, asked only when a poisoning answer is "yes". The reporter is never asked to diagnose. */
export const POISON_SUBSTANCE_QUESTION = { key: 'poison_substance', text: 'If known, what substance was involved?', type: 'text', max_length: 200, askIf: (a) => a.seen_consuming_poison === 'yes' || a.poisoning_suspected === 'yes' };
/**
 * Bookkeeping keys stored inside reported_symptoms (never answers, never public):
 *  _rev          — revision number for optimistic concurrency (missing = 0 for older incidents)
 *  _corrections  — append-only list of corrected definite answers { key, from, to, by, role, at } (last 100 kept)
 */
export const META_KEYS = ['_rev', '_corrections'];
export const answersRevision = (a) => (Number.isInteger(a?._rev) ? a._rev : 0);
/** Reporter answers without bookkeeping keys (for API responses and the public view). */
export const answersOnly = (a) => Object.fromEntries(Object.entries(a ?? {}).filter(([k]) => !k.startsWith('_')));

/** Free-text reporter fields (stored with the answers; never treated as visual evidence). */
export const TEXT_ANSWER_KEYS = ['other_symptoms', 'poison_substance'];

export const WELFARE_STATUSES = ['abandoned', 'lost', 'community_animal', 'unknown'];
export const SITUATION_QUESTION = {
  key: 'welfare_status',
  text: 'What is the situation with this animal?',
  options: [
    { value: 'abandoned', label: 'The animal appears abandoned.' },
    { value: 'lost', label: 'The animal appears lost or separated from its owner.' },
    { value: 'community_animal', label: 'It is a community/street animal.' },
    { value: 'unknown', label: 'I am not sure.' },
  ],
};

/** All yes/no/unsure keys (legacy + stage 2). */
export const SYMPTOM_KEYS = [...LEGACY_SYMPTOM_KEYS, ...MEDICAL_KEYS];
export const SYMPTOM_LABELS = {
  visible_bleeding: 'visible bleeding',
  visible_wounds: 'visible wounds',
  difficulty_breathing: 'difficulty breathing',
  difficulty_walking: 'difficulty walking or standing',
  unusual_weakness: 'unusual weakness',
  possible_fracture: 'possible fracture or abnormal limb position',
  trapped: 'trapped or unable to move freely',
  unresponsive: 'unresponsive or collapsed',
  signs_of_distress: 'signs of distress',
  environmental_danger: 'immediate environmental danger',
  ...Object.fromEntries(MEDICAL_QUESTIONS.map((q) => [q.key, q.text.replace(/\?$/, '').toLowerCase()])),
};

const POLARITY = Object.fromEntries([
  ...LEGACY_SYMPTOM_KEYS.map((k) => [k, 'symptom']),
  ...MEDICAL_QUESTIONS.map((q) => [q.key, q.polarity]),
]);
const CONCERN_LABEL = Object.fromEntries([
  ...LEGACY_SYMPTOM_KEYS.map((k) => [k, SYMPTOM_LABELS[k]]),
  ...MEDICAL_QUESTIONS.filter((q) => q.concern).map((q) => [q.key, q.concern]),
]);

/** Keys whose answer indicates a problem (symptom "yes", or normal-function "no"). */
export function concernKeys(a = {}) {
  return SYMPTOM_KEYS.filter((k) => (POLARITY[k] === 'symptom' && a[k] === 'yes') || (POLARITY[k] === 'normal' && a[k] === 'no'));
}
export const concernLabel = (k) => CONCERN_LABEL[k] ?? SYMPTOM_LABELS[k] ?? k;
export const hasConcern = (a = {}) => concernKeys(a).length > 0 || !!(a.other_symptoms ?? '').trim();
/** Keys answered definitively (yes/no) about the animal's condition (info-only keys excluded). */
export const definitiveAnswers = (a = {}) => SYMPTOM_KEYS.filter((k) => POLARITY[k] !== 'info' && ['yes', 'no'].includes(a[k]));
/** Stage-2 keys answered "normal" (eating/drinking/standing yes, symptom keys no). */
export const normalAnswers = (a = {}) => MEDICAL_KEYS.filter((k) => (POLARITY[k] === 'normal' && a[k] === 'yes') || (POLARITY[k] === 'symptom' && a[k] === 'no'));

const YNU = z.enum(['yes', 'no', 'unsure']);
/** API validation: every key optional; unknown keys rejected. */
export const ReportedSymptomsSchema = z.object({
  ...Object.fromEntries(SYMPTOM_KEYS.map((k) => [k, YNU.optional()])),
  welfare_status: z.enum(WELFARE_STATUSES).optional(),
  other_symptoms: z.string().max(500).transform(cleanText).optional(),
  poison_substance: z.string().max(200).transform(cleanText).optional(),
}).strict();
