import { z } from 'zod';

/** Reporter-answered symptoms (original report). Each value: yes | no | unsure; missing key = not provided. */
export const SYMPTOM_KEYS = [
  'visible_bleeding', 'visible_wounds', 'difficulty_breathing', 'difficulty_walking', 'unusual_weakness',
  'possible_fracture', 'trapped', 'unresponsive', 'signs_of_distress', 'environmental_danger',
];
export const SYMPTOM_LABELS = {
  visible_bleeding: 'visible bleeding',
  visible_wounds: 'visible wounds',
  difficulty_breathing: 'difficulty breathing',
  difficulty_walking: 'difficulty walking or standing',
  unusual_weakness: 'unusual weakness',
  possible_fracture: 'possible fracture or abnormal limb position',
  trapped: 'trapped or unable to move freely',
  unresponsive: 'unresponsive',
  signs_of_distress: 'signs of distress',
  environmental_danger: 'immediate environmental danger',
};
const YNU = z.enum(['yes', 'no', 'unsure']);

/** Input validation for reporter symptoms (API). Unknown keys rejected; every key optional. */
export const ReportedSymptomsSchema = z.object(Object.fromEntries(SYMPTOM_KEYS.map((k) => [k, YNU.optional()]))).strict();
