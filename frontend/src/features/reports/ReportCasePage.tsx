import { lazy, Suspense, useState } from 'react';
import { Link, useParams } from 'react-router';
import * as Tabs from '@radix-ui/react-tabs';
import { ArrowLeft, Bot, Check, ChevronDown, Clock, ExternalLink, Hand, Info, Link2, Lock, MapPin, Megaphone, Send, ShieldCheck, Sparkles, Split, Stethoscope, UserPlus, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { CASE_STAGE, INCIDENT_CATEGORY, INCIDENT_STATUS, SEVERITY, TONE_CLASSES, animalLabel, caseStage } from '@/config/status';
import { useAuth } from '@/services/auth';
import { FollowUpQuestionsCard } from '@/features/cases/FollowUpQuestionsCard';
import { dateTime, distance, timeAgo } from '@/lib/format';
import type { Incident, IncidentStatus, Severity } from '@/types/domain';
import {
  useAcceptCase,
  useDeclineCase,
  useAssignCase,
  useReleaseCase,
  useAssessment,
  useDecideDuplicate,
  useDuplicates,
  useIncident,
  useInviteVolunteer,
  useNearbyVets,
  useRequestVet,
  useReviewAssessment,
  useRunAssessment,
  useSimulateVolunteerResponse,
  useTimeline,
  useUpdateStatus,
  useVetRequests,
  useVolunteerMatches,
} from '@/services/queries';
import { ApproxBadge, Badge, DemoBadge, SeverityBadge, StatusBadge, VerifiedBadge } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Select, Textarea } from '@/components/ui/Field';
import { Photo } from '@/components/ui/Photo';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { CaseTimeline, StatusStepper, nextStatuses } from '@/features/cases/CaseParts';
import { STATUS_TO } from '@/services/api/adapters';

const MiniMap = lazy(() => import('@/features/cases/MiniMap'));

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'assessment', label: 'AI assessment' },
  { id: 'duplicates', label: 'Duplicates' },
  { id: 'volunteers', label: 'Assignment' },
  { id: 'vet', label: 'Vet' },
  { id: 'timeline', label: 'Timeline' },
] as const;

/** Who may do what on a case (UI only — the API must enforce the same rules). */
export function useCasePermissions(i?: Incident) {
  const { user, can } = useAuth();
  const admin = can('admin');
  const verified = can('rescuer');
  const myId = user?.rescuerId ?? user?.id;
  const mine = Boolean(i?.assignedRescuer && i.assignedRescuer.id === myId);
  const offered = Boolean(i && myId && i.assignment?.offeredTo?.includes(myId));
  return {
    admin,
    mine,
    /** Status updates and vet requests: the assigned rescuer or an admin. */
    canWork: admin || mine,
    canAccept: Boolean(i && verified && !admin && !i.assignedRescuer && INCIDENT_STATUS[i.status].active && (i.assignment?.state === 'open' || offered)),
    offered,
  };
}

