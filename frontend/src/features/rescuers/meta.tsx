import { useState } from 'react';
import { CircleCheck, Clock3, MoonStar } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/cn';
import { initials } from '@/features/community/kit';
import type { Availability, Rescuer } from '@/types/domain';

export const AVAILABILITY: Record<Availability, { label: string; hint: string; tone: 'ok' | 'warn' | 'neutral'; Icon: typeof CircleCheck }> = {
  available: { label: 'Available', hint: 'Can take a case now', tone: 'ok', Icon: CircleCheck },
  busy: { label: 'Busy', hint: 'On a case or at capacity', tone: 'warn', Icon: Clock3 },
  offline: { label: 'Offline', hint: 'Not taking cases right now', tone: 'neutral', Icon: MoonStar },
};

export const KIND_LABEL: Record<Rescuer['kind'], string> = { individual: 'Individual rescuer', organisation: 'Rescue organisation' };

/** Icon + text, so the state never relies on colour alone. */
export function AvailabilityBadge({ value, className }: { value: Availability; className?: string }) {
  const a = AVAILABILITY[value] ?? AVAILABILITY.offline;
  return (
    <Badge tone={a.tone} className={cn('ring-1 ring-ink/15', className)} icon={<a.Icon className="size-3.5" aria-hidden />}>
      {a.label}
    </Badge>
  );
}

/** A public rescuer counts as verified only with an explicit verified state (or the legacy flag). */
export const isVerified = (r: Pick<Rescuer, 'verification' | 'verified'>) => (r.verification ? r.verification === 'verified' : r.verified);

/** Soft, deterministic grounds for monograms: calm tints, never random gradients. */
const GROUNDS = ['bg-peach', 'bg-butter', 'bg-pistachio', 'bg-powder', 'bg-rose'];
const groundFor = (id: string) => GROUNDS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % GROUNDS.length];

const SIZES = {
  md: { frame: 'size-[76px]', text: 'text-[28px]', tag: 'size-7 -right-1 -bottom-1', icon: 'size-3.5' },
  lg: { frame: 'size-28 md:size-32', text: 'text-5xl', tag: 'size-9 right-0 bottom-0', icon: 'size-4' },
} as const;

/**
 * Rescuer portrait. Individuals sit in a circle, organisations in an arch (a doorway: a place
 * animals are brought to). 2px ink outline with a hairline inner keyline. Real photo when
 * present, otherwise an italic Fraunces monogram on a soft tint. A small round "collar tag"
 * carries the availability icon (and wags on card hover).
 */
export function Portrait({ rescuer, size = 'md', showTag = true, className }: { rescuer: Rescuer; size?: 'md' | 'lg'; showTag?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  const s = SIZES[size];
  const shape = rescuer.kind === 'organisation' ? 'rounded-t-full rounded-b-[18px]' : 'rounded-full';
  const a = AVAILABILITY[rescuer.availability] ?? AVAILABILITY.offline;
  const hasPhoto = Boolean(rescuer.photo) && !failed;
  return (
    <span className={cn('relative inline-block shrink-0', className)} aria-hidden>
      <span className={cn('relative block overflow-hidden border-2 border-ink', shape, s.frame, !hasPhoto && groundFor(rescuer.id))}>
        {hasPhoto ? (
          <img src={rescuer.photo!.url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-full w-full object-cover" />
        ) : (
          <span className={cn('grid h-full w-full place-items-center font-display font-medium italic text-ink', s.text)}>{initials(rescuer.displayName)}</span>
        )}
        <span className={cn('pointer-events-none absolute inset-[3px] border border-ink/15', shape)} />
      </span>
      {showTag && (
        <span className={cn('wag-target absolute grid place-items-center rounded-full border-2 border-ink bg-surface text-ink', s.tag)}>
          <a.Icon className={s.icon} />
        </span>
      )}
    </span>
  );
}

export const freeCapacity = (r: Rescuer) => Math.max(0, r.capacity - r.activeCases);

/** Skill list for the application form (no invented certifications). */
export const SKILL_OPTIONS = [
  'Dog handling',
  'Cat handling',
  'First aid',
  'Wound care',
  'Transport (car)',
  'Transport (bike)',
  'Fostering',
  'Climbing / heights',
  'Drain & pit rescue',
  'Feeding',
  'Night rescues',
  'Sterilisation drives',
] as const;
