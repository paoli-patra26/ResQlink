import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { INCIDENT_STATUS, STATUS_FLOW } from '@/config/status';
import { dateTime, timeAgo } from '@/lib/format';
import type { IncidentStatus, TimelineEvent } from '@/types/domain';
import { PawOutline, PawPrint } from '@/design/paws';
import { Photo } from '@/components/ui/Photo';

/** Compact horizontal progress through the main rescue stages. */
export function StatusStepper({ status }: { status: IncidentStatus }) {
  const reduce = useReducedMotion();
  const stages: { label: string; at: IncidentStatus[] }[] = [
    { label: 'Received', at: ['received'] },
    { label: 'Assessed', at: ['assessment_pending', 'reviewed'] },
    { label: 'Volunteer', at: ['volunteer_requested', 'volunteer_assigned'] },
    { label: 'Rescue', at: ['in_progress', 'at_vet'] },
    { label: 'Safe', at: ['resolved', 'closed'] },
  ];
  const idx = Math.max(0, stages.findIndex((s) => s.at.includes(status)));
  return (
    <div className="-mx-1 overflow-x-auto px-1 pb-1">
      <ol aria-label={`Progress: ${INCIDENT_STATUS[status].label}`} className="grid min-w-[300px] grid-cols-5">
        {stages.map((s, i) => (
          <li key={s.label} className="relative flex flex-col items-center gap-1.5 text-center" aria-current={i === idx ? 'step' : undefined}>
            {/* connector from this checkpoint's centre to the next one's, drawn BEHIND the checkpoints */}
            {i < stages.length - 1 && (
              <span className="absolute top-[18px] left-1/2 z-0 h-1 w-full rounded-full bg-ink/12" aria-hidden>
                <motion.span className="block h-full rounded-full bg-ink" initial={reduce ? false : { width: 0 }} animate={{ width: i < idx ? '100%' : '0%' }} transition={{ duration: 0.5, delay: i * 0.12, ease: [0.2, 0.8, 0.2, 1] }} />
              </span>
            )}
            <span className={cn('relative z-10 grid size-10 place-items-center rounded-full border-2 transition-colors', i < idx ? 'border-ink bg-ink text-apricot' : i === idx ? 'border-ink bg-apricot text-ink ring-4 ring-apricot/35' : 'border-dashed border-ink/35 bg-surface text-ink/35')}>
              {i <= idx ? <PawPrint className="size-5" /> : <PawOutline className="size-5" />}
            </span>
            <span className={cn('relative z-10 px-0.5 text-[11px] leading-tight font-bold sm:text-xs', i > idx && 'text-ink-muted')}>
              {s.label}
              <span className="sr-only">{i < idx ? ' (done)' : i === idx ? ' (current)' : ' (upcoming)'}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Vertical timeline of case updates, newest first, expandable notes. */
export function CaseTimeline({ events }: { events: TimelineEvent[] }) {
  const sorted = [...events].sort((a, b) => +new Date(b.at) - +new Date(a.at));
  return (
    <ol className="relative space-y-1">
      {sorted.map((ev, i) => (
        <TimelineItem key={ev.id} ev={ev} latest={i === 0} last={i === sorted.length - 1} />
      ))}
    </ol>
  );
}

function TimelineItem({ ev, latest, last }: { ev: TimelineEvent; latest: boolean; last: boolean }) {
  const [open, setOpen] = useState(latest);
  const tone = INCIDENT_STATUS[ev.status].tone;
  const dot = { danger: 'bg-rose', warn: 'bg-butter', ok: 'bg-pistachio', info: 'bg-powder', neutral: 'bg-surface', peach: 'bg-peach' }[tone];
  const hasMore = Boolean(ev.note || ev.photos?.length);
  return (
    <li className="relative flex gap-4 pb-4">
      {!last && <span className="absolute top-8 bottom-0 left-[15px] w-0.5 bg-ink/15" aria-hidden />}
      <span className={cn('relative z-10 mt-1 grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink', dot)}>
        {latest && <span className="rq-pulse !top-1/2 !size-8 !-m-4 bg-apricot" aria-hidden />}
        <PawPrint className="relative size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <button type="button" disabled={!hasMore} onClick={() => setOpen((o) => !o)} aria-expanded={hasMore ? open : undefined} className="flex w-full items-start justify-between gap-3 text-left disabled:cursor-default">
          <span>
            <span className="block font-bold">{ev.title}</span>
            <span className="block text-sm text-ink-muted">
              <time dateTime={ev.at} title={dateTime(ev.at)}>
                {timeAgo(ev.at)}
              </time>
              {ev.actor ? ` · ${ev.actor}` : ''}
              {latest && <span className="ml-2 rounded-full bg-ink px-2 py-0.5 text-[10px] font-extrabold tracking-wider text-bg uppercase">Latest</span>}
            </span>
          </span>
          {hasMore && <ChevronDown className={cn('mt-1 size-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />}
        </button>
        {open && hasMore && (
          <div className="mt-2 rounded-xl bg-bg p-3 text-[15px]">
            {ev.note && <p>{ev.note}</p>}
            {ev.photos?.length ? (
              <div className="mt-2 grid grid-cols-3 gap-2">
                {ev.photos.map((p) => (
                  <Photo key={p.url} photo={p} className="aspect-square rounded-lg" sizes="120px" />
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </li>
  );
}

/** Statuses a rescuer can move a case to from its current status. */
export function nextStatuses(s: IncidentStatus): IncidentStatus[] {
  if (s === 'closed' || s === 'resolved') return [];
  const i = STATUS_FLOW.indexOf(s);
  // Unknown (imported) outcome: it can only be closed, not jumped to any step.
  return i < 0 ? ['closed'] : [...STATUS_FLOW.slice(i + 1), 'closed'];
}
