import { useState } from 'react';
import { HeartHandshake } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { ANIMAL_TYPE, animalLabel } from '@/config/status';
import { cn } from '@/lib/cn';
import type { LostFoundListing } from '@/types/domain';

/** One place for the three kinds, so they are never blurred into one status. */
export const LF_KIND: Record<LostFoundListing['kind'], { label: string; fill: string; dateLabel: string; titleNoun: string; hint: string }> = {
  lost: { label: 'Lost', fill: 'bg-rose', dateLabel: 'Missing since', titleNoun: 'Missing', hint: 'An owner is looking for their pet' },
  found: { label: 'Found', fill: 'bg-pistachio', dateLabel: 'Found on', titleNoun: 'Found', hint: 'Someone found a pet that may have a home' },
  abandoned: { label: 'Abandoned', fill: 'bg-butter', dateLabel: 'Seen abandoned on', titleNoun: 'Abandoned', hint: 'An animal left behind that needs a safe place' },
};

/** Lost = rose, Found = pistachio, Abandoned = butter. Always ink text, always a word (never colour alone). */
export function KindBadge({ kind, className }: { kind: LostFoundListing['kind']; className?: string }) {
  const k = LF_KIND[kind] ?? LF_KIND.found;
  return <Badge className={cn('border-2 border-ink text-ink', k.fill, className)}>{k.label}</Badge>;
}

/** Which kinds a listing should be compared with when looking for matches. */
export const matchKinds = (kind: LostFoundListing['kind']): LostFoundListing['kind'][] => (kind === 'lost' ? ['found', 'abandoned'] : ['lost']);

export function ListingStatusBadge({ status, className }: { status: LostFoundListing['status']; className?: string }) {
  if (status === 'reunited')
    return (
      <Badge tone="ok" className={cn('ring-1 ring-ink/20', className)} icon={<HeartHandshake className="size-3.5" aria-hidden />}>
        Reunited
      </Badge>
    );
  if (status === 'closed') return <Badge className={className}>Closed</Badge>;
  return null;
}

/** Lower-case noun for any animal value, including older records and unknown values. */
export function animalNoun(t: string | undefined) {
  if (!t || t === 'other' || !(t in ANIMAL_TYPE)) return 'animal';
  return animalLabel(t).toLowerCase();
}

export function listingTitle(l: LostFoundListing) {
  if (l.name) return l.name;
  return `${(LF_KIND[l.kind] ?? LF_KIND.found).titleNoun} ${animalNoun(l.animalType)}`;
}

const SHAPES = {
  /** A soft dome: the top corners sweep up like a doorway. */
  dome: 'rounded-t-[50%_34%] rounded-b-[18px]',
  soft: 'rounded-[18px]',
} as const;

/**
 * Shaped photo frame for listings: 2px ink outline with a hairline inner keyline. Natural photo
 * when present; otherwise a calm tinted ground with an italic initial (no generic placeholder).
 */
export function ListingFrame({
  listing: l,
  shape = 'dome',
  className,
  priority,
  photoIndex = 0,
  dim,
}: {
  listing: LostFoundListing;
  shape?: keyof typeof SHAPES;
  className?: string;
  priority?: boolean;
  photoIndex?: number;
  dim?: boolean;
}) {
  const photo = l.photos[photoIndex] ?? l.photos[0];
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = photo && failed !== photo.url;
  const ground = (LF_KIND[l.kind] ?? LF_KIND.found).fill;
  const s = SHAPES[shape];
  return (
    <div className={cn('relative overflow-hidden border-2 border-ink', s, !showPhoto && ground, className)}>
      {showPhoto ? (
        <img
          src={photo.url}
          alt={photo.alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(photo.url)}
          className={cn('h-full w-full object-cover transition-transform duration-500 ease-[var(--ease-out-soft)] group-hover:scale-[1.03]', dim && 'grayscale-[45%]')}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-center" role="img" aria-label={`No photo of ${listingTitle(l)}`}>
          <span className="font-display text-6xl font-medium text-ink/70 italic">{listingTitle(l).charAt(0)}</span>
          <span className="label-caps text-ink-muted">No photo yet</span>
        </div>
      )}
      <span className={cn('pointer-events-none absolute inset-[4px] border border-bg/50', s)} aria-hidden />
    </div>
  );
}
