import { ArrowRight, ClipboardList } from 'lucide-react';
import { useIncidents } from '@/services/queries';
import { CASE_STAGE, caseStage, type CaseStage } from '@/config/status';
import { cn } from '@/lib/cn';
import { ButtonLink } from '@/components/ui/Button';
import { DemoBadge } from '@/components/ui/Badge';
import { ErrorState, Skeleton } from '@/components/ui/States';

const STAGES: { stage: Exclude<CaseStage, 'completed'>; swatch: string }[] = [
  { stage: 'awaiting_release', swatch: 'bg-peach' },
  { stage: 'available', swatch: 'bg-butter' },
  { stage: 'assigned', swatch: 'bg-powder' },
  { stage: 'in_progress', swatch: 'bg-pistachio' },
];

/** Active cases by assignment stage, from the same data Reports uses. */
export function useCaseStageCounts() {
  const q = useIncidents({ status: 'active' });
  const counts = q.data?.data.reduce<Record<CaseStage, number>>(
    (acc, i) => ((acc[caseStage(i)] += 1), acc),
    { awaiting_release: 0, available: 0, assigned: 0, in_progress: 0, completed: 0 },
  );
  return { q, counts };
}

export function CaseAssignmentTab() {
  const { q, counts } = useCaseStageCounts();
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-semibold">Case assignment</h2>
        <DemoBadge source={q.data?.source} className="ml-auto" />
      </div>
      <p className="max-w-2xl text-ink-muted">
        New reports wait for an admin to release them. Released cases can be accepted by any eligible verified rescuer, or you can assign one directly. All of this happens in Reports.
      </p>

      {q.isError ? (
        <ErrorState className="mt-5" error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <ol className="mt-5 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4" aria-label="Active cases by stage">
          {STAGES.map(({ stage, swatch }, idx) => (
            <li key={stage} className="relative flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-soft)]">
              <div className="flex items-center gap-2">
                <span className={cn('grid size-7 place-items-center rounded-full border-2 border-ink text-xs font-bold', swatch)} aria-hidden>
                  {idx + 1}
                </span>
                <span className="label-caps text-ink-muted">{CASE_STAGE[stage].label}</span>
              </div>
              {counts ? (
                <p className="mt-3 font-display text-4xl leading-none font-semibold">
                  {counts[stage]}
                  <span className="sr-only"> {counts[stage] === 1 ? 'case' : 'cases'}</span>
                </p>
              ) : (
                <Skeleton className="mt-3 h-9 w-12" />
              )}
              <p className="mt-2 text-sm text-ink-muted">{CASE_STAGE[stage].hint}</p>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-6 flex flex-col gap-3 rounded-[var(--radius-card)] border-2 border-ink bg-peach/60 p-4 sm:flex-row sm:items-center">
        <ClipboardList className="hidden size-6 shrink-0 sm:block" aria-hidden />
        <p className="min-w-0 flex-1 text-sm">
          {counts?.awaiting_release ? (
            <>
              <span className="font-bold">
                {counts.awaiting_release} {counts.awaiting_release === 1 ? 'case is' : 'cases are'} waiting for release.
              </span>{' '}
              Review and release them so verified rescuers can respond.
            </>
          ) : (
            'Release, assign and follow every active case from Reports.'
          )}
        </p>
        <ButtonLink to="/reports" iconRight={<ArrowRight className="size-4" aria-hidden />}>
          Manage cases in Reports
        </ButtonLink>
      </div>
    </>
  );
}
