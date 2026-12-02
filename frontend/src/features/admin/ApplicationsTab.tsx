import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Check, CheckCircle2, ExternalLink, FileText, Lock, ShieldAlert, ShieldCheck, X, XCircle } from 'lucide-react';
import { useApplications, useReviewApplication } from '@/services/queries';
import { VERIFICATION } from '@/config/status';
import { timeAgo, dateTime } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { RescuerApplication, VerificationState } from '@/types/domain';
import { Button } from '@/components/ui/Button';
import { Badge, DemoBadge } from '@/components/ui/Badge';
import { Segmented } from '@/components/ui/Controls';
import { Field, Textarea } from '@/components/ui/Field';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { Sheet } from '@/components/ui/Sheet';
import { Photo } from '@/components/ui/Photo';
import { useMediaQuery } from './useMediaQuery';

type Filter = VerificationState | 'all';
type Decision = 'approve' | 'reject';

const FILTER_LABEL: Record<Filter, string> = { pending: 'Pending', verified: 'Approved', rejected: 'Rejected', all: 'All' };
const EMPTY_COPY: Record<Filter, { title: string; body: string }> = {
  pending: { title: 'Nothing waiting for review', body: 'New rescuer applications will appear here as soon as they are submitted.' },
  verified: { title: 'No approved applications yet', body: 'Approved applicants are listed here with who reviewed them and when.' },
  rejected: { title: 'No rejected applications', body: 'Applications you do not approve are kept here with the reason given.' },
  all: { title: 'No applications yet', body: 'People who apply to become rescuers will appear here for review.' },
};

const isPermissionError = (e: unknown) => e instanceof Error && e.name === 'PermissionError';
const errorText = (e: unknown) =>
  isPermissionError(e)
    ? 'Only admins can review rescuer applications. Switch the demo view to “Admin” and try again.'
    : e instanceof Error
      ? e.message
      : 'Something went wrong. Try again.';

interface Flash {
  id: string;
  name: string;
  decision: Decision;
}

