import { useParams } from 'react-router';
import { Mail, MapPinned, ShieldAlert } from 'lucide-react';
import { useRescuer } from '@/services/queries';
import { number } from '@/lib/format';
import { DemoBadge, VerifiedBadge } from '@/components/ui/Badge';
import { SectionLabel } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/States';
import { BackLink, DetailSkeleton } from '@/features/community/kit';
import { AvailabilityBadge, freeCapacity, isVerified, KIND_LABEL, Portrait } from './meta';

export default function RescuerPage() {
  const { id } = useParams();
  const q = useRescuer(id);

  if (q.isPending) return <DetailSkeleton />;
  if (q.isError)
    return (
      <div className="wrap py-10">
        <BackLink to="/rescuers">Back to rescuers</BackLink>
        <ErrorState className="mt-4" error={q.error} onRetry={q.refetch} />
      </div>
    );

  const r = q.data.data;
  const free = freeCapacity(r);
  const contactIsLink = r.publicContact ? /^https?:\/\//.test(r.publicContact) : false;
  const contactIsEmail = r.publicContact ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.publicContact) : false;

  return (
    <div className="wrap max-w-4xl pt-6 pb-16">
      <BackLink to="/rescuers">Back to rescuers</BackLink>

      <header className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-7">
        <Portrait rescuer={r} size="lg" />
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <AvailabilityBadge value={r.availability} />
            <VerifiedBadge verified={isVerified(r)} />
            <DemoBadge source={q.data.source} />
          </div>
          <h1 className="mt-3 text-4xl font-semibold md:text-5xl">{r.displayName}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 text-ink-muted">
            <span>{KIND_LABEL[r.kind]}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <MapPinned className="size-4" aria-hidden />
              Around {r.locality} (approximate area)
            </span>
          </p>
        </div>
      </header>

      <dl className="mt-8 grid grid-cols-3 divide-x divide-line rounded-[var(--radius-card)] border-2 border-ink bg-surface">
        <div className="p-4 md:p-5">
          <dt className="label-caps text-ink-muted">Rescues</dt>
          <dd className="mt-1 font-display text-3xl font-semibold md:text-4xl">{r.rescuesCompleted !== undefined ? number(r.rescuesCompleted) : '—'}</dd>
        </div>
        <div className="p-4 md:p-5">
          <dt className="label-caps text-ink-muted">Active cases</dt>
          <dd className="mt-1 font-display text-3xl font-semibold md:text-4xl">{r.activeCases}</dd>
        </div>
        <div className="bg-butter/60 p-4 md:p-5">
          <dt className="label-caps text-ink-muted">Free capacity</dt>
          <dd className="mt-1 font-display text-3xl font-semibold md:text-4xl">
            {free}
            <span className="font-sans text-base font-semibold text-ink-muted"> of {r.capacity}</span>
          </dd>
        </div>
      </dl>

      <div className="mt-10 grid gap-10 md:grid-cols-[1.4fr_1fr]">
        <div>
          <section aria-labelledby="about-heading">
            <SectionLabel>About</SectionLabel>
            <h2 id="about-heading" className="mt-2 text-2xl font-semibold">
              In their <em className="italic-accent">words</em>
            </h2>
            <p className={r.bio ? 'mt-3 text-lg leading-relaxed' : 'mt-3 text-ink-muted italic'}>{r.bio ?? "This rescuer hasn't written a bio yet."}</p>
          </section>
          <section aria-labelledby="skills-heading" className="mt-8">
            <h2 id="skills-heading" className="text-2xl font-semibold">
              Skills
            </h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {r.skills.map((s) => (
                <li key={s} className="rounded-full border-2 border-ink bg-peach px-3 py-1.5 text-sm font-bold">
                  {s}
                </li>
              ))}
            </ul>
          </section>
        </div>

        <aside aria-labelledby="contact-heading" className="self-start rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <h2 id="contact-heading" className="font-sans text-base font-extrabold">
            Getting in touch
          </h2>
          {r.publicContact ? (
            <div className="mt-3">
              <p className="text-sm text-ink-muted">Public contact shared by this rescuer:</p>
              {contactIsLink ? (
                <a href={r.publicContact} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1.5 font-bold break-all underline underline-offset-2">
                  {r.publicContact}
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ) : contactIsEmail ? (
                <a href={`mailto:${r.publicContact}`} className="mt-1 inline-flex min-h-11 items-center gap-1.5 font-bold break-all underline underline-offset-2">
                  <Mail className="size-4 shrink-0" aria-hidden />
                  {r.publicContact}
                </a>
              ) : (
                <p className="mt-1 font-bold break-words">{r.publicContact}</p>
              )}
            </div>
          ) : (
            <p className="mt-3 text-sm text-ink-muted">Rescuers' personal contact details are private. Report an animal through ResQLink and a coordinator will bring in the right rescuer.</p>
          )}
          <p className="mt-4 flex gap-2 border-t border-line pt-4 text-xs text-ink-muted">
            <ShieldAlert className="size-4 shrink-0" aria-hidden />
            For emergencies, always report through ResQLink so the case is tracked and the nearest available rescuer is alerted.
          </p>
        </aside>
      </div>
    </div>
  );
}
