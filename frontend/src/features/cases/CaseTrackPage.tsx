import { lazy, Suspense } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Clock, Link2, MapPin, RefreshCw, ShieldCheck, Stethoscope } from 'lucide-react';
import { env } from '@/config/env';
import { ANIMAL_TYPE, INCIDENT_CATEGORY, INCIDENT_STATUS } from '@/config/status';
import { timeAgo, dateTime } from '@/lib/format';
import { useAuth } from '@/services/auth';
import { useIncident, useTimeline, useVetRequests } from '@/services/queries';
import { ApproxBadge, DemoBadge, SeverityBadge, StatusBadge } from '@/components/ui/Badge';
import { ButtonLink } from '@/components/ui/Button';
import { Card, SectionLabel } from '@/components/ui/Card';
import { Photo } from '@/components/ui/Photo';
import { ErrorState, Skeleton } from '@/components/ui/States';
import { CaseTimeline, StatusStepper } from './CaseParts';

const MiniMap = lazy(() => import('./MiniMap'));

export default function CaseTrackPage() {
  const { caseId } = useParams();
  const { user, can } = useAuth();
  const inc = useIncident(caseId, true);
  const tl = useTimeline(caseId, true);
  const vets = useVetRequests(caseId);
  const i = inc.data?.data;

  if (inc.isLoading)
    return (
      <div className="wrap max-w-5xl py-10" role="status" aria-label="Loading case">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-4 h-12 w-2/3" />
        <Skeleton className="mt-8 h-24 w-full" />
        <Skeleton className="mt-6 h-72 w-full" />
      </div>
    );
  if (inc.isError || !i)
    return (
      <div className="wrap max-w-3xl py-12">
        <ErrorState error={inc.error ?? new Error('Case not found')} onRetry={() => inc.refetch()} />
      </div>
    );

  const isOwner = user?.id === i.reporterId;
  const privileged = can('rescuer') || isOwner;
  const active = INCIDENT_STATUS[i.status].active;

  return (
    <div className="wrap max-w-5xl pt-6 pb-12 md:pt-10">
      <Link to={isOwner ? '/me' : '/map'} className="inline-flex items-center gap-1.5 text-sm font-bold hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> {isOwner ? 'My reports' : 'Rescue map'}
      </Link>

      <header className="mt-4 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <SectionLabel>Case tracking</SectionLabel>
          <h1 className="mt-2 text-4xl font-semibold md:text-5xl">
            <span className="font-mono text-[0.8em] tracking-tight">{i.caseId}</span>
          </h1>
          <p className="mt-2 text-lg text-ink-muted">
            {INCIDENT_CATEGORY[i.category].label} · {ANIMAL_TYPE[i.animalType]}
            {i.animalCount > 1 ? ` × ${i.animalCount}` : ''} · {i.location.locality}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={i.status} />
          <SeverityBadge severity={i.severity} />
          <DemoBadge source={inc.data?.source} />
        </div>
      </header>

      <Card className="mt-6 p-5 md:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="font-bold">
            {active ? 'Rescue in motion' : i.status === 'resolved' ? 'This animal is safe' : 'Case closed'}
          </p>
          <p className="inline-flex items-center gap-1.5 text-ink-muted" aria-live="polite">
            {active && <span className="relative inline-flex size-2"><span className="rq-pulse !top-0 !left-0 !m-0 !size-2 bg-ok-ink" /><span className="relative size-2 rounded-full bg-ok-ink" /></span>}
            <Clock className="size-3.5" aria-hidden /> Updated {timeAgo(i.updatedAt)}
            {active && ` · refreshes every ${Math.round(env.livePollMs / 1000)}s`}
            <button type="button" onClick={() => { inc.refetch(); tl.refetch(); }} className="ml-1 grid size-8 place-items-center rounded-full hover:bg-ink/6" aria-label="Refresh now">
              <RefreshCw className={inc.isFetching ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden />
            </button>
          </p>
        </div>
        <StatusStepper status={i.status} />
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <section aria-labelledby="tl-h">
          <Card className="p-5 md:p-6">
            <h2 id="tl-h" className="text-2xl font-semibold">
              What’s <em className="italic-accent">happened</em> so far
            </h2>
            <div className="mt-5">
              {tl.isLoading ? <Skeleton className="h-40 w-full" /> : tl.isError ? <ErrorState error={tl.error} onRetry={() => tl.refetch()} /> : <CaseTimeline events={tl.data?.data ?? []} />}
            </div>
          </Card>
        </section>

        <aside className="space-y-6">
          {i.photos.length > 0 && <Photo photo={i.photos[0]} className="aspect-[4/3] rounded-[var(--radius-card)] border-2 border-ink" sizes="420px" />}
          <Card className="space-y-3 p-5">
            <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Case details</h2>
            <p className="text-[15px] leading-relaxed">{i.description}</p>
            <p className="flex items-start gap-1.5 text-sm">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {i.location.locality}
                {privileged && i.location.landmark ? ` · ${i.location.landmark}` : ''}
              </span>
            </p>
            <ApproxBadge approximate={i.location.approximate} />
            {!privileged && <p className="text-xs text-ink-muted">Exact location and landmarks are only visible to the reporter and verified rescuers.</p>}
            <p className="text-sm text-ink-muted">Reported {dateTime(i.reportedAt)}</p>
            {i.assignedRescuer && (
              <p className="flex items-center gap-1.5 text-sm">
                <ShieldCheck className="size-4 text-ok-ink" aria-hidden /> Rescuer: <strong>{privileged ? i.assignedRescuer.name : 'A verified rescuer'}</strong>
              </p>
            )}
            {(vets.data?.data ?? []).map((v) => (
              <p key={v.id} className="flex items-center gap-1.5 text-sm">
                <Stethoscope className="size-4 text-info-ink" aria-hidden /> {v.facility.name}: <strong className="capitalize">{v.state.replace('_', ' ')}</strong>
              </p>
            ))}
            {i.masterCaseId && (
              <p className="flex items-center gap-1.5 text-sm">
                <Link2 className="size-4" aria-hidden /> Linked to case{' '}
                <Link className="font-bold underline" to={`/cases/${i.masterCaseId}`}>
                  {i.masterCaseId}
                </Link>
              </p>
            )}
          </Card>
          {privileged && (
            <Suspense fallback={<Skeleton className="h-56 w-full" />}>
              <MiniMap lat={i.location.lat} lng={i.location.lng} approximate={i.location.approximate} severity={i.severity} />
            </Suspense>
          )}
          <div className="grid gap-2">
            {can('rescuer') && <ButtonLink to={`/console/cases/${i.caseId}`}>Open in rescuer console</ButtonLink>}
            <ButtonLink to={`/map?case=${i.caseId}`} variant="ghost">
              See on the rescue map
            </ButtonLink>
          </div>
        </aside>
      </div>
    </div>
  );
}
