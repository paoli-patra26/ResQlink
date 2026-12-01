import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CalendarDays, MapPin, Megaphone } from 'lucide-react';
import { useLostFound } from '@/services/queries';
import { ANIMAL_TYPE } from '@/config/status';
import { dateOnly } from '@/lib/format';
import { cn } from '@/lib/cn';
import { DemoBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ClearChip, Segmented } from '@/components/ui/Controls';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { StaggerGrid } from '@/components/motion';
import { ChipRow, FilterChip, ResultCount } from '@/features/community/kit';
import type { AnimalType, LostFoundListing } from '@/types/domain';
import { KindBadge, ListingStatusBadge, listingTitle } from './meta';
import { ReportLostFoundSheet } from './ReportLostFoundSheet';

type KindFilter = 'lost' | 'found' | 'all';

export function LostFoundBoard() {
  const q = useLostFound();
  const [kind, setKind] = useState<KindFilter>('all');
  const [animal, setAnimal] = useState<AnimalType | null>(null);
  const [reporting, setReporting] = useState(false);

  const listings = q.data?.data;
  const animalTypes = useMemo(() => (Object.keys(ANIMAL_TYPE) as AnimalType[]).filter((t) => listings?.some((l) => l.animalType === t)), [listings]);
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
            Lost &amp; found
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
            ]}
          />
        </div>
        {animalTypes.length > 0 && (
          <ChipRow label="Animal">
            {animalTypes.map((t) => (
              <FilterChip key={t} selected={animal === t} onClick={() => setAnimal(animal === t ? null : t)}>
                {ANIMAL_TYPE[t]}
              </FilterChip>
            ))}
            {hasFilters && <ClearChip onClick={clear} />}
          </ChipRow>
        )}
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
      className="group flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-soft)] transition-[transform,box-shadow,border-color] duration-200 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 hover:border-ink hover:shadow-[var(--shadow-lift)] active:translate-y-0"
    >
      <div className="relative">
        <Photo photo={l.photos[0]} className={cn('aspect-[4/3]', done && 'grayscale-[40%]')} imgClassName="transition-transform duration-500 group-hover:scale-[1.03]" fallbackTone={l.kind === 'lost' ? 'bg-rose' : 'bg-pistachio'} />
        <div className="absolute top-3 left-3 flex gap-1.5">
          <KindBadge kind={l.kind} />
          <ListingStatusBadge status={l.status} />
        </div>
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="text-xl font-semibold">{listingTitle(l)}</h3>
        <p className="mt-1 text-sm text-ink-muted">
          {ANIMAL_TYPE[l.animalType]} · {l.colour}
          {l.breed ? ` · ${l.breed}` : ''}
        </p>
        <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-4 text-sm">
          <span className="inline-flex items-center gap-1">
            <MapPin className="size-3.5" aria-hidden />
            Near {l.location.locality}
          </span>
          <span className="inline-flex items-center gap-1 text-ink-muted">
            <CalendarDays className="size-3.5" aria-hidden />
            {l.kind === 'lost' ? 'Missing since' : 'Found on'} {dateOnly(l.date)}
          </span>
        </div>
      </div>
    </Link>
  );
}