export function ApplicationsTab() {
  const q = useApplications();
  const [filter, setFilter] = useState<Filter>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const isDesktop = useMediaQuery('(min-width: 1024px)');

  const apps = q.data?.data;
  const counts = { pending: 0, verified: 0, rejected: 0, all: apps?.length ?? 0 } as Record<Filter, number>;
  apps?.forEach((a) => (counts[a.state] += 1));
  const visible = apps ? [...(filter === 'all' ? apps : apps.filter((a) => a.state === filter))].sort((a, b) => Number(b.state === 'pending') - Number(a.state === 'pending')) : undefined;
  const selected = apps?.find((a) => a.id === selectedId) ?? null;

  const onReviewed = (app: RescuerApplication, decision: Decision) => setFlash({ id: app.id, name: app.fullName, decision });

  const detail = selected && <ApplicationDetail key={selected.id} app={selected} onReviewed={onReviewed} justReviewed={flash?.id === selected.id ? flash.decision : undefined} />;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-semibold">Rescuer applications</h2>
        {apps && <Badge tone={counts.pending ? 'warn' : 'ok'}>{counts.pending ? `${counts.pending} awaiting review` : 'All reviewed'}</Badge>}
        <DemoBadge source={q.data?.source} className="ml-auto" />
      </div>

      <div className="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        <Segmented<Filter>
          label="Filter applications"
          value={filter}
          onChange={setFilter}
          options={(Object.keys(FILTER_LABEL) as Filter[]).map((f) => ({
            value: f,
            label: (
              <>
                {FILTER_LABEL[f]}
                {apps && (f === 'pending' || f === 'all') && (
                  <span className={cn('rounded-full px-1.5 text-xs', filter === f ? 'bg-bg/20' : 'bg-ink/8')}>
                    {counts[f]}
                    <span className="sr-only"> applications</span>
                  </span>
                )}
              </>
            ),
          }))}
        />
      </div>

      <div aria-live="polite" className="empty:hidden">
        {flash && (
          <div className={cn('mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-input)] border-2 p-3 text-sm', flash.decision === 'approve' ? 'border-ok-ink/40 bg-pistachio/50' : 'border-ink/25 bg-surface')}>
            {flash.decision === 'approve' ? <CheckCircle2 className="size-5 shrink-0 text-ok-ink" aria-hidden /> : <XCircle className="size-5 shrink-0 text-ink-muted" aria-hidden />}
            <p className="min-w-0 flex-1">
              <span className="font-bold">{flash.name}</span>
              {flash.decision === 'approve'
                ? ' is approved. They now appear in the verified directory and can be assigned cases.'
                : ' was not approved. The application moved to Rejected.'}
            </p>
            <Button
              size="sm"
              variant="quiet"
              className="h-11"
              iconRight={<ArrowRight className="size-4" aria-hidden />}
              onClick={() => {
                setFilter(flash.decision === 'approve' ? 'verified' : 'rejected');
                setSelectedId(flash.id);
              }}
            >
              View in {flash.decision === 'approve' ? 'Approved' : 'Rejected'}
            </Button>
            <button type="button" onClick={() => setFlash(null)} aria-label="Dismiss message" className="grid size-11 place-items-center rounded-full hover:bg-ink/6">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        )}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
        <div className="min-w-0">
          {q.isPending ? (
            <ListSkeleton />
          ) : q.isError ? (
            <ErrorState error={isPermissionError(q.error) ? new Error(errorText(q.error)) : q.error} onRetry={() => q.refetch()} />
          ) : !visible?.length ? (
            <EmptyState title={EMPTY_COPY[filter].title} body={EMPTY_COPY[filter].body} />
          ) : (
            <ul className="flex flex-col gap-2.5" aria-label={`${FILTER_LABEL[filter]} applications`}>
              {visible.map((a) => (
                <li key={a.id}>
                  <ApplicantRow app={a} selected={a.id === selectedId} onOpen={() => setSelectedId(a.id)} />
                </li>
              ))}
            </ul>
          )}
        </div>

        {isDesktop && (
          <aside aria-label="Application details" className="sticky top-24 max-h-[calc(100dvh-7rem)] min-w-0 overflow-y-auto rounded-[var(--radius-card)] p-1">
            {detail ?? (
              <div className="paw-pattern rounded-[var(--radius-card)] border-2 border-dashed border-ink/20 px-6 py-14 text-center">
                <p className="font-display text-xl font-semibold">Choose an applicant</p>
                <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">Their full application, evidence and review actions open here.</p>
              </div>
            )}
          </aside>
        )}
      </div>

      {!isDesktop && (
        <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setSelectedId(null)} title={selected?.fullName ?? 'Application'} description="Rescuer application">
          {detail}
        </Sheet>
      )}

      <p className="mt-8 flex gap-2 text-xs leading-relaxed text-ink-muted">
        <ShieldAlert className="mt-px size-4 shrink-0" aria-hidden />
        <span>
          The backend must enforce verification on every case action; checks in the browser are not security. Assumed endpoints:{' '}
          <code className="rounded border border-line bg-bg px-1 font-mono break-all">GET /admin/rescuer-applications</code>,{' '}
          <code className="rounded border border-line bg-bg px-1 font-mono break-all">{'PATCH /admin/rescuer-applications/:id {decision, reason}'}</code>.
        </span>
      </p>
    </>
  );
}

function ListSkeleton() {
  return (
    <ul className="flex flex-col gap-2.5" role="status" aria-label="Loading applications">
      {Array.from({ length: 4 }, (_, i) => (
        <li key={i} className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="mt-2 h-4 w-2/3" />
        </li>
      ))}
    </ul>
  );
}

