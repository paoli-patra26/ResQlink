import type { Assessment, Incident, IncidentStatus, TimelineEvent } from '@/types/domain';
import { demoPhotos } from '../photos';
import { ago } from './time';

type Seed = Omit<Incident, 'reportedAt' | 'updatedAt' | 'photos'> & { mins: number; photoIds: string[]; history: IncidentStatus[] };

const S: Seed[] = [
  { id: 'inc-1', caseId: 'DEMO-RQ-0101', category: 'injured', animalType: 'dog', animalCount: 1, description: 'Brown indie dog limping badly on its back left leg near the bus stop. Looks like it was hit by a two-wheeler. Not letting people come close.', needsMedical: 'yes', location: { lat: 12.9338, lng: 77.6262, approximate: false, locality: 'Koramangala', landmark: 'Near Sony World signal bus stop' }, status: 'volunteer_assigned', severity: 'high', assignedRescuer: { id: 'res-1', name: 'Meera K.' }, mins: 46, photoIds: ['dog-1'], history: ['received', 'assessment_pending', 'reviewed', 'volunteer_requested', 'volunteer_assigned'] },
  { id: 'inc-2', caseId: 'DEMO-RQ-0102', category: 'trapped', animalType: 'cat', animalCount: 1, description: 'Kitten crying inside a storm-water drain. We can hear it but cannot reach. The opening is narrow.', needsMedical: 'unsure', location: { lat: 12.9791, lng: 77.6421, approximate: false, locality: 'Indiranagar', landmark: '12th Main, drain next to the bakery' }, status: 'assessment_pending', severity: 'high', mins: 18, photoIds: ['cat-1'], history: ['received', 'assessment_pending'] },
  { id: 'inc-3', caseId: 'DEMO-RQ-0103', category: 'injured', animalType: 'dog', animalCount: 1, description: 'Large dog with a deep wound on the neck, possibly from wire. Standing on the service road and bleeding.', needsMedical: 'yes', location: { lat: 13.0364, lng: 77.5991, approximate: false, locality: 'Hebbal', landmark: 'Service road below the flyover' }, status: 'in_progress', severity: 'critical', assignedRescuer: { id: 'res-3', name: 'Hebbal Animal Aid' }, mins: 95, photoIds: ['dog-3'], history: ['received', 'assessment_pending', 'reviewed', 'volunteer_requested', 'volunteer_assigned', 'in_progress'] },
  { id: 'inc-4', caseId: 'DEMO-RQ-0104', category: 'abandoned', animalType: 'dog', animalCount: 4, description: 'Four puppies left in a carton outside the apartment gate this morning. They seem hungry but active.', needsMedical: 'unsure', location: { lat: 12.9121, lng: 77.6455, approximate: true, locality: 'HSR Layout' }, status: 'reviewed', severity: 'moderate', mins: 130, photoIds: ['dog-2'], history: ['received', 'assessment_pending', 'reviewed'] },
  { id: 'inc-5', caseId: 'DEMO-RQ-0105', category: 'danger', animalType: 'cat', animalCount: 1, description: 'Cat stuck high on an electric pole above the main road for hours. Crowd gathering, someone is trying to poke it down with a stick.', needsMedical: 'unsure', location: { lat: 13.0041, lng: 77.5702, approximate: false, locality: 'Malleshwaram', landmark: '8th Cross market' }, status: 'volunteer_requested', severity: 'critical', mins: 27, photoIds: ['cat-5'], history: ['received', 'assessment_pending', 'reviewed', 'volunteer_requested'] },
  { id: 'inc-6', caseId: 'DEMO-RQ-0106', category: 'injured', animalType: 'cat', animalCount: 1, description: 'Cat with a paw badly cut by kite (manja) thread on the terrace. Cannot put weight on it.', needsMedical: 'yes', location: { lat: 12.9252, lng: 77.5917, approximate: false, locality: 'Jayanagar', landmark: '4th Block, near the shopping complex' }, status: 'at_vet', severity: 'high', assignedRescuer: { id: 'res-5', name: 'Arjun R.' }, mins: 300, photoIds: ['cat-6'], history: ['received', 'assessment_pending', 'reviewed', 'volunteer_requested', 'volunteer_assigned', 'in_progress', 'at_vet'] },
  { id: 'inc-7', caseId: 'DEMO-RQ-0107', category: 'injured', animalType: 'dog', animalCount: 1, description: 'Dog with a large skin wound and maggots on the back. Very weak, lying near the tea stall.', needsMedical: 'yes', location: { lat: 12.9599, lng: 77.6985, approximate: false, locality: 'Marathahalli', landmark: 'Outer Ring Road tea stall' }, status: 'received', mins: 6, photoIds: ['dog-9'], history: ['received'] },
  { id: 'inc-8', caseId: 'DEMO-RQ-0108', category: 'injured', animalType: 'dog', animalCount: 1, description: 'Brown dog limping near the Sony signal, hurt leg. Seen around the bus stop.', needsMedical: 'yes', location: { lat: 12.9345, lng: 77.6251, approximate: false, locality: 'Koramangala', landmark: 'Sony World junction' }, status: 'assessment_pending', severity: 'high', mins: 31, photoIds: ['dog-4'], history: ['received', 'assessment_pending'] },
  { id: 'inc-9', caseId: 'DEMO-RQ-0109', category: 'other', animalType: 'cat', animalCount: 2, description: 'Two cats locked inside a shop that has been shut for three days. Can see them through the shutter gap.', needsMedical: 'unsure', location: { lat: 12.9165, lng: 77.6098, approximate: false, locality: 'BTM Layout', landmark: '2nd Stage, 16th Main' }, status: 'reviewed', severity: 'moderate', mins: 210, photoIds: ['cat-2'], history: ['received', 'assessment_pending', 'reviewed'] },
  { id: 'inc-10', caseId: 'DEMO-RQ-0110', category: 'injured', animalType: 'dog', animalCount: 1, description: 'Senior dog with a swollen eye and discharge. Friendly, lets people touch.', needsMedical: 'yes', location: { lat: 12.9698, lng: 77.7499, approximate: true, locality: 'Whitefield' }, status: 'resolved', severity: 'moderate', assignedRescuer: { id: 'res-2', name: 'Whitefield Paws Collective' }, mins: 2880, photoIds: ['dog-5'], history: ['received', 'assessment_pending', 'reviewed', 'volunteer_requested', 'volunteer_assigned', 'in_progress', 'at_vet', 'resolved'] },
  { id: 'inc-11', caseId: 'DEMO-RQ-0111', category: 'trapped', animalType: 'dog', animalCount: 1, description: 'Puppy fell into an open construction pit, about 2 metres deep. Water at the bottom.', needsMedical: 'unsure', location: { lat: 12.9011, lng: 77.6872, approximate: false, locality: 'Sarjapur Road', landmark: 'Construction site opposite the school' }, status: 'volunteer_assigned', severity: 'critical', assignedRescuer: { id: 'res-4', name: 'Kavya S.' }, mins: 58, photoIds: ['dog-10'], history: ['received', 'assessment_pending', 'reviewed', 'volunteer_requested', 'volunteer_assigned'] },
  { id: 'inc-12', caseId: 'DEMO-RQ-0112', category: 'abandoned', animalType: 'cat', animalCount: 3, description: 'Mother cat and two kittens left behind after tenants moved out. Kittens look about 6 weeks old.', needsMedical: 'no', location: { lat: 12.9905, lng: 77.5531, approximate: true, locality: 'Rajajinagar' }, status: 'received', mins: 12, photoIds: ['cat-3'], history: ['received'] },
  { id: 'inc-13', caseId: 'DEMO-RQ-0113', category: 'injured', animalType: 'cat', animalCount: 1, description: 'Young cat hit by a car, cannot stand. Kept it in a box with water.', needsMedical: 'yes', location: { lat: 12.9404, lng: 77.5741, approximate: false, locality: 'Basavanagudi', landmark: 'Bull Temple Road' }, status: 'closed', severity: 'low', mins: 4300, photoIds: ['cat-8'], history: ['received', 'assessment_pending', 'reviewed', 'closed'] },
  { id: 'inc-14', caseId: 'DEMO-RQ-0114', category: 'danger', animalType: 'dog', animalCount: 1, description: 'Dog repeatedly running into traffic on the highway shoulder, looks disoriented.', needsMedical: 'unsure', location: { lat: 12.8461, lng: 77.6611, approximate: false, locality: 'Electronic City', landmark: 'Phase 1 toll plaza' }, status: 'assessment_pending', severity: 'high', mins: 9, photoIds: ['dog-7'], history: ['received', 'assessment_pending'] },
];

