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
  TimelineEvent,
  VetRequest,
  VolunteerMatch,
} from '@/types/domain';
import { seedIncidents, seedAssessments } from './incidents';
import { seedFacilities, seedRescuers } from './people';
import { seedAdoptions, seedCampaigns, seedCommunity, seedLostFound } from './community';
import { ago } from './time';

export interface DemoDB {
  version: 1;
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
}

export function seed(): DemoDB {
  const { incidents, timelines } = seedIncidents();
  return {
    version: 1,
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
      'DEMO-RQ-0106': [{ id: 'vr-1', caseId: 'DEMO-RQ-0106', facility: { id: 'fac-4', name: 'Jayanagar Bird & Small Animal Clinic', locality: 'Jayanagar' }, state: 'accepted', at: ago(120), note: 'Admitted for wing treatment.' }],
    },
    rescuers: seedRescuers(),
    facilities: seedFacilities(),
    community: seedCommunity(),
    lostFound: seedLostFound(),
    adoptions: seedAdoptions(),
    campaigns: seedCampaigns(),
    notifications: [
      { id: 'n-1', category: 'rescue', title: 'Volunteer assigned to DEMO-RQ-0101', body: 'Meera K. accepted your report about the limping dog in Koramangala.', at: ago(20), read: false, link: '/cases/DEMO-RQ-0101' },
      { id: 'n-2', category: 'community', title: 'New reply on your post', body: 'Nikhil P. replied to “Urgent: blood donor dog needed”.', at: ago(30), read: false, link: '/community/post-1' },
      { id: 'n-3', category: 'clinic', title: 'Clinic accepted a case', body: 'Jayanagar Bird & Small Animal Clinic admitted DEMO-RQ-0106.', at: ago(120), read: true, link: '/cases/DEMO-RQ-0106' },
      { id: 'n-4', category: 'listing', title: 'Possible match for a lost dog', body: 'A found dog in Koramangala may match “Coco”.', at: ago(400), read: true, link: '/lost-found/lf-1' },
      { id: 'n-5', category: 'volunteer', title: 'Help requested nearby', body: 'A trapped kitten in Indiranagar needs a volunteer.', at: ago(15), read: false, link: '/cases/DEMO-RQ-0102' },
    ],
  };
}
