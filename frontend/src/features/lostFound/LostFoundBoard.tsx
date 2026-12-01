import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, CalendarDays, Cat, Dog, MapPin, Megaphone } from 'lucide-react';
import { useLostFound } from '@/services/queries';
import { ACTIVE_ANIMALS, animalLabel } from '@/config/status';
import { dateOnly } from '@/lib/format';
import { DemoBadge, OriginTag } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ClearChip, Segmented } from '@/components/ui/Controls';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { StaggerGrid } from '@/components/motion';
import { ChipRow, FilterChip, ResultCount } from '@/features/community/kit';
import type { AnimalType, LostFoundListing } from '@/types/domain';
import { KindBadge, ListingFrame, ListingStatusBadge, listingTitle, LF_KIND } from './meta';
import { ReportLostFoundSheet } from './ReportLostFoundSheet';

type KindFilter = 'lost' | 'found' | 'abandoned' | 'all';

export function LostFoundBoard() {
  const q = useLostFound();
  const [kind, setKind] = useState<KindFilter>('all');
  const [animal, setAnimal] = useState<AnimalType | null>(null);
  const [reporting, setReporting] = useState(false);

  const listings = q.data?.data;
  // Only the animals this version supports are offered as filters; older records still show under “All”.
  const counts = useMemo(() => Object.fromEntries(ACTIVE_ANIMALS.map((t) => [t, (listings ?? []).filter((l) => l.animalType === t).length])) as Record<AnimalType, number>, [listings]);
  const filtered = useMemo(() => (listings ?? []).filter((l) => (kind === 'all' || l.kind === kind) && (!animal || l.animalType === animal)), [listings, kind, animal]);
  const hasFilters = kind !== 'all' || Boolean(animal);
  const clear = () => {
    setKind('all');
    setAnimal(null);
  };

  return (
    <section aria-labelledby="lf-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 id="lf-heading" className="text-3xl font-semibold">
            Lost / Abandoned
          </h2>
          <DemoBadge source={q.data?.source} />
        </div>
        <Button icon={<Megaphone className="size-4" aria-hidden />} onClick={() => setReporting(true)}>
          Report lost or found pet
        </Button>
      </div>
      <p className="mt-2 max-w-2xl text-ink-muted">
        Listings show an approximate area only. To reach the person who posted, contact through the ResQLink team. We never publish phone numbers.
      </p>

      <div className="mt-6 flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 md:p-5">
        <div className="overflow-x-auto">
          <Segmented<KindFilter>
            label="Listing kind"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: 'All' },
              { value: 'lost', label: 'Lost' },
              { value: 'found', label: 'Found' },
              { value: 'abandoned', label: 'Abandoned' },
            ]}
          />
        </div>
        <ChipRow label="Animal">
          {ACTIVE_ANIMALS.map((t) => (
            <FilterChip
              key={t}
              selected={animal === t}
              onClick={() => setAnimal(animal === t ? null : t)}
              count={counts[t]}
              icon={t === 'cat' ? <Cat className="size-4" aria-hidden /> : <Dog className="size-4" aria-hidden />}
            >
              {animalLabel(t)}s
            </FilterChip>
          ))}
          {hasFilters && <ClearChip onClick={clear} />}
        </ChipRow>
      </div>

      <div className="mt-6">
        {q.isPending ? (
          <CardSkeletons count={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={listings?.length ? 'No listings match' : 'No lost or found pets right now'}
            body={listings?.length ? 'Try a different animal or switch to “All”.' : 'If you have lost a pet or found one, post it here so neighbours can keep an eye out.'}
            action={
              listings?.length ? (
                <Button variant="ghost" onClick={clear}>
                  Clear filters
                </Button>
              ) : (
                <Button onClick={() => setReporting(true)}>Report lost or found pet</Button>
              )
            }
          />
        ) : (
          <>
            <ResultCount count={filtered.length} noun="listing" />
            <StaggerGrid className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((l) => (
                <ListingCard key={l.id} listing={l} />
              ))}
            </StaggerGrid>
          </>
        )}
      </div>

      <ReportLostFoundSheet open={reporting} onOpenChange={setReporting} />
    </section>
  );
}

function ListingCard({ listing: l }: { listing: LostFoundListing }) {
  const done = l.status !== 'active';
  return (
    <Link
      to={`/lost-found/${l.id}`}
      className="hover-wag cursor-paw group flex h-full flex-col rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-[var(--shadow-soft)] transition-[transform,box-shadow,border-color] duration-200 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 hover:border-ink hover:shadow-[var(--shadow-lift)] focus-visible:border-ink active:translate-y-0"
    >
      <div className="relative">
        <ListingFrame listing={l} className="aspect-[4/3]" dim={done} />
        <div className="absolute bottom-3 left-3 flex flex-wrap gap-1.5">
          <KindBadge kind={l.kind} />
          <ListingStatusBadge status={l.status} className="border-2 border-ink" />
        </div>
      </div>
      <div className="flex flex-1 flex-col px-2 pt-4 pb-2">
        <p className="label-caps text-ink-muted">
          {animalLabel(l.animalType)}
          {l.breed ? ` · ${l.breed}` : ''}
        </p>
        <h3 className="mt-1 text-[22px] leading-tight font-semibold">{listingTitle(l)}</h3>
        <OriginTag origin={l.origin} className="mt-1" />
        <p className="mt-1.5 line-clamp-2 text-sm text-ink-muted">{l.colour}{l.marks ? `. ${l.marks}` : ''}</p>
        <div className="mt-auto flex items-end justify-between gap-3 border-t border-dashed border-ink/20 pt-3.5">
          <div className="flex min-w-0 flex-col gap-1 text-sm">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Near {l.location.locality}</span>
              <span className="sr-only">(approximate area)</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-ink-muted">
              <CalendarDays className="size-3.5 shrink-0" aria-hidden />
              {(LF_KIND[l.kind] ?? LF_KIND.found).dateLabel} {dateOnly(l.date)}
            </span>
          </div>
          <span className="wag-target grid size-10 shrink-0 place-items-center rounded-full border-2 border-ink bg-peach transition-colors group-hover:bg-apricot" aria-hidden>
            <ArrowUpRight className="size-4" />
          </span>
        </div>
      </div>
    </Link>
  );
}