const TITLES: Record<IncidentStatus, string> = {
  unknown: 'Imported report',
  received: 'Report received',
  assessment_pending: 'Sent for AI-assisted assessment',
  reviewed: 'Priority reviewed by a rescuer',
  volunteer_requested: 'Nearby volunteers requested',
  volunteer_assigned: 'Volunteer accepted the case',
  in_progress: 'Rescue team on site',
  at_vet: 'Transferred to a vet clinic',
  resolved: 'Animal treated and safe',
  closed: 'Case closed',
};
const NOTES: Partial<Record<IncidentStatus, string>> = {
  received: 'Thank you. Your report is in the rescue queue.',
  reviewed: 'Priority confirmed by a verified rescuer.',
  volunteer_assigned: 'A verified volunteer is heading to the location.',
  in_progress: 'Rescuer has reached the animal and is securing it.',
  at_vet: 'Animal admitted for treatment.',
  resolved: 'Treatment complete. The animal is recovering.',
};

export function seedIncidents() {
  const incidents: Incident[] = [];
  const timelines: Record<string, TimelineEvent[]> = {};
  for (const s of S) {
    const { mins, photoIds, history, ...rest } = s;
    const step = Math.max(4, Math.floor(mins / (history.length + 1)));
    const events = history.map((st, i) => ({
      id: `${s.id}-ev-${i}`,
      caseId: s.caseId,
      status: st,
      at: ago(mins - i * step),
      title: TITLES[st],
      note: NOTES[st],
      actor: i === 0 ? 'Reporter' : st === 'volunteer_assigned' || st === 'in_progress' ? rest.assignedRescuer?.name : 'ResQLink team',
    }));
    incidents.push({
      ...rest,
      reporterId: s.id === 'inc-1' || s.id === 'inc-12' ? 'demo-user' : 'someone-else',
      photos: demoPhotos(...photoIds),
      reportedAt: ago(mins),
      updatedAt: events[events.length - 1].at,
    });
    timelines[s.caseId] = events;
  }
  return { incidents, timelines };
}

