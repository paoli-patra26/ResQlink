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
  { key: 'standing_walking_normally', text: 'Can it stand and walk normally?', polarity: 'normal', concern: 'not standing or walking normally' },
  { key: 'able_to_stand', text: 'Can it stand up at all?', polarity: 'normal', concern: 'unable to stand', askIf: (a) => a.standing_walking_normally === 'no' },
  { key: 'weak_or_lethargic', text: 'Does it appear unusually weak or lethargic?', polarity: 'symptom', concern: 'unusual weakness or lethargy' },
  { key: 'condition_worsening', text: 'Is its condition getting worse?', polarity: 'symptom', concern: 'condition getting worse', askIf: (a) => hasConcern(a) },
  { key: 'vomiting_or_diarrhoea', text: 'Have you noticed vomiting or diarrhoea?', polarity: 'symptom', concern: 'vomiting or diarrhoea' },
  { key: 'coughing_or_breathing_difficulty', text: 'Have you noticed coughing or difficulty breathing?', polarity: 'symptom', concern: 'coughing or difficulty breathing' },
  { key: 'wounds_bleeding_swelling_discharge', text: 'Are there wounds, bleeding, swelling or unusual discharge?', polarity: 'symptom', concern: 'wounds, bleeding, swelling or discharge' },
  { key: 'seizures', text: 'Has the animal had seizures?', polarity: 'symptom', concern: 'seizures' },
  { key: 'examined_by_vet', text: 'Has a veterinarian examined it?', polarity: 'info', concern: null },
];
export const MEDICAL_KEYS = MEDICAL_QUESTIONS.map((q) => q.key);
export const ANSWER_OPTIONS = [
  { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unsure', label: 'Not sure / unable to observe' },
];
export const OTHER_SYMPTOMS_QUESTION = { key: 'other_symptoms', text: 'Are there any other symptoms?', type: 'text', max_length: 500 };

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
}).strict();
