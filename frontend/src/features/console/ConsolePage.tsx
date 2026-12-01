import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Camera, Search } from 'lucide-react';
import { ANIMAL_TYPE, INCIDENT_CATEGORY, INCIDENT_STATUS, SEVERITY } from '@/config/status';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { Incident, Severity } from '@/types/domain';
import { useAuth } from '@/services/auth';
import { useIncidents } from '@/services/queries';
import { DemoBadge, SeverityBadge, StatusBadge } from '@/components/ui/Badge';
import { PageHeader } from '@/components/ui/Card';
import { Chip, ClearChip, Segmented } from '@/components/ui/Controls';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';

type Queue = 'needs_review' | 'needs_volunteer' | 'in_progress' | 'all';

const QUEUES: Record<Queue, { label: string; match: (i: Incident) => boolean }> = {
  needs_review: { label: 'Needs review', match: (i) => ['received', 'assessment_pending'].includes(i.status) },
  needs_volunteer: { label: 'Needs volunteer', match: (i) => ['reviewed', 'volunteer_requested'].includes(i.status) },
  in_progress: { label: 'In progress', match: (i) => ['volunteer_assigned', 'in_progress', 'at_vet'].includes(i.status) },
  all: { label: 'All active', match: () => true },
};

export default function ConsolePage() {
  const { user } = useAuth();
  const q = useIncidents({ status: 'active' });
  const [queue, setQueue] = useState<Queue>('needs_review');
  const [sev, setSev] = useState<Severity[]>([]);
  const [text, setText] = useState('');
  const [sort, setSort] = useState<'priority' | 'newest'>('priority');

  const all = useMemo(() => q.data?.data ?? [], [q.data]);
  const counts = useMemo(() => Object.fromEntries((Object.keys(QUEUES) as Queue[]).map((k) => [k, all.filter(QUEUES[k].match).length])) as Record<Queue, number>, [all]);
  const list = useMemo(() => {
    const s = text.trim().toLowerCase();
    return all
      .filter(QUEUES[queue].match)
      .filter((i) => !sev.length || (i.severity && sev.includes(i.severity)))
      .filter((i) => !s || `${i.caseId} ${i.location.locality} ${i.description}`.toLowerCase().includes(s))
      .sort((a, b) =>
        sort === 'newest'
          ? +new Date(b.reportedAt) - +new Date(a.reportedAt)
          : (b.severity ? SEVERITY[b.severity].rank : 0) - (a.severity ? SEVERITY[a.severity].rank : 0) || +new Date(a.reportedAt) - +new Date(b.reportedAt),
      );
  }, [all, queue, sev, text, sort]);

  return (
    <div className="wrap pb-12">
      <PageHeader
        label="Rescuer console"
        title={
          <>
            Today’s <em className="italic-accent">rescue</em> queue
          </>
        }
        lead={`Signed in as ${user?.name}. AI suggestions help you prioritise; you make the call.`}
        actions={<DemoBadge source={q.data?.source} />}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" role="tablist" aria-label="Queues">
        {(Object.keys(QUEUES) as Queue[]).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={queue === k}
            onClick={() => setQueue(k)}
            className={cn('rounded-2xl border-2 p-4 text-left transition-all', queue === k ? 'border-ink bg-peach shadow-[var(--shadow-pop)]' : 'border-ink/15 bg-surface hover:border-ink')}
          >
            <span className="block text-3xl font-display font-semibold">{q.isLoading ? '–' : counts[k]}</span>
            <span className="text-sm font-bold">{QUEUES[k].label}</span>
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
          <EmptyState title="Queue clear" body="No cases match this queue and filters right now." />
        ) : (
          <ul className="space-y-3">
            {list.map((i) => (
              <li key={i.id}>
                <Link
                  to={`/console/cases/${i.caseId}`}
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
                      <span className="font-mono font-bold">{i.caseId}</span>
                      <SeverityBadge severity={i.severity} pending={['received', 'assessment_pending'].includes(i.status)} />
                      <StatusBadge status={i.status} className="hidden sm:inline-flex" />
                    </span>
                    <span className="mt-1 block truncate font-semibold">
                      {INCIDENT_CATEGORY[i.category].label} · {ANIMAL_TYPE[i.animalType]} · {i.location.locality}
                    </span>
                    <span className="block truncate text-sm text-ink-muted">
                      {timeAgo(i.reportedAt)} · {i.description}
                    </span>
                  </span>
                  <span className="hidden text-sm font-bold md:block">{INCIDENT_STATUS[i.status].active ? 'Open' : ''}</span>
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