function ApplicantRow({ app, selected, onOpen }: { app: RescuerApplication; selected: boolean; onOpen: () => void }) {
  const pending = app.state === 'pending';
  const v = VERIFICATION[app.state];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={selected || undefined}
      className={cn(
        'group relative flex min-h-11 w-full items-start gap-3 overflow-hidden rounded-[var(--radius-card)] border bg-surface p-4 pl-5 text-left shadow-[var(--shadow-soft)] transition-[box-shadow,border-color] hover:shadow-[var(--shadow-lift)]',
        pending ? 'border-ink/40 bg-butter/25' : 'border-line',
        selected && 'border-2 border-ink shadow-[var(--shadow-pop)] hover:shadow-[var(--shadow-pop)]',
      )}
    >
      <span className={cn('absolute inset-y-0 left-0 w-1.5', pending ? 'bg-butter' : app.state === 'verified' ? 'bg-pistachio' : 'bg-rose')} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-bold">{app.fullName}</span>
          <Badge tone={v.tone}>{pending ? 'Pending' : v.label}</Badge>
        </span>
        <span className="mt-1 block text-sm text-ink-muted">
          {app.serviceArea} · {app.yearsExperience === 0 ? 'New to rescue' : `${app.yearsExperience} ${app.yearsExperience === 1 ? 'year' : 'years'} experience`}
        </span>
        <span className="mt-0.5 block text-xs text-ink-muted">
          Applied <time dateTime={app.submittedAt} title={dateTime(app.submittedAt)}>{timeAgo(app.submittedAt)}</time>
        </span>
      </span>
      <ArrowRight className={cn('mt-1 size-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5', selected && 'text-ink')} aria-hidden />
    </button>
  );
}

/* ---------------- Detail ---------------- */

