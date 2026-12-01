import type {
  AdoptionListing,
  AppNotification,
  Assessment,
  Campaign,
  CommunityPost,
  Facility,
  Incident,
  LostFoundListing,
  Rescuer,
  RescuerApplication,
  TimelineEvent,
  VetRequest,
  VolunteerMatch,
} from '@/types/domain';
import { seedIncidents, seedAssessments } from './incidents';
import { seedFacilities, seedRescuers } from './people';
import { seedAdoptions, seedCampaigns, seedCommunity, seedLostFound } from './community';
import { ago } from './time';
import { demoPhotos } from '../photos';

export interface DemoDB {
  version: 3;
  createdAt: string;
  counters: { case: number };
  incidents: Incident[];
  timelines: Record<string, TimelineEvent[]>;
  assessments: Record<string, Assessment>;
  /** caseId -> decisions on duplicate candidates: candidateCaseId -> decision */
  duplicateDecisions: Record<string, Record<string, 'linked' | 'separate'>>;
  invites: Record<string, Record<string, VolunteerMatch['invite']>>;
  vetRequests: Record<string, VetRequest[]>;
  rescuers: Rescuer[];
  facilities: Facility[];
  community: CommunityPost[];
  lostFound: LostFoundListing[];
  adoptions: AdoptionListing[];
  campaigns: Campaign[];
  notifications: AppNotification[];
  /** Rescuer applications (verification workflow). */
  applications: RescuerApplication[];
  /** caseId -> tracking code given to the reporter (lets a guest follow their own report). */
  trackingCodes: Record<string, string>;
}

function seedApplications(): RescuerApplication[] {
  return [
    {
      id: 'app-1', userId: 'demo-applicant', fullName: 'Ravi T.', phone: '98450 12345', email: 'ravi@example.com', kind: 'individual',
      serviceArea: 'Yelahanka', serviceAreaPoint: { lat: 13.1, lng: 77.596 }, yearsExperience: 3,
      experience: 'Feeds and watches over about 20 community dogs near Yelahanka New Town. Has taken injured dogs to the government vet hospital and helped with two sterilisation drives.',
      previousCases: 'Dog hit by a bike near the bus depot (2025), taken to the vet and fostered for 3 weeks. Kitten stuck in a drain pipe, freed with the BBMP team.',
      training: 'Basic animal first aid workshop (2024)', skills: ['Dog handling', 'First aid', 'Transport (bike)'], availabilityNote: 'Evenings and weekends',
      evidence: [ { name: 'Foster dog after treatment.jpg', kind: 'photo', url: demoPhotos('care-1')[0]?.url }, { name: 'First aid workshop certificate.pdf', kind: 'document' } ],
      submittedAt: ago(180), state: 'pending',
    },
    {
      id: 'app-2', userId: 'user-farah', fullName: 'Farah A.', phone: '99001 23456', kind: 'individual',
      serviceArea: 'Frazer Town', serviceAreaPoint: { lat: 12.995, lng: 77.613 }, yearsExperience: 2,
      experience: 'Runs a feeding route for cats and dogs around Frazer Town and fosters kittens.',
      previousCases: 'Fostered and rehomed 6 kittens in 2025. Helped trap and sterilise a colony of 9 cats.',
      skills: ['Feeding', 'Fostering', 'Cat handling'], evidence: [ { name: 'Kittens in foster.jpg', kind: 'photo', url: demoPhotos('cat-3')[0]?.url } ],
      submittedAt: ago(1500), state: 'pending', rescuerId: 'res-7',
    },
    {
      id: 'app-3', userId: 'user-sandeep', fullName: 'Sandeep V.', phone: '90080 55443', kind: 'individual',
      serviceArea: 'Electronic City', yearsExperience: 0, experience: 'Wants to start helping animals near my office.', previousCases: 'None yet.',
      skills: ['Transport (car)'], evidence: [], submittedAt: ago(5000), state: 'rejected', reviewedAt: ago(4000), reviewedBy: 'Demo admin',
      rejectionReason: 'Please volunteer with a verified rescuer for a few cases first, then reapply with their reference.',
    },
    {
      id: 'app-4', userId: 'res-1', fullName: 'Meera K.', phone: '98860 00001', kind: 'individual', serviceArea: 'Koramangala', yearsExperience: 6,
      experience: 'Weekend rescuer and foster parent for injured indies.', previousCases: '64 completed rescues logged with ResQLink partners.',
      training: 'Wound care course, CUPA (2022)', skills: ['First aid', 'Dog handling', 'Transport (car)'], evidence: [],
      submittedAt: ago(90000), state: 'verified', reviewedAt: ago(88000), reviewedBy: 'ResQLink team', rescuerId: 'res-1',
    },
    {
      id: 'app-5', userId: 'res-4', fullName: 'Kavya S.', phone: '98860 00004', kind: 'individual', serviceArea: 'Sarjapur Road', yearsExperience: 4,
      experience: 'Climbing and drain rescues, cat handling.', previousCases: '37 completed rescues.', skills: ['Climbing / heights', 'Cat handling', 'First aid'], evidence: [],
      submittedAt: ago(70000), state: 'verified', reviewedAt: ago(69000), reviewedBy: 'ResQLink team', rescuerId: 'res-4',
    },
  ];
}

