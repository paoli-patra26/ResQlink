import { HeartHandshake } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/cn';
import type { LostFoundListing } from '@/types/domain';

/** Lost = rose fill, Found = pistachio fill. Always ink text. */
export function KindBadge({ kind, className }: { kind: LostFoundListing['kind']; className?: string }) {
  return (
    <Badge className={cn('border-2 border-ink text-ink', kind === 'lost' ? 'bg-rose' : 'bg-pistachio', className)}>
      {kind === 'lost' ? 'Lost' : 'Found'}
    </Badge>
  );
}

export function ListingStatusBadge({ status }: { status: LostFoundListing['status'] }) {
  if (status === 'reunited')
    return (
      <Badge tone="ok" icon={<HeartHandshake className="size-3.5" aria-hidden />}>
        Reunited
      </Badge>
    );
  if (status === 'closed') return <Badge>Closed</Badge>;
  return null;
}

export function listingTitle(l: LostFoundListing) {
  if (l.name) return l.name;
  return l.kind === 'found' ? `Found ${l.animalType === 'other' ? 'animal' : l.animalType}` : `Missing ${l.animalType === 'other' ? 'animal' : l.animalType}`;
}
