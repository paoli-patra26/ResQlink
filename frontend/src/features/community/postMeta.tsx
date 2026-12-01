import { Car, CheckCircle2, CircleDot, Compass, Droplet, Lock, MessageCircle, Package, Users, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/cn';
import type { Tone } from '@/config/status';
import type { CommunityCategory, CommunityPost } from '@/types/domain';

export const POST_STATUS: Record<CommunityPost['status'], { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'peach' },
  fulfilled: { label: 'Fulfilled', tone: 'ok' },
  closed: { label: 'Closed', tone: 'neutral' },
};

export const CATEGORY_TONE: Record<CommunityCategory, Tone> = {
  blood_donor: 'danger',
  transport: 'info',
  feeding: 'warn',
  guidance: 'info',
  volunteer: 'ok',
  supplies: 'warn',
  other: 'neutral',
};

export const CATEGORY_ICON: Record<CommunityCategory, LucideIcon> = {
  blood_donor: Droplet,
  transport: Car,
  feeding: UtensilsCrossed,
  guidance: Compass,
  volunteer: Users,
  supplies: Package,
  other: MessageCircle,
};

/** Soft grounds for category emblems (token fills only). */
const GROUND: Record<CommunityCategory, string> = {
  blood_donor: 'bg-rose',
  transport: 'bg-powder',
  feeding: 'bg-butter',
  guidance: 'bg-powder',
  volunteer: 'bg-pistachio',
  supplies: 'bg-butter',
  other: 'bg-peach',
};

/** Round category emblem: a soft tint inside a 2px ink outline with a hairline keyline. */
export function CategoryEmblem({ category, size = 'md', className }: { category: CommunityCategory; size?: 'sm' | 'md'; className?: string }) {
  const Icon = CATEGORY_ICON[category] ?? MessageCircle;
  return (
    <span className={cn('relative grid shrink-0 place-items-center rounded-full border-2 border-ink text-ink', GROUND[category] ?? 'bg-peach', size === 'md' ? 'size-12' : 'size-10', className)} aria-hidden>
      <span className="pointer-events-none absolute inset-[3px] rounded-full border border-ink/15" />
      <Icon className={size === 'md' ? 'size-5' : 'size-4'} />
    </span>
  );
}

export function PostStatusBadge({ status }: { status: CommunityPost['status'] }) {
  const s = POST_STATUS[status];
  const Icon = status === 'open' ? CircleDot : status === 'fulfilled' ? CheckCircle2 : Lock;
  return (
    <Badge tone={s.tone} className="ring-1 ring-ink/20" icon={<Icon className="size-3.5" aria-hidden />}>
      {s.label}
    </Badge>
  );
}
