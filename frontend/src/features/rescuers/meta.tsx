import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/cn';
import { initials } from '@/features/community/kit';
import type { Availability, Rescuer } from '@/types/domain';

export const AVAILABILITY: Record<Availability, { label: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  available: { label: 'Available', tone: 'ok' },
  busy: { label: 'Busy', tone: 'warn' },
  offline: { label: 'Offline', tone: 'neutral' },
};

export const KIND_LABEL: Record<Rescuer['kind'], string> = { individual: 'Individual', organisation: 'Organisation' };

export function AvailabilityBadge({ value, className }: { value: Availability; className?: string }) {
  const a = AVAILABILITY[value];
  return (
    <Badge tone={a.tone} className={className}>
      <span className={cn('size-2 rounded-full bg-current', value === 'available' && 'motion-safe:animate-pulse')} aria-hidden />
      {a.label}
    </Badge>
  );
}

const AVATAR_FILLS = ['bg-peach', 'bg-butter', 'bg-pistachio', 'bg-powder', 'bg-rose', 'bg-apricot'];

export function Avatar({ rescuer, size = 'md' }: { rescuer: Rescuer; size?: 'md' | 'lg' }) {
  const fill = AVATAR_FILLS[[...rescuer.id].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_FILLS.length];
  return (
    <span
      className={cn(
        'grid shrink-0 place-items-center border-2 border-ink font-display font-semibold',
        rescuer.kind === 'organisation' ? 'rounded-2xl' : 'rounded-full',
        size === 'lg' ? 'size-24 text-4xl' : 'size-14 text-xl',
        fill,
      )}
      aria-hidden
    >
      {initials(rescuer.displayName)}
    </span>
  );
}

export const freeCapacity = (r: Rescuer) => Math.max(0, r.capacity - r.activeCases);
