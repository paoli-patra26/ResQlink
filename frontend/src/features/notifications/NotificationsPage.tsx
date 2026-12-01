import { useMemo, useState, type ComponentType } from 'react';
import { useNavigate } from 'react-router';
import { Building2, CheckCheck, HandHeart, Heart, MessagesSquare, Siren } from 'lucide-react';
import { useMarkAllRead, useMarkNotificationRead, useNotifications } from '@/services/queries';
import { timeAgo, dateTime } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { AppNotification, NotificationCategory } from '@/types/domain';
import { Button } from '@/components/ui/Button';
import { DemoBadge } from '@/components/ui/Badge';
import { PageHeader, SectionLabel } from '@/components/ui/Card';
import { Chip, ClearChip, Toggle } from '@/components/ui/Controls';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';

const CATEGORY: Record<NotificationCategory, { label: string; icon: ComponentType<{ className?: string }>; tile: string }> = {
  rescue: { label: 'Rescue updates', icon: Siren, tile: 'bg-peach' },
  volunteer: { label: 'Volunteer requests', icon: HandHeart, tile: 'bg-pistachio' },
  clinic: { label: 'Clinic responses', icon: Building2, tile: 'bg-powder' },
  community: { label: 'Community', icon: MessagesSquare, tile: 'bg-butter' },
  listing: { label: 'Listings', icon: Heart, tile: 'bg-rose' },
};
const CATEGORY_ORDER = Object.keys(CATEGORY) as NotificationCategory[];

type Filter = 'all' | NotificationCategory;
type DayGroup = 'Today' | 'Yesterday' | 'Earlier';

function dayGroup(iso: string, now = new Date()): DayGroup {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = new Date(iso).getTime();
  if (t >= startOfToday) return 'Today';
  if (t >= startOfToday - 86400000) return 'Yesterday';
  return 'Earlier';
}

export default function NotificationsPage() {
  const q = useNotifications();
  const markAll = useMarkAllRead();
  const [filter, setFilter] = useState<Filter>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const all = q.data?.data;
  const unreadCount = all?.filter((n) => !n.read).length ?? 0;

  const groups = useMemo(() => {
    const list = (all ?? []).filter((n) => (filter === 'all' || n.category === filter) && (!unreadOnly || !n.read));
    const sorted = [...list].sort((a, b) => +new Date(b.at) - +new Date(a.at));
    const out: { day: DayGroup; items: AppNotification[] }[] = [];
    for (const n of sorted) {
      const d = dayGroup(n.at);
      const last = out[out.length - 1];
      if (last?.day === d) last.items.push(n);
      else out.push({ day: d, items: [n] });
    }
    return out;
  }, [all, filter, unreadOnly]);

  const counts = useMemo(() => {
    const c: Partial<Record<NotificationCategory, number>> = {};
    for (const n of all ?? []) if (!unreadOnly || !n.read) c[n.category] = (c[n.category] ?? 0) + 1;
    return c;
  }, [all, unreadOnly]);

  const filtered = filter !== 'all' || unreadOnly;

  return (
    <div className="wrap max-w-3xl pb-16">
      <PageHeader
        label="Notification centre"
        title={
          <>
            What's <em className="italic-accent">new</em>
          </>
        }
        lead={all ? (unreadCount ? `${unreadCount} unread update${unreadCount === 1 ? '' : 's'}` : "You're all caught up.") : 'Rescue updates, volunteer requests and replies in one place.'}
        actions={
          <Button
            variant="ghost"
            icon={<CheckCheck className="size-4" aria-hidden />}
            loading={markAll.isPending}
            disabled={!unreadCount}
            onClick={() => markAll.mutate()}
          >
            Mark all as read
          </Button>
        }
      />

      <div className="flex flex-col gap-4 border-b border-line pb-5">
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Filter by category">
          <Chip selected={filter === 'all'} onClick={() => setFilter('all')}>
            All
          </Chip>
          {CATEGORY_ORDER.map((c) => {
            const Icon = CATEGORY[c].icon;
            return (
              <Chip key={c} selected={filter === c} onClick={() => setFilter(c)} icon={<Icon className="size-3.5" aria-hidden />} count={all ? (counts[c] ?? 0) : undefined}>
                {CATEGORY[c].label}
              </Chip>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-h-11 content-center">
            <Toggle id="unread-only" checked={unreadOnly} onCheckedChange={setUnreadOnly} label="Unread only" />
          </div>
          <DemoBadge source={q.data?.source} />
        </div>
        {markAll.isError && (
          <p role="alert" className="text-sm font-semibold text-danger-ink">
            Couldn't mark everything as read. Please try again.
          </p>
        )}
      </div>

      <div className="mt-6">
        {q.isPending ? (
          <ul className="flex flex-col gap-3" role="status" aria-label="Loading notifications">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="flex gap-3 rounded-2xl border border-line bg-surface p-4">
                <Skeleton className="size-11 shrink-0" />
                <div className="flex-1">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="mt-2 h-4 w-5/6" />
                </div>
              </li>
            ))}
          </ul>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !groups.length ? (
          <EmptyState
            title={filtered ? 'Nothing matches' : 'No notifications yet'}
            body={filtered ? 'Try another category or show read notifications too.' : "When there's news about your reports, volunteer requests or posts, it lands here."}
            action={
              filtered ? (
                <ClearChip
                  onClick={() => {
                    setFilter('all');
                    setUnreadOnly(false);
                  }}
                />
              ) : undefined
            }
          />
        ) : (
          <div className="flex flex-col gap-8">
            {groups.map((g) => (
              <section key={g.day} aria-labelledby={`day-${g.day}`}>
                <SectionLabel className="mb-3">
                  <span id={`day-${g.day}`}>{g.day}</span>
                </SectionLabel>
                <ul className="flex flex-col gap-2">
                  {g.items.map((n) => (
                    <li key={n.id}>
                      <NotificationItem n={n} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function NotificationItem({ n }: { n: AppNotification }) {
  const navigate = useNavigate();
  const markRead = useMarkNotificationRead();
  const cat = CATEGORY[n.category];
  const Icon = cat.icon;
  return (
    <button
      type="button"
      onClick={() => {
        if (!n.read) markRead.mutate(n.id);
        navigate(n.link);
      }}
      className={cn(
        'group flex min-h-11 w-full items-start gap-3 rounded-2xl border p-4 text-left transition-[transform,box-shadow,background-color] duration-150 hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]',
        n.read ? 'border-line bg-surface/60' : 'border-ink/30 bg-surface shadow-[var(--shadow-soft)]',
      )}
    >
      <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl border-2 border-ink', cat.tile)}>
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-2">
          <span className={cn('min-w-0 flex-1', n.read ? 'font-medium' : 'font-bold')}>
            {!n.read && <span className="sr-only">Unread: </span>}
            {n.title}
          </span>
          {!n.read && <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-danger-ink ring-2 ring-rose" aria-hidden />}
        </span>
        <span className="mt-0.5 block text-sm text-ink-muted">{n.body}</span>
        <span className="mt-1.5 flex items-center gap-2 text-xs font-semibold text-ink-muted">
          <span>{cat.label}</span>
          <span aria-hidden>·</span>
          <time dateTime={n.at} title={dateTime(n.at)}>
            {timeAgo(n.at)}
          </time>
        </span>
      </span>
    </button>
  );
}
