import { useEffect } from 'react';
import { Link } from 'react-router';
import { ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/services/auth';
import { useMyReports } from '@/services/queries';
import { PageHeader } from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/Badge';
import { TrackForm } from './TrackForm';
import { trackedCodes } from './tracked';

/** Track a report: signed-in reporters see their reports; guests use case ID + tracking code. */
export default function TrackPage() {
  const { user } = useAuth();
  const mine = useMyReports(user?.id);
  const remembered = Object.keys(trackedCodes());
  useEffect(() => {
    document.title = 'Track a report · ResQLink';
  }, []);

  return (
    <div className="wrap max-w-3xl pb-16">
      <PageHeader
        label="Track a report"
        title={
          <>
            Where’s the animal <em className="italic-accent">now?</em>
          </>
        }
        lead="Enter the case ID and the 6-character tracking code you got after reporting. Only people with both can see the private details of a report."
      />
      <div className="rounded-[var(--radius-sheet)] border-2 border-ink bg-surface p-5 shadow-[var(--shadow-pop)] md:p-7">
        <TrackForm />
        <p className="mt-4 flex items-start gap-2 text-sm text-ink-muted">
          <KeyRound className="mt-0.5 size-4 shrink-0" aria-hidden />
          Lost the code? Anyone can still see a report’s public progress on the rescue map; contact details and exact locations stay private.
        </p>
      </div>

      {(remembered.length > 0 || (user && (mine.data?.data.length ?? 0) > 0)) && (
        <section aria-labelledby="yours" className="mt-10">
          <h2 id="yours" className="text-2xl font-semibold">
            Reports you can follow
          </h2>
          <ul className="mt-4 grid gap-3">
            {(mine.data?.data ?? []).map((i) => (
              <li key={i.caseId}>
                <Link to={`/cases/${i.caseId}`} className="group flex min-h-14 items-center justify-between gap-3 rounded-2xl border-2 border-ink/20 bg-surface px-4 py-3 hover:border-ink">
                  <span className="font-mono font-bold">{i.displayId ?? i.caseId}</span>
                  <span className="flex items-center gap-3">
                    <StatusBadge status={i.status} />
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </span>
                </Link>
              </li>
            ))}
            {remembered
              .filter((id) => !(mine.data?.data ?? []).some((i) => i.caseId === id))
              .map((id) => (
                <li key={id}>
                  <Link to={`/cases/${id}`} className="group flex min-h-14 items-center justify-between gap-3 rounded-2xl border-2 border-ink/20 bg-surface px-4 py-3 hover:border-ink">
                    <span className="font-mono font-bold">{id}</span>
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink-muted">
                      <ShieldCheck className="size-4" aria-hidden /> Saved on this device
                      <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}