function ApplicationDetail({ app, onReviewed, justReviewed }: { app: RescuerApplication; onReviewed: (a: RescuerApplication, d: Decision) => void; justReviewed?: Decision }) {
  const [dialog, setDialog] = useState<Decision | null>(null);
  const photos = app.evidence.filter((e) => e.kind === 'photo');
  const docs = app.evidence.filter((e) => e.kind === 'document');
  const v = VERIFICATION[app.state];

  return (
    <article className="rounded-[var(--radius-card)] border border-line bg-surface lg:shadow-[var(--shadow-soft)]">
      <header className="hidden border-b border-line p-5 lg:block">
        <p className="label-caps text-ink-muted">Rescuer application</p>
        <h3 className="mt-1 text-3xl font-semibold">{app.fullName}</h3>
        <HeaderMeta app={app} tone={v.tone} label={v.label} />
      </header>
      <div className="lg:hidden">
        <HeaderMeta app={app} tone={v.tone} label={v.label} />
      </div>

      <div className="flex flex-col gap-6 py-5 lg:p-5">
        <ReviewOutcome app={app} justReviewed={justReviewed} />

        <Section title="Contact">
          <p className="mb-2 flex items-center gap-1.5 text-xs text-ink-muted">
            <Lock className="size-3.5" aria-hidden />
            Visible to admins only. Never shown on the public rescuer profile.
          </p>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Item label="Phone">
              <a href={`tel:${app.phone.replace(/\s/g, '')}`} className="font-semibold underline underline-offset-2">
                {app.phone}
              </a>
            </Item>
            <Item label="Email">
              {app.email ? (
                <a href={`mailto:${app.email}`} className="font-semibold break-all underline underline-offset-2">
                  {app.email}
                </a>
              ) : (
                <span className="text-ink-muted">Not given</span>
              )}
            </Item>
          </dl>
        </Section>

        <Section title="Profile">
          <dl className="grid gap-3 sm:grid-cols-3">
            <Item label="Service area">{app.serviceArea}</Item>
            <Item label="Applying as">{app.kind === 'organisation' ? 'Organisation' : 'Individual'}</Item>
            <Item label="Experience">{app.yearsExperience === 0 ? 'Less than a year' : `${app.yearsExperience} ${app.yearsExperience === 1 ? 'year' : 'years'}`}</Item>
          </dl>
        </Section>

        <Section title="Rescue experience">
          <p className="leading-relaxed">{app.experience}</p>
        </Section>
        <Section title="Previous rescue cases">
          <p className="leading-relaxed">{app.previousCases || <span className="text-ink-muted">None given</span>}</p>
        </Section>
        <Section title="Training">
          <p className="leading-relaxed">{app.training || <span className="text-ink-muted">None given</span>}</p>
        </Section>

        <dl className="grid gap-5 sm:grid-cols-2">
          <div>
            <dt className="label-caps mb-2 text-ink-muted">Skills</dt>
            <dd>
              {app.skills.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {app.skills.map((s) => (
                    <li key={s}>
                      <Badge tone="peach">{s}</Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-ink-muted">None listed</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="label-caps mb-2 text-ink-muted">Availability</dt>
            <dd>{app.availabilityNote || <span className="text-ink-muted">Not given</span>}</dd>
          </div>
        </dl>

        <Section title="Supporting evidence">
          {!app.evidence.length ? (
            <p className="text-ink-muted">No files were attached.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {photos.length > 0 && (
                <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {photos.map((p) => (
                    <li key={p.name} className="min-w-0">
                      {p.url ? (
                        <a href={p.url} target="_blank" rel="noopener noreferrer" className="group block rounded-xl focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink">
                          <Photo photo={{ url: p.url, alt: p.name }} className="aspect-[4/3] rounded-xl border border-line" sizes="200px" imgClassName="transition-transform duration-300 group-hover:scale-[1.03]" />
                          <span className="mt-1 flex items-center gap-1 text-xs font-semibold">
                            <span className="truncate">{p.name}</span>
                            <ExternalLink className="size-3 shrink-0" aria-hidden />
                            <span className="sr-only">(opens in a new tab)</span>
                          </span>
                        </a>
                      ) : (
                        <>
                          <Photo className="aspect-[4/3] rounded-xl border border-line" />
                          <span className="mt-1 block truncate text-xs font-semibold">{p.name}</span>
                          <span className="block text-xs text-ink-muted">File stored by backend</span>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {docs.length > 0 && (
                <ul className="flex flex-col gap-2">
                  {docs.map((d) => (
                    <li key={d.name} className="flex min-h-11 items-center gap-3 rounded-[var(--radius-input)] border border-line bg-bg px-3 py-2">
                      <FileText className="size-5 shrink-0 text-ink-muted" aria-hidden />
                      <span className="min-w-0 flex-1">
                        {d.url ? (
                          <a href={d.url} target="_blank" rel="noopener noreferrer" className="font-semibold break-words underline underline-offset-2">
                            {d.name}
                            <span className="sr-only"> (opens in a new tab)</span>
                          </a>
                        ) : (
                          <>
                            <span className="block font-semibold break-words">{d.name}</span>
                            <span className="block text-xs text-ink-muted">File stored by backend</span>
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Section>
      </div>

      {app.state === 'pending' && (
        <footer className="sticky bottom-0 z-10 flex flex-wrap gap-2 border-t border-line bg-surface py-4 lg:rounded-b-[var(--radius-card)] lg:px-5">
          <Button className="flex-1 sm:flex-none" icon={<Check className="size-4" aria-hidden />} onClick={() => setDialog('approve')}>
            Approve
          </Button>
          <Button variant="ghost" className="flex-1 sm:flex-none" icon={<X className="size-4" aria-hidden />} onClick={() => setDialog('reject')}>
            Reject
          </Button>
        </footer>
      )}

      <ReviewDialog
        app={app}
        decision={dialog}
        onClose={() => setDialog(null)}
        onDone={(d) => {
          setDialog(null);
          onReviewed(app, d);
        }}
      />
    </article>
  );
}

function HeaderMeta({ app, tone, label }: { app: RescuerApplication; tone: (typeof VERIFICATION)['pending']['tone']; label: string }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
      <Badge tone={tone}>{label}</Badge>
      <span>
        Applied <time dateTime={app.submittedAt} title={dateTime(app.submittedAt)}>{timeAgo(app.submittedAt)}</time>
      </span>
    </div>
  );
}

function ReviewOutcome({ app, justReviewed }: { app: RescuerApplication; justReviewed?: Decision }) {
  if (app.state === 'pending')
    return (
      <p className="rounded-[var(--radius-input)] border-2 border-dashed border-ink/30 bg-butter/30 p-3 text-sm">
        <span className="font-bold">Waiting for review.</span> Until approved, this person cannot see or accept rescue cases.
      </p>
    );
  const reviewed = app.reviewedAt ? (
    <>
      {' '}
      by <span className="font-bold">{app.reviewedBy ?? 'an admin'}</span> on <time dateTime={app.reviewedAt}>{dateTime(app.reviewedAt)}</time>
    </>
  ) : app.reviewedBy ? (
    <>
      {' '}
      by <span className="font-bold">{app.reviewedBy}</span>
    </>
  ) : null;
  if (app.state === 'verified')
    return (
      <div className="flex gap-3 rounded-[var(--radius-input)] border-2 border-ok-ink/30 bg-pistachio/50 p-3 text-sm">
        <ShieldCheck className="size-5 shrink-0 text-ok-ink" aria-hidden />
        <div className="min-w-0">
          <p>
            {justReviewed === 'approve' && <span className="font-bold">Decision saved. </span>}
            Approved{reviewed}.
          </p>
          <p className="mt-0.5 text-ink-muted">Listed in the verified directory and eligible for case assignment.</p>
          {app.rescuerId && (
            <Link to={`/rescuers/${app.rescuerId}`} className="mt-1 inline-flex min-h-11 items-center gap-1 font-bold underline underline-offset-2">
              View public profile
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          )}
        </div>
      </div>
    );
  return (
    <div className="flex gap-3 rounded-[var(--radius-input)] border-2 border-danger-ink/30 bg-rose/40 p-3 text-sm">
      <XCircle className="size-5 shrink-0 text-danger-ink" aria-hidden />
      <div className="min-w-0">
        <p>
          {justReviewed === 'reject' && <span className="font-bold">Decision saved. </span>}
          Not approved{reviewed}.
        </p>
        <p className="mt-1">
          <span className="font-bold">Reason: </span>
          {app.rejectionReason ? <span className="break-words">{app.rejectionReason}</span> : <span className="text-ink-muted">No reason given</span>}
        </p>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4 className="label-caps mb-2 font-sans text-ink-muted">{title}</h4>
      {children}
    </section>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[var(--radius-input)] bg-bg px-3 py-2">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 font-semibold break-words">{children}</dd>
    </div>
  );
}

/* ---------------- Approve / reject dialog ---------------- */

function ReviewDialog({ app, decision, onClose, onDone }: { app: RescuerApplication; decision: Decision | null; onClose: () => void; onDone: (d: Decision) => void }) {
  const m = useReviewApplication();
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const approve = decision === 'approve';

  const submit = () => {
    if (!decision) return;
    m.mutate({ id: app.id, decision, reason: decision === 'reject' ? reason.trim() || undefined : undefined }, { onSuccess: () => onDone(decision) });
  };

  return (
    <Sheet
      open={decision !== null}
      onOpenChange={(o) => {
        if (!o && !m.isPending) {
          m.reset();
          onClose();
        }
      }}
      side="center"
      title={approve ? `Approve ${app.fullName}?` : `Reject ${app.fullName}?`}
      description={approve ? 'Confirm this rescuer is ready to take cases.' : 'The application will move to Rejected.'}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-4"
      >
        {approve ? (
          <ul className="flex flex-col gap-2 text-sm">
            <li className="flex gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok-ink" aria-hidden />
              They will appear in the public verified rescuer directory (service area only, never contact details).
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-ok-ink" aria-hidden />
              They become eligible to accept released cases and to be assigned cases in Reports.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-ok-ink" aria-hidden />
              Your name and the time are recorded on the application.
            </li>
          </ul>
        ) : (
          <Field label="Reason" htmlFor={reasonId} optional hint="Helps the applicant know what to work on before reapplying.">
            <Textarea id={reasonId} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="For example: please volunteer alongside a verified rescuer for a few cases first." />
          </Field>
        )}

        {m.isError && (
          <p role="alert" className="flex gap-2 rounded-[var(--radius-input)] border-2 border-danger-ink/40 bg-rose/40 p-3 text-sm font-semibold text-danger-ink">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {errorText(m.error)}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="quiet"
            disabled={m.isPending}
            onClick={() => {
              m.reset();
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button type="submit" variant={approve ? 'primary' : 'danger'} loading={m.isPending} icon={approve ? <Check className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />}>
            {m.isPending ? (approve ? 'Approving…' : 'Rejecting…') : approve ? 'Approve rescuer' : 'Reject application'}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
