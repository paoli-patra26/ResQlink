import { Doghouse, HandHeart, HouseHeart, Stethoscope, type LucideIcon } from 'lucide-react';
import { FACILITY_TYPE } from '@/config/status';
import type { FacilityType } from '@/types/domain';

/** Per-type presentation: line icon, plural tab label and the soft tint used behind it. */
export const TYPE_META: Record<FacilityType, { icon: LucideIcon; plural: string; tint: string; tintSoft: string }> = {
  vet: { icon: Stethoscope, plural: 'Vet clinics', tint: 'bg-powder', tintSoft: 'bg-powder/55' },
  shelter: { icon: HouseHeart, plural: 'Shelters', tint: 'bg-peach', tintSoft: 'bg-peach/80' },
  boarding: { icon: Doghouse, plural: 'Boarding', tint: 'bg-butter', tintSoft: 'bg-butter/55' },
  ngo: { icon: HandHeart, plural: 'Rescue groups', tint: 'bg-pistachio', tintSoft: 'bg-pistachio/55' },
};

export const FACILITY_TYPES = Object.keys(FACILITY_TYPE) as FacilityType[];
