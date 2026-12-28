import { useLocation, useParams } from 'react-router';
import { motion, useReducedMotion } from 'motion/react';
import { Check, ClipboardCopy, FlaskConical, KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useIncident } from '@/services/queries';
import { useAuth } from '@/services/auth';
import { FollowUpQuestionsCard } from '@/features/cases/FollowUpQuestionsCard';
import { WhileYouWaitCard } from '@/features/cases/WhileYouWaitCard';
import { PawPrint } from '@/design/paws';
import { ButtonLink, Button } from '@/components/ui/Button';
import { SeverityBadge, StatusBadge } from '@/components/ui/Badge';
import { ErrorState, Skeleton } from '@/components/ui/States';

/** Confirmation — only reached after the backend (or demo store) returned the saved case. */
export default function ReportDonePage() {
  const { caseId } = useParams();
  const q = useIncident(caseId);
  const { user } = useAuth();
  const reduce = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const inc = q.data?.data;
  // The tracking code is only handed over once, right after reporting (it is not in the URL).
  const trackingCode = (useLocation().state as { trackingCode?: string } | null)?.trackingCode;

  return (
    <div className="wrap max-w-2xl py-10 md:py-16">
      <div className="relative overflow-hidden rounded-[var(--radius-sheet)] border-2 border-ink bg-surface p-6 text-center shadow-[var(--shadow-pop-lg)] md:p-10">
        <motion.span
          className="mx-auto grid size-20 place-items-center rounded-full border-2 border-ink bg-pistachio"
          initial={reduce ? false : { scale: 0.4, rotate: -20 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 260, damping: 16 }}
        >
          <Check className="size-10" strokeWidth={3} aria-hidden />
        </motion.span>
        {!reduce && (
          <div aria-hidden className="pointer-events-none absolute inset-0">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <motion.span
                key={i}
                className="absolute text-apricot"
                style={{ left: `${12 + i * 15}%`, top: '30%' }}
                initial={{ opacity: 0, y: 0 }}
                animate={{ opacity: [0, 1, 0], y: -60 - (i % 3) * 20 }}
                transition={{ duration: 1.4, delay: 0.15 + i * 0.08 }}
              >
                <PawPrint className={i % 2 ? 'size-5 rotate-12' : 'size-4 -rotate-12'} />
              </motion.span>
            ))}
          </div>
        )}
        <h1 className="mt-5 text-4xl font-semibold md:text-5xl">
          Report <em className="italic-accent">received</em>
        </h1>
        <p className="mt-3 text-ink-muted">Thank you for stopping. Keep this case ID to follow what happens next.</p>

        <div className="mx-auto mt-6 inline-flex items-center gap-3 rounded-2xl border-2 border-dashed border-ink bg-butter/60 px-5 py-3">
          <span className="text-xs font-extrabold tracking-widest uppercase">Case ID</span>
          <span className="font-mono text-2xl font-bold tracking-tight">{inc?.displayId ?? caseId}</span>
          <button
            type="button"
            className="grid size-10 place-items-center rounded-full hover:bg-ink/8"
            aria-label="Copy case ID"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(caseId ?? '');
                setCopied(true);
              } catch {
                /* clipboard blocked */
              }
            }}
          >
            {copied ? <Check className="size-4" aria-hidden /> : <ClipboardCopy className="size-4" aria-hidden />}
          </button>
        </div>
        {trackingCode && (
          <div className="mx-auto mt-3 max-w-md rounded-2xl border-2 border-ink bg-peach/70 px-5 py-4 text-left">
            <p className="flex items-center gap-2 text-xs font-extrabold tracking-widest uppercase">
              <KeyRound className="size-4" aria-hidden /> Your tracking code
            </p>
            <p className="mt-1 font-mono text-3xl font-bold tracking-[0.25em]">{trackingCode}</p>
            <p className="mt-1 text-sm text-ink-muted">
              Write it down or take a screenshot. With the case ID it lets you follow this report on <strong>Track a report</strong>, even without an account. Don’t share it publicly. This device remembers it for you.
            </p>
          </div>
        )}
        <p className="sr-only" aria-live="polite">
          {copied ? 'Case ID copied' : ''}
        </p>

        {q.isLoading && <Skeleton className="mx-auto mt-6 h-8 w-64" />}
        {q.isError && <ErrorState className="mt-6" error={q.error} onRetry={() => q.refetch()} />}
        {inc && (
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <StatusBadge status={inc.status} />
            <SeverityBadge severity={inc.severity} pending />
          </div>
        )}
        {q.data?.source === 'mock' && (
          <p className="mx-auto mt-5 flex max-w-md items-start gap-2 rounded-xl bg-bg p-3 text-left text-sm">
            <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
            Demo report: saved in this browser only and not sent to rescuers. The severity shown is a demo suggestion, not an assessment.
          </p>
        )}

        <ol className="mx-auto mt-8 max-w-md space-y-3 text-left text-[15px]">
          {['An admin reviews the AI-suggested priority and checks for duplicates', 'The case is released to verified rescuers nearby; one of them accepts it', 'You follow every step with your case ID and tracking code'].map((t, i) => (
            <li key={t} className="flex items-start gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full border-2 border-ink bg-peach text-xs font-extrabold">{i + 1}</span>
              {t}
            </li>
          ))}
        </ol>

        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <ButtonLink to={`/cases/${caseId}`}>Track this case</ButtonLink>
          <ButtonLink to={`/map?case=${caseId}`} variant="ghost">
            See it on the map
          </ButtonLink>
        </div>
        <Button variant="quiet" size="sm" className="mt-3" onClick={() => window.location.assign('/report')}>
          Report another animal
        </Button>
      </div>

      {inc && (
        <div className="mt-6">
          <WhileYouWaitCard incident={inc} />
        </div>
      )}
      {inc && user && (
        <div className="mt-6">
          <FollowUpQuestionsCard caseId={caseId} canAnswer={user.id === inc.reporterId} />
        </div>
      )}
    </div>
  );
}