export default function ReportCasePage() {
  const { caseId = '' } = useParams();
  const inc = useIncident(caseId, true);
  const [tab, setTab] = useState<string>('overview');
  const i = inc.data?.data;

  if (inc.isLoading)
    return (
      <div className="wrap py-10" role="status" aria-label="Loading case">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="mt-6 h-80 w-full" />
      </div>
    );
  if (!i)
    return (
      <div className="wrap max-w-3xl py-12">
        <ErrorState error={inc.error ?? new Error('Case not found')} onRetry={() => inc.refetch()} />
      </div>
    );

  return (
    <div className="wrap pt-6 pb-12">
      <Link to="/reports" className="inline-flex items-center gap-1.5 text-sm font-bold hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Reports
      </Link>
      {inc.isError && (
        <p role="alert" className="mt-3 rounded-xl border-2 border-warn-ink bg-butter px-3 py-2 text-sm font-semibold text-warn-ink">
          Showing the last loaded version. {(inc.error as Error).message}{' '}
          <button type="button" className="underline" onClick={() => inc.refetch()}>
            Try again
          </button>
        </p>
      )}
      <header className="mt-3 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="label-caps text-ink-muted">Report · case management</p>
          <h1 className="mt-1 font-mono text-3xl font-bold tracking-tight md:text-4xl">{i.displayId ?? i.caseId}</h1>
          <p className="mt-1 text-ink-muted">
            {INCIDENT_CATEGORY[i.category].label} · {animalLabel(i.animalType)}
            {i.animalCount > 1 ? ` × ${i.animalCount}` : ''} · {i.location.locality} · reported {timeAgo(i.reportedAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StageBadge i={i} />
          <StatusBadge status={i.status} />
          <SeverityBadge severity={i.severity} />
          <DemoBadge source={inc.data?.source} />
        </div>
      </header>

      <Tabs.Root value={tab} onValueChange={setTab} className="mt-6">
        <Tabs.List aria-label="Case sections" className="-mx-4 flex gap-1 overflow-x-auto border-b-2 border-ink/10 px-4 md:mx-0 md:px-0">
          {TABS.map((t) => (
            <Tabs.Trigger
              key={t.id}
              value={t.id}
              className="relative h-11 shrink-0 rounded-t-xl px-4 text-sm font-bold text-ink-muted transition-colors hover:text-ink data-[state=active]:bg-surface data-[state=active]:text-ink data-[state=active]:after:absolute data-[state=active]:after:inset-x-3 data-[state=active]:after:-bottom-0.5 data-[state=active]:after:h-1 data-[state=active]:after:rounded-full data-[state=active]:after:bg-apricot"
            >
              {t.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="min-w-0">
            <Tabs.Content value="overview">
              <Overview i={i} />
            </Tabs.Content>
            <Tabs.Content value="assessment">
              <AssessmentTab caseId={i.caseId} />
            </Tabs.Content>
            <Tabs.Content value="duplicates">
              <DuplicatesTab i={i} />
            </Tabs.Content>
            <Tabs.Content value="volunteers">
              <VolunteersTab i={i} />
            </Tabs.Content>
            <Tabs.Content value="vet">
              <VetTab i={i} />
            </Tabs.Content>
            <Tabs.Content value="timeline">
              <TimelineTab caseId={i.caseId} />
            </Tabs.Content>
          </div>
          <aside className="space-y-4">
            <AssignmentCard i={i} onOpenAssignment={() => setTab('volunteers')} />
            <ReporterContact contact={i.reporterContact} />
            <StatusControl i={i} />
            <Suspense fallback={<Skeleton className="h-56 w-full" />}>
              <MiniMap lat={i.location.lat} lng={i.location.lng} approximate={i.location.approximate} severity={i.severity} />
            </Suspense>
            <ButtonLink to={`/cases/${i.caseId}`} variant="ghost" className="w-full">
              Reporter’s tracking view
            </ButtonLink>
            <p className="text-xs text-ink-muted">Buttons here follow your role, but the server must check every action: hiding a control is not security.</p>
          </aside>
        </div>
      </Tabs.Root>
    </div>
  );
}

/* ---------------- Overview ---------------- */

function Overview({ i }: { i: Incident }) {
  return (
    <div className="space-y-5">
      <Card className="p-5">
        <StatusStepper status={i.status} />
      </Card>
      <div className="grid gap-5 md:grid-cols-[1fr_1fr]">
        <div className="grid grid-cols-2 gap-2">
          {i.photos.length ? i.photos.slice(0, 4).map((p, n) => <Photo key={p.url} photo={p} className={cn('rounded-2xl border-2 border-ink', n === 0 ? 'col-span-2 aspect-[4/3]' : 'aspect-square')} sizes="400px" />) : <div className="col-span-2 grid aspect-[4/3] place-items-center rounded-2xl border-2 border-dashed border-ink/30 text-sm text-ink-muted">No photos attached</div>}
        </div>
        <Card className="space-y-3 p-5">
          <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Report</h2>
          <p className="text-[15px] leading-relaxed">{i.description}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="font-bold text-ink-muted">Medical help</dt>
            <dd className="capitalize">{i.needsMedical === 'unsure' ? 'Not sure' : i.needsMedical}</dd>
            <dt className="font-bold text-ink-muted">Animals</dt>
            <dd>{i.animalCount}</dd>
            <dt className="font-bold text-ink-muted">Reported</dt>
            <dd>{dateTime(i.reportedAt)}</dd>
            {i.occurredAt && (
              <>
                <dt className="font-bold text-ink-muted">Seen</dt>
                <dd>{dateTime(i.occurredAt)}</dd>
              </>
            )}
            <dt className="font-bold text-ink-muted">Location</dt>
            <dd className="flex items-start gap-1">
              <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {i.location.locality}
              {i.location.landmark ? ` · ${i.location.landmark}` : ''}
            </dd>
          </dl>
          <ApproxBadge approximate={i.location.approximate} />
          {i.assignedRescuer && (
            <p className="flex items-center gap-1.5 text-sm">
              <ShieldCheck className="size-4 text-ok-ink" aria-hidden /> Assigned: <strong>{i.assignedRescuer.name}</strong>
            </p>
          )}
          {i.linkedCaseIds?.length ? (
            <p className="flex items-center gap-1.5 text-sm">
              <Link2 className="size-4" aria-hidden /> Linked reports: {i.linkedCaseIds.join(', ')}
            </p>
          ) : null}
          <a href={`https://www.openstreetmap.org/directions?to=${i.location.lat}%2C${i.location.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-bold underline underline-offset-2">
            Directions <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </Card>
      </div>
    </div>
  );
}

/* ---------------- Status control ---------------- */

function StatusControl({ i }: { i: Incident }) {
  // Real records: only statuses the server stores (at_vet / volunteer_requested exist in demo data only).
  const options = nextStatuses(i.status).filter((s) => i.origin !== 'supabase' || s in STATUS_TO);
  const [next, setNext] = useState<IncidentStatus | ''>('');
  const [note, setNote] = useState('');
  const m = useUpdateStatus(i.caseId);
  const { canWork } = useCasePermissions(i);
  return (
    <Card className="p-4">
      <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Update status</h2>
      <p className="mt-1 text-sm text-ink-muted">Now: {INCIDENT_STATUS[i.status].label}</p>
      {!canWork ? (
        <p className="mt-3 flex items-start gap-2 text-sm">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden /> Only the assigned rescuer or an admin can update this case.
        </p>
      ) : options.length === 0 ? (
        <p className="mt-3 text-sm">This case is finished.</p>
      ) : (
        <form
          className="mt-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!next) return;
            m.mutate({ status: next, note: note || undefined }, { onSuccess: () => { setNext(''); setNote(''); } });
          }}
        >
          <label htmlFor="next-status" className="sr-only">
            New status
          </label>
          <Select id="next-status" value={next} onChange={(e) => setNext(e.target.value as IncidentStatus)}>
            <option value="">Choose the next status…</option>
            {options.map((s) => (
              <option key={s} value={s}>
                {INCIDENT_STATUS[s].label}
              </option>
            ))}
          </Select>
          <label htmlFor="status-note" className="sr-only">
            Note for the timeline
          </label>
          <Textarea id="status-note" className="min-h-16 text-sm" placeholder="Note for the timeline (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" className="w-full" disabled={!next} loading={m.isPending}>
            Save update
          </Button>
          {m.isError && <p role="alert" className="text-sm font-semibold text-danger-ink">{(m.error as Error).message}</p>}
          {m.isSuccess && <p role="status" className="text-sm font-semibold text-ok-ink">Status updated.</p>}
        </form>
      )}
    </Card>
  );
}

/* ---------------- Feature 2: AI assessment ---------------- */

function AssessmentTab({ caseId }: { caseId: string }) {
  const q = useAssessment(caseId);
  const review = useReviewAssessment(caseId);
  const run = useRunAssessment(caseId);
  const { can } = useAuth();
  const admin = can('admin');
  const [adjusting, setAdjusting] = useState(false);
  const [sev, setSev] = useState<Severity>('high');
  const [note, setNote] = useState('');
  const [showWhy, setShowWhy] = useState(true);
  const a = q.data?.data;

  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const runAgain = admin && (
    <div>
      <Button size="sm" loading={run.isPending} icon={<Bot className="size-4" aria-hidden />} onClick={() => run.mutate()}>
        {a ? 'Run AI again' : 'Run AI'}
      </Button>
      {run.error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-ink">
          {(run.error as Error).message}
        </p>
      )}
    </div>
  );
  if (!a)
    return (
      <div className="space-y-3">
        <EmptyState title="No assessment yet" body="The AI assessment for this case hasn’t arrived. It will appear here once the backend has analysed the report." />
        {runAgain}
      </div>
    );

  if (a.status === 'pending' || a.status === 'processing') {
    return (
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl border-2 border-ink bg-powder">
              <Bot className="size-6 animate-pulse" aria-hidden />
            </span>
            <div>
              <p className="label-caps text-ink-muted">AI assessment in progress</p>
              <p className="text-sm text-ink-muted">Analysing uploaded photos and report details…</p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => q.refetch()}>
            Refresh
          </Button>
        </div>
      </Card>
    );
  }

  if (a.status === 'failed' || a.status === 'skipped') {
    return (
      <Card className="border-danger-ink/40 bg-rose/20 p-5 space-y-3">
        <div className="flex items-start gap-3">
          <Bot className="mt-0.5 size-5 shrink-0 text-danger-ink" aria-hidden />
          <div>
            <p className="font-bold text-danger-ink">
              {a.status === 'skipped' ? 'AI assessment skipped' : 'AI assessment failed'}
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              {a.failureReason || 'The AI provider could not complete this assessment. No AI-generated insight is available; human review is required.'}
            </p>
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={() => q.refetch()}>
          Check again
        </Button>
        {runAgain}
      </Card>
    );
  }

  const final = a.review.finalSeverity ?? a.suggested;
  const severityLabel = SEVERITY[a.suggested].label;
  const observed = a.observedConditions ?? [];
  const assistance = a.recommendedAttention?.assistance ?? [];
  const missing = a.missingInformation ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-2xl border-2 border-dashed border-ink/40 bg-powder/40 p-4 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          <strong>AI suggestion, not a veterinary diagnosis.</strong> It helps prioritise the queue. An admin confirms or adjusts it.
        </p>
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-4 p-5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <span className={cn('grid size-16 place-items-center rounded-2xl border-2 border-ink', { critical: 'bg-rose', high: 'bg-butter', moderate: 'bg-powder', low: 'bg-pistachio', unclear: 'bg-butter' }[a.suggested])}>
              <Bot className="size-7" aria-hidden />
            </span>
            <div>
              <p className="label-caps text-ink-muted">Severity category</p>
              <p className="font-display text-4xl font-semibold">{severityLabel}</p>
              <p className="text-sm text-ink-muted">
                {a.model ?? a.evidenceProvenance?.modelUsed ?? 'AI assessment'} · {timeAgo(a.createdAt)}
              </p>
            </div>
          </div>
          <div className="text-left md:text-right">
            <p className="label-caps text-ink-muted">Human review</p>
            {a.review.state === 'pending' ? (
              <Badge tone="warn" className="mt-1">Awaiting admin review</Badge>
            ) : (
              <div className="mt-1 space-y-1">
                <Badge tone="ok" icon={<Check className="size-3.5" aria-hidden />}>
                  {a.review.state === 'confirmed' ? 'Confirmed' : 'Adjusted'} · {SEVERITY[final].label}
                </Badge>
                <p className="text-xs text-ink-muted">
                  by {a.review.by} {a.review.at ? `· ${timeAgo(a.review.at)}` : ''}
                </p>
              </div>
            )}
          </div>
        </div>

        {a.aiInsight?.text && (
          <div className="border-t border-line bg-butter/25 px-5 py-4">
            <p className="label-caps inline-flex items-center gap-1.5 text-ink">
              <Sparkles className="size-3.5" aria-hidden />
              AI INSIGHT
            </p>
            <p className="mt-1.5 text-[15px] leading-relaxed">{a.aiInsight.text}</p>
          </div>
        )}

        <div className="grid gap-4 border-t border-line px-5 py-4 md:grid-cols-2">
          <div>
            <p className="label-caps text-ink-muted">Observed conditions (from image)</p>
            {observed.length > 0 ? (
              <ul className="mt-2 space-y-1.5 text-sm">
                {observed.map((o, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-ink" aria-hidden />
                    <span>
                      {o.observation}{' '}
                      <span className="text-xs text-ink-muted">({o.basis.replace(/_/g, ' ')})</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-sm text-ink-muted">No visual observations available from image.</p>
            )}
          </div>

          <div>
            <p className="label-caps text-ink-muted">Recommended attention</p>
            <div className="mt-2 space-y-1.5 text-sm">
              {a.recommendedAttention?.urgency && (
                <p>
                  <strong>Urgency:</strong> {a.recommendedAttention.urgency}
                </p>
              )}
              {a.recommendedAttention?.medicalAttention && (
                <p>
                  <strong>Medical attention:</strong> {a.recommendedAttention.medicalAttention}
                </p>
              )}
              {assistance.length > 0 && (
                <p>
                  <strong>Recommended help:</strong> {assistance.map((h) => h.replace(/_/g, ' ')).join(', ')}
                </p>
              )}
              {a.recommendedAttention?.reason && (
                <p className="text-ink-muted">{a.recommendedAttention.reason}</p>
              )}
            </div>
          </div>
        </div>

        {(a.descriptionEvidence?.description || missing.length > 0) && (
          <button type="button" onClick={() => setShowWhy((s) => !s)} aria-expanded={showWhy} className="flex w-full items-center justify-between border-t border-line px-5 py-3 text-sm font-bold hover:bg-bg">
            <span className="inline-flex items-center gap-2">
              <Sparkles className="size-4" aria-hidden /> Evidence details &amp; missing information
            </span>
            <ChevronDown className={cn('size-4 transition-transform', showWhy && 'rotate-180')} aria-hidden />
          </button>
        )}
        {showWhy && (a.descriptionEvidence?.description || missing.length > 0) && (
          <div className="space-y-3 border-t border-line px-5 py-4 text-sm">
            {a.descriptionEvidence?.description && (
              <div>
                <p className="font-bold">Reporter description evidence</p>
                <p className="mt-0.5 text-ink-muted">{a.descriptionEvidence.description}</p>
              </div>
            )}
            {missing.length > 0 && (
              <div>
                <p className="font-bold">Missing information</p>
                <ul className="mt-1 space-y-1 text-ink-muted">
                  {missing.map((m) => (
                    <li key={m} className="flex gap-2">
                      <span className="mt-2 size-1.5 shrink-0 rounded-full bg-ink" aria-hidden />
                      {m}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        {a.review.note && <p className="border-t border-line px-5 py-3 text-sm">Reviewer note: {a.review.note}</p>}
      </Card>

      <FollowUpQuestionsCard caseId={caseId} canAnswer={admin || Boolean(a)} />

      {a.review.state === 'pending' && !admin && <p className="rounded-xl bg-powder/60 p-3 text-sm font-semibold text-info-ink">An admin reviews and confirms the priority before the case is released.</p>}
      {a.review.state === 'pending' && admin && (
        <Card className="p-5">
          <h2 className="font-sans text-lg font-extrabold">Your review</h2>
          {!adjusting ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {/* 'Unclear' is a request for a human decision, not a priority to rubber-stamp. */}
              {a.suggested !== 'unclear' && (
                <Button loading={review.isPending} icon={<Check className="size-4" aria-hidden />} onClick={() => review.mutate({ action: 'confirm' })}>
                  Confirm {SEVERITY[a.suggested].label.toLowerCase()} priority
                </Button>
              )}
              <Button variant={a.suggested === 'unclear' ? 'primary' : 'ghost'} onClick={() => { setSev(a.suggested); setAdjusting(true); }}>
                {a.suggested === 'unclear' ? 'Set priority' : 'Adjust priority'}
              </Button>
            </div>
          ) : (
            <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); review.mutate({ action: 'adjust', severity: sev, note: note || undefined }); }}>
              <fieldset>
                <legend className="mb-2 text-sm font-bold">Set priority</legend>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(SEVERITY) as Severity[]).map((s) => (
                    <label key={s} className={cn('inline-flex h-10 cursor-pointer items-center rounded-full border-2 px-4 text-sm font-bold has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-ink', sev === s ? 'border-ink bg-ink text-bg' : 'border-ink/25')}>
                      <input type="radio" name="sev" className="sr-only" checked={sev === s} onChange={() => setSev(s)} />
                      {SEVERITY[s].label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label htmlFor="adj-note" className="text-sm font-bold">
                Reason <span className="font-medium text-ink-muted">(optional)</span>
              </label>
              <Textarea id="adj-note" className="min-h-20" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Photo shows heavy bleeding" />
              <div className="flex gap-2">
                <Button type="submit" loading={review.isPending}>
                  Save priority
                </Button>
                <Button variant="quiet" onClick={() => setAdjusting(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {review.isError && <p role="alert" className="mt-2 text-sm font-semibold text-danger-ink">{(review.error as Error).message}</p>}
        </Card>
      )}
    </div>
  );
}

/* ---------------- Feature 3: duplicates ---------------- */

function DuplicatesTab({ i }: { i: Incident }) {
  const q = useDuplicates(i.caseId);
  const decide = useDecideDuplicate(i.caseId);
  const admin = useAuth().can('admin');
  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const list = q.data?.data ?? [];
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-2xl border-2 border-dashed border-ink/40 bg-butter/40 p-4 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          These reports <strong>may</strong> describe the same animal. Nothing is merged automatically. Compare them and decide.
        </p>
      </div>
      {list.length === 0 ? (
        <EmptyState title="No likely duplicates" body="No other reports nearby look similar to this one." />
      ) : (
        list.map((c) => (
          <Card key={c.incident.caseId} className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
              <p className="font-bold">
                Possible match: <span className="font-mono">{c.incident.displayId ?? c.incident.caseId}</span>
              </p>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold">Similarity {Math.round(c.similarity * 100)}%</span>
                <span className="h-2 w-24 overflow-hidden rounded-full border border-ink bg-surface" aria-hidden>
                  <span className="block h-full bg-apricot" style={{ width: `${c.similarity * 100}%` }} />
                </span>
              </div>
            </div>
            <div className="grid gap-0 md:grid-cols-2">
              {[i, c.incident].map((x, n) => (
                <div key={x.caseId} className={cn('p-5', n === 0 && 'border-b border-line md:border-r md:border-b-0')}>
                  <p className="label-caps text-ink-muted">{n === 0 ? 'This case' : 'Other report'}</p>
                  <Photo photo={x.photos[0]} className="mt-2 aspect-[4/3] rounded-xl border-2 border-ink" sizes="360px" />
                  <p className="mt-2 font-mono text-sm font-bold">{x.displayId ?? x.caseId}</p>
                  <p className="mt-1 text-sm">{x.description}</p>
                  <p className="mt-2 text-xs text-ink-muted">
                    {animalLabel(x.animalType)} · {INCIDENT_CATEGORY[x.category].label} · {x.location.locality} · {dateTime(x.reportedAt)}
                  </p>
                </div>
              ))}
            </div>
            <div className="border-t border-line bg-bg px-5 py-4">
              <p className="text-sm font-bold">Why it might match</p>
              <ul className="mt-1 flex flex-wrap gap-2">
                {c.reasons.map((r) => (
                  <li key={r} className="rounded-full border border-ink/25 bg-surface px-2.5 py-1 text-xs font-bold">
                    {r}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-ink-muted">
                {distance(c.distanceM)} apart · {Math.round(c.minutesApart)} min between reports
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {c.decision ? (
                  <Badge tone={c.decision === 'linked' ? 'ok' : 'neutral'} icon={c.decision === 'linked' ? <Link2 className="size-3.5" /> : <Split className="size-3.5" />}>
                    {c.decision === 'linked' ? `Linked to ${i.caseId}` : 'Marked as a separate case'}
                  </Badge>
                ) : !admin ? (
                  <span className="text-sm text-ink-muted">An admin decides whether reports are the same animal.</span>
                ) : (
                  <>
                    <Button size="sm" icon={<Link2 className="size-4" aria-hidden />} loading={decide.isPending && decide.variables?.other === c.incident.caseId && decide.variables.decision === 'linked'} onClick={() => decide.mutate({ other: c.incident.caseId, decision: 'linked' })}>
                      Same animal: link to this case
                    </Button>
                    <Button size="sm" variant="ghost" icon={<Split className="size-4" aria-hidden />} onClick={() => decide.mutate({ other: c.incident.caseId, decision: 'separate' })}>
                      Different: keep separate
                    </Button>
                  </>
                )}
              </div>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

/* ---------------- Feature 4: volunteers ---------------- */

function VolunteersTab({ i }: { i: Incident }) {
  const q = useVolunteerMatches(i.caseId);
  const invite = useInviteVolunteer(i.caseId);
  const sim = useSimulateVolunteerResponse(i.caseId);
  const assign = useAssignCase(i.caseId);
  const { admin } = useCasePermissions(i);
  if (!admin)
    return (
      <Card className="p-5">
        <h2 className="text-xl font-semibold">Assignment</h2>
        <p className="mt-2 text-ink-muted">{CASE_STAGE[caseStage(i)].hint}</p>
        <p className="mt-3 text-sm">Admins release cases and can assign or offer them to a specific verified rescuer. Use the panel beside this to accept an available case.</p>
      </Card>
    );
  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const list = q.data?.data ?? [];
  const isMock = q.data?.source === 'mock';
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted">Verified rescuers only, ranked by distance, availability, free capacity and skills. <strong>Assign</strong> gives them the case now; <strong>Offer</strong> lets them accept it themselves.</p>
      {i.assignedRescuer && (
        <p className="flex items-center gap-2 rounded-xl bg-pistachio/60 p-3 text-sm font-semibold text-ok-ink">
          <Check className="size-4" aria-hidden /> Assigned to {i.assignedRescuer.name}. Nobody else can take this case.
        </p>
      )}
      {assign.isError && <p role="alert" className="text-sm font-semibold text-danger-ink">{(assign.error as Error).message}</p>}
      {list.length === 0 && <EmptyState title="No volunteers available" body="No verified volunteers match this case right now." />}
      <ul className="grid gap-3 md:grid-cols-2">
        {list.map((m) => (
          <li key={m.rescuer.id}>
            <Card className="flex h-full flex-col p-4">
              <div className="flex items-start gap-3">
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl border-2 border-ink bg-pistachio font-display text-xl font-semibold">{m.rescuer.displayName.slice(0, 1)}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{m.rescuer.displayName}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <VerifiedBadge verified={m.rescuer.verified} />
                    <Badge tone={m.rescuer.availability === 'available' ? 'ok' : m.rescuer.availability === 'busy' ? 'warn' : 'neutral'} className="capitalize">
                      {m.rescuer.availability}
                    </Badge>
                  </div>
                </div>
                <span className="text-right">
                  <span className="block font-display text-2xl font-semibold">{Math.round(m.score * 100)}</span>
                  <span className="text-[10px] font-bold tracking-wider text-ink-muted uppercase">Match</span>
                </span>
              </div>
              <ul className="mt-3 space-y-1 text-sm">
                {m.reasons.map((r) => (
                  <li key={r} className="flex gap-2">
                    <span className="mt-2 size-1 shrink-0 rounded-full bg-ink" aria-hidden />
                    {r}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-4">
                {m.invite.state === 'none' && !i.assignedRescuer && (
                  <div className="grid grid-cols-2 gap-2">
                    <Button size="sm" icon={<Hand className="size-4" aria-hidden />} loading={assign.isPending && assign.variables === m.rescuer.id} onClick={() => assign.mutate(m.rescuer.id)}>
                      Assign
                    </Button>
                    <Button size="sm" variant="ghost" icon={<UserPlus className="size-4" aria-hidden />} loading={invite.isPending && invite.variables === m.rescuer.id} onClick={() => invite.mutate(m.rescuer.id)}>
                      Offer
                    </Button>
                  </div>
                )}
                {m.invite.state === 'pending' && !i.assignedRescuer && (
                  <div className="space-y-2">
                    <Badge tone="warn" icon={<Clock className="size-3.5" aria-hidden />}>
                      Offered · waiting for them to accept
                    </Badge>
                    {isMock && (
                      <div className="rounded-xl border border-dashed border-ink/40 p-2 text-xs">
                        <p className="font-bold">Demo only: simulate the rescuer’s reply</p>
                        <div className="mt-1.5 flex gap-2">
                          <Button size="sm" variant="secondary" onClick={() => sim.mutate({ rescuerId: m.rescuer.id, accept: true })}>
                            Accepts
                          </Button>
                          <Button size="sm" variant="quiet" onClick={() => sim.mutate({ rescuerId: m.rescuer.id, accept: false })}>
                            Declines
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {(m.invite.state === 'accepted' || i.assignedRescuer?.id === m.rescuer.id) && <Badge tone="ok" icon={<Check className="size-3.5" aria-hidden />}>Assigned</Badge>}
                {m.invite.state === 'declined' && <Badge tone="neutral" icon={<X className="size-3.5" aria-hidden />}>Declined</Badge>}
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- Feature 6: vet coordination ---------------- */

function VetTab({ i }: { i: Incident }) {
  const vets = useNearbyVets(i.caseId);
  const reqs = useVetRequests(i.caseId);
  const request = useRequestVet(i.caseId);
  const { canWork } = useCasePermissions(i);
  const [only24, setOnly24] = useState(i.severity === 'critical');
  if (vets.isLoading) return <Skeleton className="h-64 w-full" />;
  if (vets.isError) return <ErrorState error={vets.error} onRetry={() => vets.refetch()} />;
  const requests = reqs.data?.data ?? [];
  const list = (vets.data?.data ?? []).filter((v) => !only24 || v.emergency24h);
  return (
    <div className="space-y-5">
      {request.isError && (
        <p role="alert" className="rounded-xl bg-rose/30 p-3 text-sm font-semibold text-danger-ink">
          {(request.error as Error).message} You can still call the clinic or use Directions.
        </p>
      )}
      {requests.length > 0 && (
        <Card className="p-4">
          <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Coordination status</h2>
          <ul className="mt-2 space-y-2">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="inline-flex items-center gap-2 font-semibold">
                  <Stethoscope className="size-4" aria-hidden /> {r.facility.name}
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone={r.state === 'accepted' ? 'ok' : r.state === 'declined' ? 'danger' : r.state === 'sent' ? 'warn' : 'neutral'}>
                    {r.state === 'sent' ? 'Requested · awaiting clinic' : r.state === 'no_response' ? 'No response' : r.state === 'accepted' ? 'Clinic accepted' : 'Clinic declined'}
                  </Badge>
                  <span className="text-xs text-ink-muted">{timeAgo(r.at)}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-muted">Clinic responses are recorded by the backend; ResQLink never marks a clinic as confirmed on its behalf.</p>
        </Card>
      )}
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-bold">
        <input type="checkbox" className="size-5 accent-[#35333C]" checked={only24} onChange={(e) => setOnly24(e.target.checked)} /> Only verified 24-hour emergency clinics
      </label>
      {list.length === 0 ? (
        <EmptyState title="No clinics match" body="Try showing all clinics." />
      ) : (
        <ul className="space-y-3">
          {list.map((v) => {
            const already = requests.some((r) => r.facility.id === v.id);
            return (
              <li key={v.id}>
                <Card className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{v.name}</p>
                    <p className="text-sm text-ink-muted">
                      {v.locality} · {v.distanceKm.toFixed(1)} km · {v.hours ?? 'Hours not verified'}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {v.emergency24h ? <Badge tone="danger">24-hour emergency</Badge> : v.emergency24h === null ? <Badge>Emergency hours not verified</Badge> : null}
                      {v.services.slice(0, 3).map((s) => (
                        <Badge key={s} tone="info">
                          {s}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <a className="inline-flex h-9 items-center gap-1 rounded-[var(--radius-btn)] border-2 border-ink px-3 text-sm font-bold hover:bg-peach" href={`https://www.openstreetmap.org/directions?to=${v.location.lat}%2C${v.location.lng}`} target="_blank" rel="noreferrer">
                      Directions <ExternalLink className="size-3.5" aria-hidden />
                    </a>
                    <Button size="sm" disabled={already || !canWork} title={canWork ? undefined : 'Only the assigned rescuer or an admin can request a vet'} loading={request.isPending && request.variables?.facilityId === v.id} icon={<Send className="size-4" aria-hidden />} onClick={() => request.mutate({ facilityId: v.id })}>
                      {already ? 'Requested' : 'Request assistance'}
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function TimelineTab({ caseId }: { caseId: string }) {
  const tl = useTimeline(caseId, true);
  if (tl.isLoading) return <Skeleton className="h-64 w-full" />;
  if (tl.isError) return <ErrorState error={tl.error} onRetry={() => tl.refetch()} />;
  return (
    <Card className="p-5">
      <CaseTimeline events={tl.data?.data ?? []} />
    </Card>
  );
}

/* ---------------- Assignment (release / accept) ---------------- */

export function StageBadge({ i, className }: { i: Incident; className?: string }) {
  const st = CASE_STAGE[caseStage(i)];
  return <span className={cn('inline-flex h-7 items-center rounded-full px-2.5 text-xs font-extrabold', TONE_CLASSES[st.tone], className)}>{st.label}</span>;
}

function AssignmentCard({ i, onOpenAssignment }: { i: Incident; onOpenAssignment: () => void }) {
  const { admin, mine, canAccept, offered } = useCasePermissions(i);
  const release = useReleaseCase(i.caseId);
  const accept = useAcceptCase(i.caseId);
  const decline = useDeclineCase(i.caseId);
  const stage = caseStage(i);
  const err = (release.error ?? accept.error ?? decline.error) as Error | null;
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Assignment</h2>
        <StageBadge i={i} />
      </div>
      <p className="mt-2 text-sm text-ink-muted">{CASE_STAGE[stage].hint}</p>
      {i.assignedRescuer && (
        <p className="mt-3 flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="size-4 text-ok-ink" aria-hidden /> {mine ? 'You are the assigned rescuer.' : admin ? `Assigned to ${i.assignedRescuer.name}` : 'Assigned to another verified rescuer.'}
        </p>
      )}
      {!i.assignedRescuer && !admin && !canAccept && stage === 'awaiting_release' && (
        <p className="mt-3 flex items-start gap-2 text-sm">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden /> Not released yet. You can accept it once an admin makes it available.
        </p>
      )}
      <div className="mt-3 grid gap-2">
        {canAccept && (
          <Button loading={accept.isPending} disabled={decline.isPending} icon={<Hand className="size-4" aria-hidden />} onClick={() => accept.mutate()}>
            {offered ? 'Accept the offered case' : 'Accept this case'}
          </Button>
        )}
        {canAccept && offered && (
          <Button variant="ghost" loading={decline.isPending} disabled={accept.isPending} onClick={() => decline.mutate()}>
            Decline
          </Button>
        )}
        {admin && stage === 'awaiting_release' && (
          <Button loading={release.isPending} icon={<Megaphone className="size-4" aria-hidden />} onClick={() => release.mutate()}>
            Release to verified rescuers
          </Button>
        )}
        {admin && !i.assignedRescuer && INCIDENT_STATUS[i.status].active && (
          <Button variant="ghost" icon={<UserPlus className="size-4" aria-hidden />} onClick={onOpenAssignment}>
            Assign or offer to a rescuer
          </Button>
        )}
      </div>
      {err && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-ink">
          {err.message}
        </p>
      )}
      {release.isSuccess && (
        <p role="status" className="mt-2 text-sm font-semibold text-ok-ink">
          {release.data.data.message ?? (release.data.data.notified > 0 ? `Released. ${release.data.data.notified} nearby rescuer(s) notified.` : 'Released. No eligible rescuer was found nearby yet; the case is open for any verified rescuer.')}
        </p>
      )}
      {decline.isSuccess && !offered && !i.assignedRescuer && (
        <p role="status" className="mt-2 text-sm font-semibold text-ok-ink">
          Offer declined. The case can still go to another rescuer.
        </p>
      )}
      {accept.isSuccess && (
        <p role="status" className="mt-2 text-sm font-semibold text-ok-ink">
          The case is yours. The reporter can see that a verified rescuer is on the way.
        </p>
      )}
    </Card>
  );
}

function ReporterContact({ contact }: { contact?: Incident['reporterContact'] }) {
  if (!contact) return null;
  return (
    <div className="rounded-xl border-2 border-ink/20 bg-bg p-3 text-sm">
      <p className="label-caps text-ink-muted">Reporter</p>
      {contact.name && <p className="mt-1 font-bold">{contact.name}</p>}
      {contact.phone && (
        <a className="mt-1 block font-semibold underline" href={`tel:${contact.phone.replace(/[^+\d]/g, '')}`}>
          {contact.phone}
        </a>
      )}
      {contact.whatsapp && contact.whatsapp !== contact.phone && <p className="mt-1">WhatsApp: {contact.whatsapp}</p>}
      {contact.email && (
        <a className="mt-1 block break-all underline" href={`mailto:${contact.email}`}>
          {contact.email}
        </a>
      )}
    </div>
  );
}
