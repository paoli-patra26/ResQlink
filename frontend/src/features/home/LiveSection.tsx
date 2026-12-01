import { Link } from 'react-router';
import { ArrowRight, HeartHandshake, MessagesSquare, RefreshCcw, Siren, Stethoscope, UserCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Reveal } from '@/components/motion';
import { DemoBadge, SeverityBadge, StatusBadge } from '@/components/ui/Badge';
import { SectionLabel } from '@/components/ui/Card';
import { Photo } from '@/components/ui/Photo';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { ButtonLink } from '@/components/ui/Button';
import { useActivity, useIncidents } from '@/services/queries';
import { ANIMAL_TYPE } from '@/config/status';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { ActivityItem } from '@/types/domain';

const KIND: Record<ActivityItem['kind'], { icon: LucideIcon; fill: string; label: string }> = {
  report: { icon: Siren, fill: 'bg-peach', label: 'New report' },
  assignment: { icon: UserCheck, fill: 'bg-powder', label: 'Rescuer assigned' },
  update: { icon: RefreshCcw, fill: 'bg-butter', label: 'Case update' },
  vet: { icon: Stethoscope, fill: 'bg-pistachio', label: 'Vet care' },
  reunion: { icon: HeartHandshake, fill: 'bg-rose', label: 'Reunion' },
  community: { icon: MessagesSquare, fill: 'bg-surface', label: 'Community' },
};

function LiveDot() {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-surface px-2.5 py-1 text-xs font-extrabold tracking-wide uppercase">
      <span className="relative flex size-2" aria-hidden>
        <span className="absolute inset-0 animate-ping-soft rounded-full bg-ok-ink" />
        <span className="relative size-2 rounded-full bg-ok-ink" />
      </span>
      Live
    </span>
  );
}

function ActivityFeed() {
  const { data, isLoading, isError, error, refetch } = useActivity();
  const items = data?.data.slice(0, 7) ?? [];
  return (
    <div className="rounded-[var(--radius-sheet)] border-2 border-ink bg-surface p-5 md:p-7">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-2xl font-semibold">Across the city</h3>
        <LiveDot />
        <DemoBadge source={data?.source} className="ml-auto" />
      </div>
      {isError ? (
        <ErrorState error={error} onRetry={() => void refetch()} className="mt-5" />
      ) : isLoading ? (
        <ul className="mt-5 space-y-4" role="status" aria-label="Loading activity">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="flex items-center gap-3">
              <Skeleton className="size-10 shrink-0 rounded-xl" />
              <div className="flex-1">
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="mt-2 h-3 w-1/3" />
              </div>
            </li>
          ))}
        </ul>
      ) : items.length === 0 ? (
        <EmptyState title="All quiet for now" body="New reports and case updates will appear here as they happen." className="mt-5" />
      ) : (
        <ul className="mt-4 divide-y divide-line">
          {items.map((a) => {
            const k = KIND[a.kind];
            const body = (
              <>
                <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl border-2 border-ink', k.fill)} title={k.label}>
                  <k.icon className="size-[18px]" aria-hidden />
                  <span className="sr-only">{k.label}:</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block leading-snug font-semibold first-letter:uppercase">{a.text}</span>
                  <span className="mt-0.5 block text-sm text-ink-muted">
                    {a.locality && <>{a.locality} · </>}
                    <time dateTime={a.at}>{timeAgo(a.at)}</time>
                  </span>
                </span>
              </>
            );
            return (
              <li key={a.id}>
                {a.link ? (
                  <Link to={a.link} className="group -mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-peach/50">
                    {body}
                    <ArrowRight className="size-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 py-3">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function CasesNear() {
  const { data, isLoading, isError, error, refetch } = useIncidents();
  const cases = data?.data.slice(0, 3) ?? [];
  return (
    <div className="flex flex-col rounded-[var(--radius-sheet)] border-2 border-ink bg-peach p-5 md:p-7">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-2xl font-semibold">Cases near you</h3>
        <DemoBadge source={data?.source} className="ml-auto" />
      </div>
      {isError ? (
        <ErrorState error={error} onRetry={() => void refetch()} className="mt-5" />
      ) : isLoading ? (
        <div className="mt-5 space-y-3" role="status" aria-label="Loading cases">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full rounded-2xl bg-surface/70" />
          ))}
        </div>
      ) : cases.length === 0 ? (
        <EmptyState title="No active cases" body="Every reported animal nearby has been helped. Spotted one in trouble? Report it." className="mt-5 bg-surface" />
      ) : (
        <ul className="mt-5 space-y-3">
          {cases.map((c) => (
            <li key={c.id}>
              <Link
                to={`/cases/${c.caseId}`}
                className="group flex gap-3 rounded-2xl border-2 border-ink bg-surface p-2.5 transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-pop)]"
              >
                <Photo photo={c.photos[0]} className="size-20 shrink-0 rounded-xl" sizes="80px" />
                <span className="min-w-0 flex-1 py-0.5">
                  <span className="block truncate font-bold">
                    {ANIMAL_TYPE[c.animalType]}
                    {c.animalCount > 1 && ` × ${c.animalCount}`} in {c.location.locality}
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-muted">
                    {c.caseId} · <time dateTime={c.reportedAt}>{timeAgo(c.reportedAt)}</time>
                  </span>
                  <span className="mt-2 flex flex-wrap gap-1.5">
                    <StatusBadge status={c.status} />
                    <SeverityBadge severity={c.severity} />
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <ButtonLink to="/map" variant="ghost" className="mt-5 self-start bg-surface" iconRight={<ArrowRight className="size-4" aria-hidden />}>
        View all on the map
      </ButtonLink>
    </div>
  );
}

export function LiveSection() {
  return (
    <section aria-labelledby="live-title" className="wrap py-20 md:py-28">
      <Reveal className="max-w-2xl">
        <SectionLabel>Happening now</SectionLabel>
        <h2 id="live-title" className="mt-4 text-4xl font-semibold md:text-5xl">
          Rescues in <em className="italic-accent">motion</em>, right now.
        </h2>
      </Reveal>
      <div className="mt-10 grid gap-5 lg:grid-cols-[1.35fr_1fr]">
        <Reveal>
          <ActivityFeed />
        </Reveal>
        <Reveal delay={0.08}>
          <CasesNear />
        </Reveal>
      </div>
    </section>
  );
}
