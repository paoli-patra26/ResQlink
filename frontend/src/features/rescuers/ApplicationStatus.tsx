import type { ReactNode } from 'react';
import { ArrowRight, CircleAlert, Clock3, FileText, Hourglass, Image as ImageIcon, RotateCcw, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { VERIFICATION } from '@/config/status';
import { dateOnly, timeAgo } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { RescuerApplication } from '@/types/domain';

const STATE_STYLE = {
  pending: { ground: 'bg-butter/50', icon: Hourglass, iconGround: 'bg-butter' },
  verified: { ground: 'bg-pistachio/50', icon: ShieldCheck, iconGround: 'bg-pistachio' },
  rejected: { ground: 'bg-rose/40', icon: CircleAlert, iconGround: 'bg-rose' },
} as const;

/**
 * The applicant's view of their rescuer application. Used on the apply page (full) and on the
 * profile (compact). Phone and evidence are never shown here beyond the applicant's own data.
 */
export function ApplicationStatusCard({
  application: a,
  compact,
  onReapply,
  className,
}: {
  application: Pick<RescuerApplication, 'state' | 'submittedAt' | 'serviceArea' | 'skills' | 'reviewedAt' | 'rejectionReason' | 'evidence' | 'fullName'>;
  compact?: boolean;
  onReapply?: () => void;
  className?: string;
}) {
  const st = STATE_STYLE[a.state];
  const v = VERIFICATION[a.state];
  const Icon = st.icon;

  let title: ReactNode;
  let body: ReactNode;
  if (a.state === 'pending') {
    title = (
      <>
        Waiting for <em className="italic-accent">verification</em>
      </>
    );
    body = 'A ResQLink admin reviews every application by hand. Until yours is approved you will not appear in the rescuer directory, and you cannot accept or help with cases. We will notify you as soon as it has been reviewed.';
  } else if (a.state === 'verified') {
    title = (
      <>
        You're a verified <em className="italic-accent">rescuer</em>
      </>
    );
    body = 'Your profile is listed in the public directory with an approximate area only. You can now see released cases and accept the ones near you.';
  } else {
    title = (
      <>
        Not approved <em className="italic-accent">this time</em>
      </>
    );
    body = 'Your application was reviewed and was not approved yet. You are welcome to apply again with more detail about your rescue experience.';
  }

  return (
    <section aria-labelledby="application-status-title" className={cn('rounded-[var(--radius-card)] border-2 border-ink bg-surface', a.state === 'verified' && 'shadow-[var(--shadow-pop)]', className)}>
      <div className={cn('flex items-start gap-4 rounded-t-[calc(var(--radius-card)-2px)] p-5 md:p-6', st.ground, compact && 'rounded-b-[calc(var(--radius-card)-2px)]')}>
        <span className={cn('grid size-12 shrink-0 place-items-center rounded-full border-2 border-ink', st.iconGround)}>
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <Badge tone={v.tone} className="ring-1 ring-ink/15">
            {v.label}
          </Badge>
          <h2 id="application-status-title" className={cn('mt-2 font-semibold', compact ? 'text-xl' : 'text-2xl md:text-3xl')}>
            {title}
          </h2>
          <p className={cn('mt-2 text-ink-muted', compact ? 'text-sm' : 'max-w-2xl')}>{body}</p>
          {a.state === 'rejected' && (
            <div className="mt-3 rounded-[var(--radius-input)] border-2 border-ink/20 bg-surface p-3 text-sm">
              <p className="label-caps text-ink-muted">Reason from the reviewer</p>
              <p className={cn('mt-1', a.rejectionReason ? 'font-semibold' : 'text-ink-muted italic')}>{a.rejectionReason ?? 'No reason was given.'}</p>
            </div>
          )}
          {compact && (
            <ButtonLink to="/rescuers/apply" variant="ghost" size="sm" className="mt-4 h-11" iconRight={<ArrowRight className="size-4" aria-hidden />}>
              {a.state === 'rejected' ? 'Read and apply again' : 'View my application'}
            </ButtonLink>
          )}
        </div>
      </div>

      {!compact && (
        <div className="p-5 md:p-6">
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="label-caps text-ink-muted">Submitted</dt>
              <dd className="mt-1 inline-flex items-center gap-1.5 font-semibold">
                <Clock3 className="size-4" aria-hidden />
                <time dateTime={a.submittedAt} title={dateOnly(a.submittedAt)}>
                  {timeAgo(a.submittedAt)}
                </time>
              </dd>
            </div>
            <div>
              <dt className="label-caps text-ink-muted">Service area</dt>
              <dd className="mt-1 font-semibold">{a.serviceArea} (approximate)</dd>
            </div>
            {a.reviewedAt && (
              <div>
                <dt className="label-caps text-ink-muted">Reviewed</dt>
                <dd className="mt-1 font-semibold">{dateOnly(a.reviewedAt)}</dd>
              </div>
            )}
          </dl>
          {a.skills.length > 0 && (
            <ul className="mt-5 flex flex-wrap gap-1.5" aria-label="Skills you listed">
              {a.skills.map((s) => (
                <li key={s} className="rounded-full border border-ink/25 bg-bg px-2.5 py-1 text-xs font-bold">
                  {s}
                </li>
              ))}
            </ul>
          )}
          {a.evidence.length > 0 && (
            <ul className="mt-5 flex flex-col gap-1.5 text-sm" aria-label="Supporting files (visible to admins only)">
              {a.evidence.map((e) => (
                <li key={e.name} className="flex items-center gap-2 text-ink-muted">
                  {e.kind === 'photo' ? <ImageIcon className="size-4 shrink-0" aria-hidden /> : <FileText className="size-4 shrink-0" aria-hidden />}
                  <span className="truncate">{e.name}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-5">
            {a.state === 'verified' && (
              <ButtonLink to="/reports" iconRight={<ArrowRight className="size-4" aria-hidden />}>
                Go to Reports
              </ButtonLink>
            )}
            {a.state === 'rejected' && onReapply && (
              <Button onClick={onReapply} icon={<RotateCcw className="size-4" aria-hidden />}>
                Apply again
              </Button>
            )}
            <ButtonLink to="/rescuers" variant="ghost">
              Browse verified rescuers
            </ButtonLink>
          </div>
        </div>
      )}
    </section>
  );
}
