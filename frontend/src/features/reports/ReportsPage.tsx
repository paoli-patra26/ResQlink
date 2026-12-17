import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Camera, Search } from 'lucide-react';
import { CASE_STAGE, INCIDENT_CATEGORY, SEVERITY, TONE_CLASSES, animalLabel, caseStage } from '@/config/status';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { Incident, Severity } from '@/types/domain';
import { useAuth } from '@/services/auth';
import { useIncidents } from '@/services/queries';
import { DemoBadge, SeverityBadge, StatusBadge, OriginTag } from '@/components/ui/Badge';
import { ButtonLink } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/Card';
import { Chip, ClearChip, Segmented } from '@/components/ui/Controls';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';

type Queue = string;
type QueueDef = Record<Queue, { label: string; hint: string; match: (i: Incident) => boolean }>;

/** Admins manage the whole pipeline; verified rescuers see what they can accept and what is theirs. */
function queuesFor(admin: boolean, myId?: string): QueueDef {
  if (admin)
    return {
      awaiting: { label: 'Awaiting release', hint: 'Review priority and duplicates, then release', match: (i) => caseStage(i) === 'awaiting_release' },
      available: { label: 'Available', hint: 'Released, nobody has accepted yet', match: (i) => caseStage(i) === 'available' },
      assigned: { label: 'Assigned & in progress', hint: 'A verified rescuer is on it', match: (i) => ['assigned', 'in_progress'].includes(caseStage(i)) },
      all: { label: 'All active', hint: 'Every open case', match: () => true },
    };
  const mine = (i: Incident) => Boolean(myId && i.assignedRescuer?.id === myId);
  const offered = (i: Incident) => Boolean(myId && i.assignment?.offeredTo?.includes(myId));
  return {
    available: { label: 'Available to accept', hint: 'Released cases you can take', match: (i) => !i.assignedRescuer && (caseStage(i) === 'available' || offered(i)) },
    mine: { label: 'My cases', hint: 'Assigned to you', match: mine },
    others: { label: 'Taken by others', hint: 'View only', match: (i) => Boolean(i.assignedRescuer) && !mine(i) },
    all: { label: 'All active', hint: 'Every open case', match: () => true },
  };
}

