import { Badge } from '@/components/ui/Badge';
import type { Tone } from '@/config/status';
import type { AdoptionListing } from '@/types/domain';

export const LISTING_TYPE: Record<AdoptionListing['listingType'], { label: string; badge: string; tone: Tone }> = {
  adoption: { label: 'Adopt', badge: 'For adoption', tone: 'peach' },
  foster: { label: 'Foster', badge: 'Foster needed', tone: 'info' },
  rehoming: { label: 'Rehoming', badge: 'Rehoming', tone: 'warn' },
};

export const GENDER: Record<AdoptionListing['gender'], string> = { male: 'Male', female: 'Female', unknown: 'Gender unknown' };

export type AgeBand = 'young' | 'junior' | 'adult';
export const AGE_BANDS: Record<AgeBand, { label: string; test: (m: number) => boolean }> = {
  young: { label: 'Puppy / kitten (under 12 months)', test: (m) => m < 12 },
  junior: { label: 'Young (1–3 yrs)', test: (m) => m >= 12 && m < 36 },
  adult: { label: 'Adult (3+ yrs)', test: (m) => m >= 36 },
};

export function displayName(l: AdoptionListing) {
  return l.name ?? 'Unnamed friend';
}

export function TypeBadge({ type, className }: { type: AdoptionListing['listingType']; className?: string }) {
  const t = LISTING_TYPE[type];
  return (
    <Badge tone={t.tone} className={className}>
      {t.badge}
    </Badge>
  );
}

export function AvailabilityBadge({ status, className }: { status: AdoptionListing['status']; className?: string }) {
  if (status === 'available') return null;
  return <Badge className={`bg-ink text-bg ${className ?? ''}`}>{status === 'reserved' ? 'Reserved' : 'Adopted'}</Badge>;
}
