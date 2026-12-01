import type { Facility, Rescuer } from '@/types/domain';
import { demoPhoto } from '../photos';

const area = (lat: number, lng: number, locality: string) => ({ lat, lng, locality, approximate: true });

export function seedRescuers(): Rescuer[] {
  return [
    { id: 'res-1', displayName: 'Meera K.', kind: 'individual', skills: ['First aid', 'Dog handling', 'Transport (car)'], locality: 'Koramangala', area: area(12.936, 77.62, 'Koramangala'), availability: 'available', capacity: 3, activeCases: 1, verified: true, rescuesCompleted: 64, bio: 'Weekend rescuer and foster parent for injured indies.' },
    { id: 'res-2', displayName: 'Whitefield Paws Collective', kind: 'organisation', skills: ['Ambulance', 'Surgery referrals', 'Fostering'], locality: 'Whitefield', area: area(12.968, 77.745, 'Whitefield'), availability: 'busy', capacity: 8, activeCases: 7, verified: true, rescuesCompleted: 410, bio: 'Volunteer group with a rescue van covering east Bangalore.' },
    { id: 'res-3', displayName: 'Hebbal Animal Aid', kind: 'organisation', skills: ['Large animals', 'Ambulance', 'Wound care'], locality: 'Hebbal', area: area(13.034, 77.594, 'Hebbal'), availability: 'available', capacity: 6, activeCases: 3, verified: true, rescuesCompleted: 288 },
    { id: 'res-4', displayName: 'Kavya S.', kind: 'individual', skills: ['Climbing / heights', 'Cat handling', 'First aid'], locality: 'Sarjapur Road', area: area(12.905, 77.68, 'Sarjapur Road'), availability: 'available', capacity: 2, activeCases: 1, verified: true, rescuesCompleted: 37 },
    { id: 'res-5', displayName: 'Arjun R.', kind: 'individual', skills: ['Bird rescue', 'Transport (bike)'], locality: 'Jayanagar', area: area(12.928, 77.588, 'Jayanagar'), availability: 'busy', capacity: 2, activeCases: 2, verified: true, rescuesCompleted: 52 },
    { id: 'res-6', displayName: 'Nikhil P.', kind: 'individual', skills: ['Dog handling', 'Transport (car)'], locality: 'Indiranagar', area: area(12.975, 77.638, 'Indiranagar'), availability: 'available', capacity: 2, activeCases: 0, verified: true, rescuesCompleted: 19 },
    { id: 'res-7', displayName: 'Farah A.', kind: 'individual', skills: ['Feeding', 'Fostering', 'Cat handling'], locality: 'Frazer Town', area: area(12.995, 77.613, 'Frazer Town'), availability: 'available', capacity: 3, activeCases: 1, verified: false, rescuesCompleted: 8 },
    { id: 'res-8', displayName: 'South Bangalore Rescue Circle', kind: 'organisation', skills: ['Drain & pit rescue', 'Ropes', 'Ambulance'], locality: 'JP Nagar', area: area(12.907, 77.588, 'JP Nagar'), availability: 'available', capacity: 5, activeCases: 2, verified: true, rescuesCompleted: 196 },
    { id: 'res-9', displayName: 'Rohan D.', kind: 'individual', skills: ['Monkey handling', 'Climbing / heights'], locality: 'Malleshwaram', area: area(13.0, 77.568, 'Malleshwaram'), availability: 'offline', capacity: 1, activeCases: 0, verified: true, rescuesCompleted: 23 },
    { id: 'res-10', displayName: 'Divya M.', kind: 'individual', skills: ['First aid', 'Feeding'], locality: 'HSR Layout', area: area(12.913, 77.642, 'HSR Layout'), availability: 'available', capacity: 2, activeCases: 0, verified: true, rescuesCompleted: 14 },
  ];
}

const pt = (lat: number, lng: number, locality: string) => ({ lat, lng, locality, approximate: false });

export function seedFacilities(): Facility[] {
  return [
    { id: 'fac-1', name: 'Koramangala Companion Vet Clinic', type: 'vet', services: ['Emergency care', 'Surgery', 'X-ray', 'Vaccination'], locality: 'Koramangala', address: '5th Block, 80 Feet Road', hours: '8 am – 10 pm', emergency24h: false, verified: true, location: pt(12.9346, 77.6192, 'Koramangala'), photo: demoPhoto('vet-1') },
    { id: 'fac-2', name: 'Indiranagar Pet Hospital (24h)', type: 'vet', services: ['24-hour emergency', 'ICU', 'Surgery', 'Blood bank'], locality: 'Indiranagar', address: '100 Feet Road', hours: 'Open 24 hours', emergency24h: true, verified: true, location: pt(12.9719, 77.6412, 'Indiranagar'), photo: demoPhoto('vet-2') },
    { id: 'fac-3', name: 'Hebbal Large Animal Care Centre', type: 'vet', services: ['Large animals', 'Wound care', 'Ambulance'], locality: 'Hebbal', address: 'Bellary Road', verified: true, emergency24h: null, location: pt(13.0402, 77.5927, 'Hebbal') },
    { id: 'fac-4', name: 'Jayanagar Bird & Small Animal Clinic', type: 'vet', services: ['Birds', 'Small animals', 'Wound care'], locality: 'Jayanagar', address: '9th Block', hours: '9 am – 8 pm', verified: true, emergency24h: false, location: pt(12.9218, 77.5899, 'Jayanagar') },
    { id: 'fac-5', name: 'Whitefield Community Shelter', type: 'shelter', services: ['Shelter', 'Recovery kennels', 'Adoption'], locality: 'Whitefield', address: 'Varthur Road', verified: true, location: pt(12.9625, 77.7426, 'Whitefield'), photo: demoPhoto('shelter-1') },
    { id: 'fac-6', name: 'Yelahanka Recovery Shelter', type: 'shelter', services: ['Shelter', 'Physiotherapy', 'Long-term care'], locality: 'Yelahanka', address: 'New Town', verified: false, location: pt(13.0997, 77.5934, 'Yelahanka'), photo: demoPhoto('shelter-2') },
    { id: 'fac-7', name: 'HSR Pet Boarding & Daycare', type: 'boarding', services: ['Boarding', 'Foster support'], locality: 'HSR Layout', address: 'Sector 2', hours: '7 am – 9 pm', verified: true, location: pt(12.9108, 77.6503, 'HSR Layout') },
    { id: 'fac-8', name: 'Malleshwaram Vet Clinic', type: 'vet', services: ['General care', 'Vaccination', 'Sterilisation'], locality: 'Malleshwaram', address: '15th Cross', hours: '9 am – 9 pm', verified: true, emergency24h: false, location: pt(13.0058, 77.5682, 'Malleshwaram') },
    { id: 'fac-9', name: 'Bannerghatta Road Animal Rescue Trust', type: 'ngo', services: ['Rescue', 'Ambulance', 'Sterilisation drives'], locality: 'Bannerghatta Road', verified: true, location: pt(12.8891, 77.5975, 'Bannerghatta Road'), photo: demoPhoto('shelter-3') },
    { id: 'fac-10', name: 'Marathahalli Emergency Vets', type: 'vet', services: ['24-hour emergency', 'Surgery', 'X-ray'], locality: 'Marathahalli', address: 'Outer Ring Road', hours: 'Open 24 hours', emergency24h: true, verified: true, location: pt(12.9562, 77.7012, 'Marathahalli') },
  ];
}
