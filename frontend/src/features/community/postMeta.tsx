import { CheckCircle2, CircleDot, Lock } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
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

export function PostStatusBadge({ status }: { status: CommunityPost['status'] }) {
  const s = POST_STATUS[status];
  const Icon = status === 'open' ? CircleDot : status === 'fulfilled' ? CheckCircle2 : Lock;
  return (
    <Badge tone={s.tone} className="ring-1 ring-ink/20" icon={<Icon className="size-3.5" aria-hidden />}>
      {s.label}
    </Badge>
  );
}
