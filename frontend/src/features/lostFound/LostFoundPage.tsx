import { useState } from 'react';
import { useParams } from 'react-router';
import { HeartHandshake, Info, MapPinned, ShieldQuestion, Sparkles } from 'lucide-react';
import { useAuth } from '@/services/auth';
import { useLostFoundItem, useLostFoundMatches, useMarkReunited } from '@/services/queries';
import { ANIMAL_TYPE } from '@/config/status';
import { dateOnly, timeAgo } from '@/lib/format';
import { cn } from '@/lib/cn';
import { DemoBadge } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { SectionLabel } from '@/components/ui/Card';
import { EmptyState, ErrorState, ProgressBar, Skeleton } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { BackLink, DetailSkeleton, Fact, useRefetchAware } from '@/features/community/kit';
import type { LostFoundListing, LostFoundMatch } from '@/types/domain';
import { KindBadge, ListingStatusBadge, listingTitle } from './meta';

const BACK = '/community?tab=lost-found';

export default function LostFoundPage() {
  const { id } = useParams();
  return <LostFoundDetail key={id} id={id} />;
}

function LostFoundDetail({ id }: { id?: string }) {
  const q = useRefetchAware(useLostFoundItem(id));
  const { user, can } = useAuth();
  const reunite = useMarkReunited(id ?? '');
  const [active, setActive] = useState(0);

  if (q.isPending) return <DetailSkeleton />;
  if (q.isError)
    return (
      <div className="wrap py-10">
        <BackLink to={BACK}>Back to lost &amp; found</BackLink>
        <ErrorState className="mt-4" error={q.error} onRetry={q.refetch} />
      </div>
    );

  const l = q.data.data;
  const canManage = can('admin') || (user?.name !== undefined && user.name === l.authorName);
  const photo = l.photos[active] ?? l.photos[0];

  return (
    <div className="wrap pt-6 pb-16">
      <BackLink to={BACK}>Back to lost &amp; found</BackLink>

      <div className="mt-4 grid gap-8 lg:grid-cols-[1.15fr_1fr] lg:gap-12">
        <div>
          <Photo photo={photo} priority className="aspect-[4/3] rounded-[var(--radius-card)] border-2 border-ink" sizes="(min-width: 1024px) 55vw, 100vw" fallbackTone={l.kind === 'lost' ? 'bg-rose' : 'bg-pistachio'} />
          {l.photos.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {l.photos.map((p, i) => (
                <button
                  key={p.url}
                  type="button"
                  onClick={() => setActive(i)}
                  aria-label={`Show photo ${i + 1} of ${l.photos.length}`}
                  aria-pressed={i === active}
                  className={cn('size-16 shrink-0 overflow-hidden rounded-xl border-2 transition-colors', i === active ? 'border-ink' : 'border-transparent opacity-70 hover:opacity-100')}
                >
                  <img src={p.url} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="flex flex-wrap items-center gap-2">
            <KindBadge kind={l.kind} />
            <ListingStatusBadge status={l.status} />
            <DemoBadge source={q.data.source} />
          </div>
          <h1 className="mt-3 text-4xl font-semibold md:text-5xl">{listingTitle(l)}</h1>
          <p className="mt-2 text-ink-muted">
            Posted by <span className="font-semibold text-ink">{l.authorName}</span> · {timeAgo(l.date)}
          </p>
          <p className="mt-5 text-lg leading-relaxed">{l.description}</p>

          <dl className="mt-6 rounded-[var(--radius-card)] border border-line bg-surface px-5 py-1">
            <Fact label="Animal" value={ANIMAL_TYPE[l.animalType]} />
            <Fact label="Colour" value={l.colour} />
            <Fact label="Distinguishing marks" value={l.marks} />
            <Fact label="Breed" value={l.breed} />
            <Fact label={l.kind === 'lost' ? 'Missing since' : 'Found on'} value={dateOnly(l.date)} />
            <Fact
              label="Area"
              value={
                <span className="flex flex-wrap items-center gap-2">
                  {l.location.locality}
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted">
                    <MapPinned className="size-3.5" aria-hidden />
                    Approximate area, not an exact address
                  </span>
                </span>
              }
            />
          </dl>

          <div className="mt-6 flex gap-3 rounded-[var(--radius-card)] border-2 border-ink bg-butter/50 p-4">
            <Info className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="text-sm">
              <p className="font-bold">Recognise this pet?</p>
              <p className="mt-1 text-ink-muted">Contact through the ResQLink team and we will pass your message on. Contact details are never shown publicly, to protect owners and finders.</p>
            </div>
          </div>

          {canManage && l.status === 'active' && (
            <div className="mt-6 flex flex-col gap-2">
              <Button variant="secondary" loading={reunite.isPending} onClick={() => reunite.mutate()} icon={<HeartHandshake className="size-4" aria-hidden />}>
                Mark as reunited
              </Button>
              {reunite.isError && (
                <p role="alert" className="text-sm font-semibold text-danger-ink">
                  We couldn't update this listing: {reunite.error instanceof Error ? reunite.error.message : 'please try again.'}
                </p>
              )}
            </div>
          )}
          {l.status === 'reunited' && (
            <p className="mt-6 flex items-center gap-2 rounded-[var(--radius-card)] bg-pistachio p-4 font-bold text-ok-ink">
              <HeartHandshake className="size-5" aria-hidden />
              Back home. This pet has been reunited with their family.
            </p>
          )}
        </div>
      </div>

      {l.status === 'active' && <MatchesPanel listing={l} />}
    </div>
  );
}

function MatchesPanel({ listing }: { listing: LostFoundListing }) {
  const q = useLostFoundMatches(listing.id);
  return (
    <section aria-labelledby="matches-heading" className="mt-14">
      <SectionLabel>Matching</SectionLabel>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h2 id="matches-heading" className="text-3xl font-semibold">
          Possible <em className="italic-accent">matches</em>
        </h2>
        <DemoBadge source={q.data?.source} />
      </div>
      <p className="mt-2 max-w-2xl text-ink-muted">
        We compare {listing.kind === 'lost' ? 'found' : 'lost'} listings by animal type, area, colour and marks. A similarity score is a lead, not proof: the ResQLink team confirms every match before anyone is put in touch.
      </p>
      <div className="mt-6">
        {q.isPending ? (
          <div className="grid gap-4" role="status" aria-label="Looking for matches">
            <Skeleton className="h-56 w-full rounded-[var(--radius-card)]" />
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : q.data.data.length === 0 ? (
          <EmptyState title="No likely matches yet" body={`We'll keep checking new ${listing.kind === 'lost' ? 'found' : 'lost'} listings against this one.`} />
        ) : (
          <ul className="flex flex-col gap-6">
            {q.data.data.map((m) => (
              <li key={m.listing.id}>
                <MatchCard me={listing} match={m} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function MatchCard({ me, match }: { me: LostFoundListing; match: LostFoundMatch }) {
  const pct = Math.round(match.score * 100);
  const other = match.listing;
  return (
    <article className="overflow-hidden rounded-[var(--radius-card)] border-2 border-ink bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink bg-peach px-5 py-3">
        <p className="inline-flex items-center gap-2 font-bold">
          <ShieldQuestion className="size-5" aria-hidden />
          Possible match — not confirmed
        </p>
        <div className="flex min-w-48 items-center gap-3">
          <span className="text-sm font-extrabold whitespace-nowrap">Similarity: {pct}%</span>
          <ProgressBar value={pct} label={`Similarity ${pct}%`} tone="butter" className="flex-1" />
        </div>
      </header>
      <div className="grid md:grid-cols-[1fr_1fr_0.9fr]">
        <ComparisonColumn heading="This listing" listing={me} />
        <ComparisonColumn heading="Candidate" listing={other} link className="border-t border-line md:border-t-0 md:border-l" />
        <div className="border-t border-line bg-bg p-5 md:border-t-0 md:border-l">
          <h3 className="inline-flex items-center gap-1.5 font-sans text-sm font-extrabold tracking-wide uppercase">
            <Sparkles className="size-4" aria-hidden />
            Why it might match
          </h3>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {match.reasons.map((r) => (
              <li key={r} className="flex gap-2">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-ink" aria-hidden />
                {r}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-ink-muted">Think this is the same animal? Contact through the ResQLink team so we can check with both sides.</p>
        </div>
      </div>
    </article>
  );
}

function ComparisonColumn({ heading, listing: l, link, className }: { heading: string; listing: LostFoundListing; link?: boolean; className?: string }) {
  return (
    <div className={cn('p-5', className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-sans text-sm font-extrabold tracking-wide uppercase">{heading}</h3>
        <KindBadge kind={l.kind} />
      </div>
      <Photo photo={l.photos[0]} className="mt-3 aspect-[4/3] rounded-xl" sizes="(min-width: 768px) 30vw, 100vw" fallbackTone={l.kind === 'lost' ? 'bg-rose' : 'bg-pistachio'} />
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-ink-muted">Colour</dt>
        <dd className="font-semibold">{l.colour}</dd>
        <dt className="text-ink-muted">Marks</dt>
        <dd className={cn('font-semibold', !l.marks && 'font-medium text-ink-muted italic')}>{l.marks ?? 'Not provided'}</dd>
        <dt className="text-ink-muted">Area</dt>
        <dd className="font-semibold">{l.location.locality} (approx.)</dd>
        <dt className="text-ink-muted">Date</dt>
        <dd className="font-semibold">{dateOnly(l.date)}</dd>
      </dl>
      {link && (
        <ButtonLink to={`/lost-found/${l.id}`} variant="ghost" size="sm" className="mt-4 min-h-11">
          View candidate listing
        </ButtonLink>
      )}
    </div>
  );
}
