/**
 * Labels, tones and ordering for every enum the UI displays.
 * ASSUMED values — align with docs/API_CONTRACT.md in this ONE file.
 */
import type {
  AnimalType,
  CommunityCategory,
  FacilityType,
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
};

export const INCIDENT_CATEGORY: Record<IncidentCategory, { label: string; hint: string }> = {
  injured: { label: 'Injured animal', hint: 'Wounded, bleeding, limping or hit by a vehicle' },
  danger: { label: 'Animal in danger', hint: 'On a highway, being harmed, or at immediate risk' },
  abandoned: { label: 'Abandoned animal', hint: 'Left behind, tied up, or a litter without a mother' },
  trapped: { label: 'Trapped animal', hint: 'Stuck in a drain, well, wall, wire or a high place' },
  other: { label: 'Other emergency', hint: 'Something else that needs a rescuer' },
};

export const ANIMAL_TYPE: Record<AnimalType, string> = {
  dog: 'Dog',
  cat: 'Cat',
  cow: 'Cow / cattle',
  bird: 'Bird',
  monkey: 'Monkey',
  other: 'Other',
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