export default function ConsolePage() {
  const { user, can } = useAuth();
  const admin = can('admin');
  const QUEUES = useMemo(() => queuesFor(admin, user?.rescuerId ?? user?.id), [admin, user]);
  const q = useIncidents({ status: 'active' });
  const [queue, setQueue] = useState<Queue>(admin ? 'awaiting' : 'available');
  const current = QUEUES[queue] ? queue : Object.keys(QUEUES)[0];
  useEffect(() => {
    document.title = 'Reports · ResQLink';
  }, []);
  const [sev, setSev] = useState<Severity[]>([]);
  const [text, setText] = useState('');
  const [sort, setSort] = useState<'priority' | 'newest'>('priority');

  const all = useMemo(() => q.data?.data ?? [], [q.data]);
  const counts = useMemo(() => Object.fromEntries(Object.keys(QUEUES).map((k) => [k, all.filter(QUEUES[k].match).length])) as Record<Queue, number>, [all, QUEUES]);
  const list = useMemo(() => {
    const s = text.trim().toLowerCase();
    return all
      .filter(QUEUES[current].match)
      .filter((i) => !sev.length || (i.severity && sev.includes(i.severity)))
      .filter((i) => !s || `${i.caseId} ${i.displayId ?? ''} ${i.location.locality} ${i.description}`.toLowerCase().includes(s))
      .sort((a, b) =>
        sort === 'newest'
          ? +new Date(b.reportedAt) - +new Date(a.reportedAt)
          : (b.severity ? SEVERITY[b.severity].rank : 0) - (a.severity ? SEVERITY[a.severity].rank : 0) || +new Date(a.reportedAt) - +new Date(b.reportedAt),
      );
  }, [all, current, QUEUES, sev, text, sort]);

  return (
    <div className="wrap pb-12">
      <PageHeader
        label="Reports"
        title={
          <>
            Today’s <em className="italic-accent">rescue</em> reports
          </>
        }
        lead={
          admin
            ? `Signed in as ${user?.name}. Review priority, release cases to verified rescuers, and assign them.`
            : `Signed in as ${user?.name}, verified rescuer. Accept a released case to take it; once a case is yours, nobody else can take it over.`
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink to="/report" variant="primary" size="sm">
              Report an animal
            </ButtonLink>
            <ButtonLink to="/adopt" variant="ghost" size="sm">
              Adoption &amp; foster
            </ButtonLink>
            <ButtonLink to="/facilities" variant="ghost" size="sm">
              Shelters &amp; vets
            </ButtonLink>
            <DemoBadge source={q.data?.source} />
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" role="tablist" aria-label="Queues">
        {Object.keys(QUEUES).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={current === k}
            onClick={() => setQueue(k)}
            className={cn('rounded-2xl border-2 p-4 text-left transition-all', current === k ? 'border-ink bg-peach shadow-[var(--shadow-pop)]' : 'border-ink/15 bg-surface hover:border-ink')}
          >
            <span className="block font-display text-3xl font-semibold">{q.isLoading ? '–' : counts[k]}</span>
            <span className="block text-sm font-bold">{QUEUES[k].label}</span>
            <span className="block text-xs text-ink-muted">{QUEUES[k].hint}</span>
          </button>
        ))}
      </div>

      <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center">
        <label className="flex h-11 flex-1 items-center gap-2 rounded-full border-2 border-ink/40 bg-surface px-4 focus-within:border-ink lg:max-w-sm">
          <Search className="size-4" aria-hidden />
          <span className="sr-only">Search cases</span>
          <input className="h-full flex-1 bg-transparent outline-none" placeholder="Case ID, locality, description" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:px-0">
          {(Object.keys(SEVERITY) as Severity[]).map((s) => (
            <Chip key={s} selected={sev.includes(s)} onClick={() => setSev((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]))}>
              {SEVERITY[s].label}
            </Chip>
          ))}
          {sev.length > 0 && <ClearChip onClick={() => setSev([])} />}
        </div>
        <Segmented label="Sort" size="sm" className="lg:ml-auto" value={sort} onChange={setSort} options={[{ value: 'priority', label: 'Priority' }, { value: 'newest', label: 'Newest' }]} />
      </div>

      <div className="mt-5">
        {q.isLoading ? (
          <div className="space-y-3" role="status" aria-label="Loading cases">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState title="Nothing here right now" body="No cases match this queue and filters. Try another queue or clear the filters." />
        ) : (
          <ul className="space-y-3">
            {list.map((i) => (
              <li key={i.id}>
                <Link
                  to={`/reports/cases/${i.caseId}`}
                  className={cn(
                    'group flex items-center gap-4 rounded-2xl border-2 bg-surface p-3 pr-4 transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)] md:p-4',
                    i.severity === 'critical' ? 'border-danger-ink' : 'border-ink/20 hover:border-ink',
                  )}
                >
                  <span className="relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-peach">
                    {i.photos[0] ? <img src={i.photos[0].url.startsWith('http') ? `${i.photos[0].url}?w=160&q=60&auto=format&fit=crop` : i.photos[0].url} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Camera className="size-5 text-ink/40" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold">{i.displayId ?? i.caseId}</span>
                      <OriginTag origin={i.origin} />
                      <SeverityBadge severity={i.severity} pending={['received', 'assessment_pending'].includes(i.status)} />
                      <span className={cn('inline-flex h-6 items-center rounded-full px-2 text-[11px] font-extrabold', TONE_CLASSES[CASE_STAGE[caseStage(i)].tone])}>{CASE_STAGE[caseStage(i)].label}</span>
                      <StatusBadge status={i.status} className="hidden sm:inline-flex" />
                    </span>
                    <span className="mt-1 block truncate font-semibold">
                      {INCIDENT_CATEGORY[i.category].label} · {animalLabel(i.animalType)} · {i.location.locality}
                    </span>
                    <span className="block truncate text-sm text-ink-muted">
                      {timeAgo(i.reportedAt)} · {i.description}
                    </span>
                  </span>
                  <ArrowRight className="size-5 shrink-0 transition-transform group-hover:translate-x-1" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
