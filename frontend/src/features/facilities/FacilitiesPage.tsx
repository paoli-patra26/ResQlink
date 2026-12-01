import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Clock, MapPin, Siren } from 'lucide-react';
import { useFacilities } from '@/services/queries';
import { FACILITY_TYPE } from '@/config/status';
import { cn } from '@/lib/cn';
import { Badge, DemoBadge, VerifiedBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/Card';
import { ClearChip, Toggle } from '@/components/ui/Controls';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { StaggerGrid } from '@/components/motion';
import { ChipRow, FilterChip, ResultCount, SearchInput } from '@/features/community/kit';
import type { Facility, FacilityType } from '@/types/domain';

const TYPES = Object.keys(FACILITY_TYPE) as FacilityType[];
const TYPE_TONE = { vet: 'info', shelter: 'peach', boarding: 'warn', ngo: 'ok' } as const;

export default function FacilitiesPage() {
  const q = useFacilities();
  const [type, setType] = useState<FacilityType | null>(null);
  const [service, setService] = useState<string | null>(null);
  const [emergency, setEmergency] = useState(false);
  const [search, setSearch] = useState('');

  const facilities = q.data?.data;
  const services = useMemo(() => [...new Set((facilities ?? []).flatMap((f) => f.services))].sort((a, b) => a.localeCompare(b)), [facilities]);
  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (facilities ?? []).filter(
      (f) =>
        (!type || f.type === type) &&
        (!service || f.services.includes(service)) &&
        (!emergency || f.emergency24h === true) &&
        (!s || f.name.toLowerCase().includes(s) || f.locality.toLowerCase().includes(s)),
    );
  }, [facilities, type, service, emergency, search]);

  const hasFilters = Boolean(type) || Boolean(service) || emergency || search.trim() !== '';
  const clear = () => {
    setType(null);
    setService(null);
    setEmergency(false);
    setSearch('');
  };

  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Facilities"
        title={
          <>
            Care, <em className="italic-accent">close</em> by
          </>
        }
        lead="Vet clinics, shelters, boarding and rescue organisations across Bangalore. Verified details are checked by the ResQLink team."
        actions={<DemoBadge source={q.data?.source} />}
      />

      <div className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 md:p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <SearchInput id="facility-search" label="Search facilities by name or area" value={search} onChange={setSearch} placeholder="Search by name or area" className="md:max-w-sm md:flex-1" />
          <div className="rounded-2xl border-2 border-ink bg-rose/40 px-4 py-2.5 md:w-80">
            <Toggle id="emergency-only" checked={emergency} onCheckedChange={setEmergency} label="24-hour emergency" description="Only places verified as open round the clock" swatch={<Siren className="size-5 shrink-0" aria-hidden />} />
          </div>
        </div>
        <ChipRow label="Type">
          {TYPES.map((t) => (
            <FilterChip key={t} selected={type === t} onClick={() => setType(type === t ? null : t)}>
              {FACILITY_TYPE[t]}
            </FilterChip>
          ))}
        </ChipRow>
        {services.length > 0 && (
          <ChipRow label="Service">
            {services.map((s) => (
              <FilterChip key={s} selected={service === s} onClick={() => setService(service === s ? null : s)}>
                {s}
              </FilterChip>
            ))}
            {hasFilters && <ClearChip onClick={clear} />}
          </ChipRow>
        )}
      </div>

      <div className="mt-8">
        {q.isPending ? (
          <CardSkeletons count={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={facilities?.length ? 'No facilities match' : 'No facilities listed yet'}
            body={facilities?.length ? 'Try removing a filter or searching a nearby area.' : 'The ResQLink team is adding verified clinics and shelters.'}
            action={
              facilities?.length ? (
                <Button variant="ghost" onClick={clear}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <ResultCount count={filtered.length} noun="facility" plural="facilities" />
            <StaggerGrid className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((f) => (
                <FacilityCard key={f.id} facility={f} />
              ))}
            </StaggerGrid>
          </>
        )}
      </div>
    </div>
  );
}

function FacilityCard({ facility: f }: { facility: Facility }) {
  return (
    <Link
      to={`/facilities/${f.id}`}
      className="group flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-soft)] transition-[transform,box-shadow,border-color] duration-200 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 hover:border-ink hover:shadow-[var(--shadow-lift)] active:translate-y-0"
    >
      {f.photo && <Photo photo={f.photo} className="aspect-[4/3]" imgClassName="transition-transform duration-500 group-hover:scale-[1.03]" />}
      <div className={cn('flex flex-1 flex-col p-5', !f.photo && 'border-t-8 border-t-peach')}>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={TYPE_TONE[f.type]}>{FACILITY_TYPE[f.type]}</Badge>
          <VerifiedBadge verified={f.verified} />
          {f.emergency24h === true && (
            <Badge tone="danger" icon={<Siren className="size-3.5" aria-hidden />}>
              24h emergency
            </Badge>
          )}
        </div>
        <h2 className="mt-3 text-xl font-semibold">{f.name}</h2>
        <p className="mt-1 inline-flex items-center gap-1 text-sm text-ink-muted">
          <MapPin className="size-3.5" aria-hidden />
          {f.locality}
        </p>
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Services">
          {f.services.slice(0, 4).map((s) => (
            <li key={s} className="rounded-full border border-ink/25 bg-bg px-2.5 py-0.5 text-xs font-bold">
              {s}
            </li>
          ))}
          {f.services.length > 4 && <li className="px-1 py-0.5 text-xs font-bold text-ink-muted">+{f.services.length - 4} more</li>}
        </ul>
        <p className={cn('mt-auto flex items-center gap-1.5 pt-4 text-sm', f.hours ? 'font-semibold' : 'text-ink-muted italic')}>
          <Clock className="size-4 not-italic" aria-hidden />
          {f.hours ?? 'Hours not verified'}
        </p>
      </div>
    </Link>
  );
}
