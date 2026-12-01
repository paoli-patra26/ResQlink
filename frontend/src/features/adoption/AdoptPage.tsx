import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { MapPin } from 'lucide-react';
import { useAdoptions } from '@/services/queries';
import { ACTIVE_ANIMALS, animalLabel } from '@/config/status';
import { DemoBadge, OriginTag } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/Card';
import { ClearChip, Segmented } from '@/components/ui/Controls';
import { Select } from '@/components/ui/Field';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { MagneticCard, StaggerGrid } from '@/components/motion';
import { ChipRow, FilterChip, ResultCount } from '@/features/community/kit';
import type { AdoptionListing, AnimalType } from '@/types/domain';
import { AGE_BANDS, AvailabilityBadge, displayName, GENDER, LISTING_TYPE, TypeBadge, type AgeBand } from './meta';

type TypeFilter = 'all' | AdoptionListing['listingType'];

export default function AdoptPage() {
  const q = useAdoptions();
  const [params] = useSearchParams();
  const initialType = params.get('type');
  const [type, setType] = useState<TypeFilter>(
    initialType === 'adoption' || initialType === 'foster' || initialType === 'rehoming' ? initialType : 'all',
  );
  const [animal, setAnimal] = useState<AnimalType | null>(null);
  const [age, setAge] = useState<AgeBand | null>(null);
  const [locality, setLocality] = useState('');

  const listings = q.data?.data;
  const animalTypes = useMemo(() => ACTIVE_ANIMALS.filter((t) => listings?.some((l) => l.animalType === t)), [listings]);
  const localities = useMemo(() => [...new Set((listings ?? []).map((l) => l.locality))].sort(), [listings]);
  const filtered = useMemo(
    () =>
      (listings ?? []).filter(
        (l) =>
          (type === 'all' || l.listingType === type) &&
          (!animal || l.animalType === animal) &&
          (!age || (l.ageMonths !== undefined && AGE_BANDS[age].test(l.ageMonths))) &&
          (!locality || l.locality === locality),
      ),
    [listings, type, animal, age, locality],
  );

  const hasFilters = type !== 'all' || Boolean(animal) || Boolean(age) || Boolean(locality);
  const clear = () => {
    setType('all');
    setAnimal(null);
    setAge(null);
    setLocality('');
  };

  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Adopt & foster"
        title={
          <>
            Find your <em className="italic-accent">forever</em> friend
          </>
        }
        lead="Rescued dogs, cats and more from Bangalore's rescuers and shelters, waiting for a home or a few weeks of foster care."
        actions={<DemoBadge source={q.data?.source} />}
      />

      <div className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 md:p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="overflow-x-auto">
            <Segmented<TypeFilter>
              label="Listing type"
              value={type}
              onChange={setType}
              options={[
                { value: 'all', label: 'All' },
                { value: 'adoption', label: LISTING_TYPE.adoption.label },
                { value: 'foster', label: LISTING_TYPE.foster.label },
                { value: 'rehoming', label: LISTING_TYPE.rehoming.label },
              ]}
            />
          </div>
          <div className="flex items-center gap-2 md:w-64">
            <label htmlFor="adopt-locality" className="sr-only">
              Area
            </label>
            <Select id="adopt-locality" value={locality} onChange={(e) => setLocality(e.target.value)}>
              <option value="">All areas</option>
              {localities.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {animalTypes.length > 0 && (
          <ChipRow label="Animal">
            {animalTypes.map((t) => (
              <FilterChip key={t} selected={animal === t} onClick={() => setAnimal(animal === t ? null : t)}>
                {animalLabel(t)}
              </FilterChip>
            ))}
          </ChipRow>
        )}
        <ChipRow label="Age">
          {(Object.keys(AGE_BANDS) as AgeBand[]).map((a) => (
            <FilterChip key={a} selected={age === a} onClick={() => setAge(age === a ? null : a)}>
              {AGE_BANDS[a].label}
            </FilterChip>
          ))}
          {hasFilters && <ClearChip onClick={clear} />}
        </ChipRow>
      </div>

      <div className="mt-8">
        {q.isPending ? (
          <CardSkeletons count={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={listings?.length ? 'No friends match those filters' : 'No animals listed right now'}
            body={listings?.length ? 'Try a different age, area or listing type.' : 'New rescues are listed as soon as they are ready for a home. Check back soon.'}
            action={
              listings?.length ? (
                <Button variant="ghost" onClick={clear}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <ResultCount count={filtered.length} noun="animal" />
            <StaggerGrid className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((l) => (
                <MagneticCard key={l.id}>
                  <AdoptionCard listing={l} />
                </MagneticCard>
              ))}
            </StaggerGrid>
          </>
        )}
      </div>
    </div>
  );
}

function AdoptionCard({ listing: l }: { listing: AdoptionListing }) {
  return (
    <Link
      to={`/adopt/${l.id}`}
      className="group flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border-2 border-ink bg-surface transition-shadow duration-200 hover:shadow-[var(--shadow-pop-lg)] focus-visible:shadow-[var(--shadow-pop-lg)] active:shadow-[var(--shadow-pop)]"
    >
      <div className="relative">
        <Photo photo={l.photos[0]} className="aspect-[4/5]" imgClassName="transition-transform duration-500 ease-[var(--ease-out-soft)] group-hover:scale-[1.04]" />
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          <TypeBadge type={l.listingType} className="ring-1 ring-ink/30" />
          <AvailabilityBadge status={l.status} />
        </div>
      </div>
      <div className="flex flex-1 flex-col border-t-2 border-ink p-5">
        <h2 className="text-3xl font-semibold">{displayName(l)}</h2>
        <OriginTag origin={l.origin} />
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-sm text-ink-muted">
          <span>{l.ageLabel}</span>
          <span aria-hidden>·</span>
          <span>{GENDER[l.gender]}</span>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1">
            <MapPin className="size-3.5" aria-hidden />
            {l.locality}
          </span>
        </p>
        {l.temperament && l.temperament.length > 0 && (
          <ul className="mt-auto flex flex-wrap gap-1.5 pt-4" aria-label="Temperament">
            {l.temperament.map((t) => (
              <li key={t} className="rounded-full border border-ink/25 bg-bg px-2.5 py-0.5 text-xs font-bold">
                {t}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Link>
  );
}