export function seed(): DemoDB {
  const { incidents, timelines } = seedIncidents();
  // Assignment workflow: claimed cases are 'assigned', reviewed-but-unclaimed are 'open', new ones are held for review.
  for (const i of incidents) {
    if (i.assignedRescuer) i.assignment = { state: 'assigned', assignedAt: i.updatedAt, assignedVia: 'admin' };
    else if (i.status === 'reviewed' || i.status === 'volunteer_requested') i.assignment = { state: 'open', releasedAt: i.updatedAt, releasedBy: 'Demo admin' };
    else if (i.status === 'received' || i.status === 'assessment_pending') i.assignment = { state: 'held' };
  }
  const rescuers = seedRescuers().map((r) => ({ ...r, verification: r.verified ? ('verified' as const) : ('pending' as const) }));
  return {
    version: 3,
    createdAt: new Date().toISOString(),
    counters: { case: 200 },
    incidents,
    timelines,
    assessments: seedAssessments(incidents),
    duplicateDecisions: {},
    invites: {
      'DEMO-RQ-0101': { 'res-1': { state: 'accepted', at: ago(20) }, 'res-6': { state: 'declined', at: ago(25) } },
      'DEMO-RQ-0105': { 'res-9': { state: 'pending', at: ago(10) } },
    },
    vetRequests: {
      'DEMO-RQ-0106': [{ id: 'vr-1', caseId: 'DEMO-RQ-0106', facility: { id: 'fac-4', name: 'Jayanagar Small Animal Clinic', locality: 'Jayanagar' }, state: 'accepted', at: ago(120), note: 'Admitted for paw treatment.' }],
    },
    rescuers,
    facilities: seedFacilities(),
    community: seedCommunity(),
    lostFound: seedLostFound(),
    adoptions: seedAdoptions(),
    campaigns: seedCampaigns(),
    notifications: [
      { id: 'n-1', category: 'rescue', title: 'Volunteer assigned to DEMO-RQ-0101', body: 'Meera K. accepted your report about the limping dog in Koramangala.', at: ago(20), read: false, link: '/cases/DEMO-RQ-0101' },
      { id: 'n-2', category: 'community', title: 'New reply on your post', body: 'Nikhil P. replied to “Urgent: blood donor dog needed”.', at: ago(30), read: false, link: '/community/post-1' },
      { id: 'n-3', category: 'clinic', title: 'Clinic accepted a case', body: 'Jayanagar Small Animal Clinic admitted DEMO-RQ-0106.', at: ago(120), read: true, link: '/cases/DEMO-RQ-0106' },
      { id: 'n-4', category: 'listing', title: 'Possible match for a lost dog', body: 'A found dog in Koramangala may match “Coco”.', at: ago(400), read: true, link: '/lost-found/lf-1' },
      { id: 'n-6', category: 'volunteer', title: 'New rescuer application', body: 'Ravi T. applied to become a rescuer in Yelahanka.', at: ago(180), read: false, link: '/admin' },
      { id: 'n-5', category: 'volunteer', title: 'Help requested nearby', body: 'A trapped kitten in Indiranagar needs a volunteer.', at: ago(15), read: false, link: '/cases/DEMO-RQ-0102' },
    ],
    applications: seedApplications(),
    trackingCodes: { 'DEMO-RQ-0101': 'KTB7Q2', 'DEMO-RQ-0112': 'MWX4P9' },
  };
}