export function seedAssessments(incidents: Incident[]): Record<string, Assessment> {
  const reasonsBy: Record<string, string[]> = {
    injured: ['Report describes an injury and asks for medical attention', 'Animal is reported as unable to move normally'],
    trapped: ['Animal is described as trapped and cannot free itself', 'Rescue may need equipment (ladder, rope, drain access)'],
    danger: ['Immediate threat described (traffic, people, live wires)', 'Delay increases risk to the animal and the public'],
    abandoned: ['Young or dependent animals without a caregiver', 'No visible injury described'],
    other: ['Animal confined without food or water access', 'No injury described yet'],
  };
  const out: Record<string, Assessment> = {};
  for (const i of incidents) {
    if (!i.severity) continue;
    const reviewed = !['received', 'assessment_pending'].includes(i.status);
    out[i.caseId] = {
      caseId: i.caseId,
      suggested: i.severity,
      confidence: i.severity === 'critical' ? 0.86 : 0.74,
      reasons: [...(reasonsBy[i.category] ?? []), i.photos.length ? 'Photo attached and considered' : 'No photo attached'],
      model: 'demo-assessor',
      createdAt: i.reportedAt,
      review: reviewed ? { state: 'confirmed', by: 'Meera K.', at: i.updatedAt, finalSeverity: i.severity } : { state: 'pending' },
    };
  }
  return out;
}
