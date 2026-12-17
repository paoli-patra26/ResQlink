/**
 * Labels, tones and ordering for every enum the UI displays.
 * ASSUMED values — align with docs/API_CONTRACT.md in this ONE file.
 */
import type {
  AnimalType,
  CommunityCategory,
  FacilityType,
  Incident,
  IncidentCategory,
  IncidentStatus,
  Severity,
} from '@/types/domain';

export type Tone = 'danger' | 'warn' | 'ok' | 'info' | 'neutral' | 'peach';

export const INCIDENT_STATUS: Record<IncidentStatus, { label: string; tone: Tone; step: number; active: boolean }> = {
  received: { label: 'Report received', tone: 'peach', step: 0, active: true },
  assessment_pending: { label: 'Assessment pending', tone: 'warn', step: 1, active: true },
  reviewed: { label: 'Reviewed', tone: 'info', step: 2, active: true },
  volunteer_requested: { label: 'Volunteer requested', tone: 'warn', step: 3, active: true },
  volunteer_assigned: { label: 'Volunteer assigned', tone: 'info', step: 4, active: true },
  in_progress: { label: 'Rescue in progress', tone: 'warn', step: 5, active: true },
  at_vet: { label: 'At a vet', tone: 'info', step: 6, active: true },
  resolved: { label: 'Resolved', tone: 'ok', step: 7, active: false },
  closed: { label: 'Closed', tone: 'neutral', step: 7, active: false },
  unknown: { label: 'Outcome not recorded', tone: 'neutral', step: 0, active: true },
};

export const STATUS_FLOW: IncidentStatus[] = [
  'received',
  'assessment_pending',
  'reviewed',
  'volunteer_requested',
  'volunteer_assigned',
  'in_progress',
  'at_vet',
  'resolved',
];

export const SEVERITY: Record<Severity, { label: string; tone: Tone; rank: number }> = {
  critical: { label: 'Critical', tone: 'danger', rank: 4 },
  high: { label: 'High', tone: 'warn', rank: 3 },
  moderate: { label: 'Moderate', tone: 'info', rank: 2 },
  low: { label: 'Low', tone: 'ok', rank: 1 },
  // Ranked with high so uncertain cases are never buried under moderate ones.
  unclear: { label: 'Needs review', tone: 'warn', rank: 3 },
};

export const INCIDENT_CATEGORY: Record<IncidentCategory, { label: string; hint: string }> = {
  injured: { label: 'Injured animal', hint: 'Wounded, bleeding, limping or hit by a vehicle' },
  danger: { label: 'Animal in danger', hint: 'On a highway, being harmed, or at immediate risk' },
  abandoned: { label: 'Abandoned animal', hint: 'Left behind, tied up, or a litter without a mother' },
  trapped: { label: 'Trapped animal', hint: 'Stuck in a drain, well, wall, wire or a high place' },
  cruelty: { label: 'Suspected cruelty', hint: 'Someone is harming, abducting or neglecting an animal' },
  lost_found: { label: 'Lost or found pet', hint: 'A missing pet, or a pet you found' },
  other: { label: 'Other emergency', hint: 'Something else that needs a rescuer' },
};

/** Labels for every value the API may return (older records can hold other animals). */
export const ANIMAL_TYPE: Record<AnimalType, string> = {
  dog: 'Dog',
  cat: 'Cat',
  cow: 'Cow / cattle',
  bird: 'Bird',
  monkey: 'Monkey',
  other: 'Other animal',
};

/** The animals this version supports. Every selection UI offers only these. */
export const ACTIVE_ANIMALS: AnimalType[] = ['dog', 'cat'];

/** Safe label for any value, including ones the frontend does not know yet. */
export const animalLabel = (t: string | undefined) => (t && t in ANIMAL_TYPE ? ANIMAL_TYPE[t as AnimalType] : 'Other animal');

/** Case stage shown in Reports, derived from status + assignment. */
export type CaseStage = 'awaiting_release' | 'available' | 'assigned' | 'in_progress' | 'completed';
export const CASE_STAGE: Record<CaseStage, { label: string; tone: Tone; hint: string }> = {
  awaiting_release: { label: 'Awaiting release', tone: 'peach', hint: 'An admin reviews and releases it to verified rescuers.' },
  available: { label: 'Available', tone: 'warn', hint: 'Any eligible verified rescuer can accept it.' },
  assigned: { label: 'Assigned', tone: 'info', hint: 'A verified rescuer has taken this case.' },
  in_progress: { label: 'In progress', tone: 'info', hint: 'The rescue is under way.' },
  completed: { label: 'Completed', tone: 'ok', hint: 'Resolved or closed.' },
};

export const VERIFICATION: Record<'pending' | 'verified' | 'rejected', { label: string; tone: Tone }> = {
  pending: { label: 'Pending verification', tone: 'warn' },
  verified: { label: 'Verified rescuer', tone: 'ok' },
  rejected: { label: 'Not approved', tone: 'danger' },
};

export const COMMUNITY_CATEGORY: Record<CommunityCategory, string> = {
  blood_donor: 'Blood donor',
  transport: 'Transport',
  feeding: 'Feeding',
  guidance: 'Guidance',
  volunteer: 'Volunteers',
  supplies: 'Supplies',
  other: 'Other',
};

export const FACILITY_TYPE: Record<FacilityType, string> = {
  vet: 'Vet clinic',
  shelter: 'Shelter',
  boarding: 'Boarding',
  ngo: 'Rescue organisation',
};

export const TONE_CLASSES: Record<Tone, string> = {
  danger: 'bg-rose text-danger-ink',
  warn: 'bg-butter text-warn-ink',
  ok: 'bg-pistachio text-ok-ink',
  info: 'bg-powder text-info-ink',
  neutral: 'bg-ink/8 text-ink',
  peach: 'bg-peach text-ink',
};

export function caseStage(i: Pick<Incident, 'status' | 'assignment' | 'assignedRescuer'>): CaseStage {
  if (!INCIDENT_STATUS[i.status].active) return 'completed';
  if (i.status === 'in_progress' || i.status === 'at_vet') return 'in_progress';
  if (i.assignedRescuer || i.assignment?.state === 'assigned') return 'assigned';
  if (i.assignment?.state === 'open') return 'available';
  return 'awaiting_release';
}
