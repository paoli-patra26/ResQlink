import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRight, ChevronDown, Clock, LocateFixed, MapPin, Navigation, RotateCcw, Search, Siren, X } from 'lucide-react';
import { useFacilities } from '@/services/queries';
import { FACILITY_TYPE } from '@/config/status';
import { distance as fmtDistance, haversineM } from '@/lib/format';
import { cn } from '@/lib/cn';
import { DemoBadge, VerifiedBadge, OriginTag } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/Card';
import { Chip, ClearChip, Segmented, Toggle } from '@/components/ui/Controls';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { StaggerGrid } from '@/components/motion';
import { PawOutline, PawPrint } from '@/design/paws';
import { PlaceSearch } from '@/components/search/PlaceSearch';
import type { Facility, FacilityType } from '@/types/domain';
import { FacilityPlaceholder } from './FacilityPlaceholder';
import { FACILITY_TYPES, TYPE_META } from './meta';

interface Origin {
  name: string;
  lat: number;
  lng: number;
  device?: boolean;
}

const SERVICES_COLLAPSED = 8;

export default function FacilitiesPage() {
  const q = useFacilities();
  const [type, setType] = useState<FacilityType | null>(null);
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [matchAll, setMatchAll] = useState(true);
  const toggleService = (sv: string) => setSelectedServices((cur) => (cur.includes(sv) ? cur.filter((x) => x !== sv) : [...cur, sv]));
  const [emergency, setEmergency] = useState(false);
  const [search, setSearch] = useState('');
  const [origin, setOrigin] = useState<Origin | null>(null);
  // Bumped to reset the PlaceSearch input when the "Near" chip is removed.
  const [placeKey, setPlaceKey] = useState(0);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const facilities = q.data?.data;
  const term = search.trim().toLowerCase();

  const services = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of facilities ?? []) for (const s of f.services) counts.set(s, (counts.get(s) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
  }, [facilities]);

  const emergencyTotal = useMemo(() => (facilities ?? []).filter((f) => f.emergency24h === true).length, [facilities]);

  // Every filter except type: drives the counts on the type tabs.
  const base = useMemo(
    () =>
      (facilities ?? []).filter(
        (f) =>
          (selectedServices.length === 0 || (matchAll ? selectedServices.every((sv) => f.services.includes(sv)) : selectedServices.some((sv) => f.services.includes(sv)))) &&
          (!emergency || f.emergency24h === true) &&
          (!term || f.name.toLowerCase().includes(term) || f.locality.toLowerCase().includes(term) || (f.address ?? '').toLowerCase().includes(term)),
      ),
    [facilities, selectedServices, matchAll, emergency, term],
  );

  const typeCounts = useMemo(() => {
    const c: Record<FacilityType, number> = { vet: 0, shelter: 0, boarding: 0, ngo: 0 };
    for (const f of base) c[f.type] += 1;
    return c;
  }, [base]);

  const results = useMemo(() => {
    const list = base.filter((f) => !type || f.type === type).map((f) => ({ f, d: origin ? haversineM(origin, f.location) : undefined }));
    if (origin) list.sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
    return list;
  }, [base, type, origin]);

  const hasFilters = Boolean(type) || selectedServices.length > 0 || emergency || term !== '';

  const clearFilters = () => {
    setType(null);
    setSelectedServices([]);
    setEmergency(false);
    setSearch('');
  };
  const clearOrigin = () => {
    setOrigin(null);
    setGeoError(null);
    setPlaceKey((k) => k + 1);
  };
  const resetAll = () => {
    clearFilters();
    if (origin) clearOrigin();
  };

  function locateMe() {
    setGeoError(null);
    if (!('geolocation' in navigator)) {
      setGeoError("This browser can't share your location. Search for a place instead.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setPlaceKey((k) => k + 1);
        setOrigin({ name: 'you', lat: pos.coords.latitude, lng: pos.coords.longitude, device: true });
      },
      (err) => {
        setLocating(false);
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? 'Location access is blocked for this site. Allow it in your browser settings, or search for a place instead.'
            : "We couldn't find your location just now. Try again, or search for a place instead.",
        );
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }

  const originLabel = origin ? (origin.device ? 'you' : origin.name) : '';

  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Facilities"
        title={
          <>
            Care, <em className="italic-accent">close</em> by
          </>
        }
        lead="Vet clinics, shelters, boarding and rescue groups for dogs and cats across Bangalore. Verified details are checked by the ResQLink team."
        actions={<DemoBadge source={q.data?.source} />}
      />

      {/* ---------- Finder ---------- */}
      <section aria-label="Find a facility" className="relative z-20 rounded-[var(--radius-card)] border-2 border-ink bg-surface shadow-[var(--shadow-pop)]">
        {/* 24-hour emergency: the most urgent filter, so it leads the panel. */}
        <div className={cn('rounded-t-[18px] border-b-2 border-ink px-4 py-3 transition-colors md:px-5', emergency ? 'bg-rose' : 'bg-rose/45')}>
          <Toggle
            id="emergency-only"
            checked={emergency}
            onCheckedChange={setEmergency}
            label={<span className="text-base">24-hour emergency only</span>}
            description={
              emergency
                ? 'Showing places verified as open round the clock. Call ahead before you travel.'
                : `Places verified as open round the clock${facilities ? ` (${emergencyTotal} listed)` : ''}`
            }
            swatch={
              <span className="grid size-11 shrink-0 place-items-center rounded-xl border-2 border-ink bg-surface text-danger-ink">
                <Siren className="size-5" aria-hidden />
              </span>
            }
          />
        </div>

        <div className="grid gap-5 p-4 md:p-5 lg:grid-cols-[1fr_1.25fr] lg:gap-6">
          <div>
            <label htmlFor="facility-search" className="label-caps mb-2 block text-ink-muted">
              Name or area
            </label>
            <div className="flex h-12 items-center gap-2 rounded-full border-2 border-ink bg-surface pl-4 transition-shadow focus-within:shadow-[var(--shadow-pop)]">
              <Search className="size-4 shrink-0" aria-hidden />
              <input
                id="facility-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="e.g. Indiranagar or “Pet Hospital”"
                autoComplete="off"
                className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-muted [&::-webkit-search-cancel-button]:appearance-none"
              />
              {search && (
                <button type="button" aria-label="Clear name or area" onClick={() => setSearch('')} className="mr-0.5 grid size-11 shrink-0 place-items-center rounded-full hover:bg-ink/6">
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </div>
          </div>

          <div>
            <p className="label-caps mb-2 text-ink-muted" aria-hidden>
              Near a place
            </p>
            <PlaceSearch
              key={placeKey}
              label="Near a place: sort facilities by distance"
              placeholder="Search a landmark, road or area"
              onPick={(p) => {
                setGeoError(null);
                setOrigin({ name: p.name, lat: p.lat, lng: p.lng });
              }}
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3">
              <button
                type="button"
                onClick={locateMe}
                disabled={locating}
                aria-busy={locating || undefined}
                className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-sm font-bold underline-offset-4 hover:underline disabled:opacity-60"
              >
                <LocateFixed className={cn('size-4', locating && 'animate-pulse')} aria-hidden />
                {locating ? 'Finding you…' : 'Use my location'}
              </button>
              <span className="text-xs text-ink-muted">Nearest places show first.</span>
            </div>
            {geoError && (
              <p role="alert" className="mt-1 rounded-xl border border-danger-ink/30 bg-rose/50 px-3 py-2 text-sm font-semibold text-danger-ink">
                {geoError}
              </p>
            )}
          </div>
        </div>

        <div className="border-t-2 border-dashed border-ink/15 px-4 pt-4 pb-4 md:px-5 md:pb-5">
          <TypeTabs value={type} onChange={setType} counts={typeCounts} total={base.length} />
          {services.length > 0 && <ServiceFilter services={services} value={selectedServices} onToggle={toggleService} onClear={() => setSelectedServices([])} matchAll={matchAll} onMatchAll={setMatchAll} />}
        </div>
      </section>

      {/* ---------- Results ---------- */}
      <section aria-label="Facilities" className="mt-8">
        {q.isPending ? (
          <CardSkeletons count={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : !facilities?.length ? (
          <EmptyState title="No facilities listed yet" body="The ResQLink team is adding verified clinics and shelters. Check back soon." />
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <p aria-live="polite" className="text-ink-muted">
                <span className="font-display text-2xl font-semibold text-ink">{results.length}</span> {results.length === 1 ? 'facility' : 'facilities'}
                {origin && results.length > 0 && <>, nearest to {originLabel} first</>}
              </p>
              {(hasFilters || origin) && (
                <button type="button" onClick={resetAll} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-full text-sm font-bold text-ink-muted underline-offset-4 hover:text-ink hover:underline sm:self-auto">
                  <RotateCcw className="size-3.5" aria-hidden />
                  Reset all
                </button>
              )}
            </div>

            {(hasFilters || origin) && (
              <ul aria-label="Active filters" className="mt-2 flex flex-wrap gap-2">
                {origin && (
                  <ActiveChip tone="bg-powder" icon={<Navigation className="size-3.5" aria-hidden />} onRemove={clearOrigin} label={origin.device ? 'Near you' : `Near ${origin.name}`} />
                )}
                {emergency && <ActiveChip tone="bg-rose" icon={<Siren className="size-3.5" aria-hidden />} onRemove={() => setEmergency(false)} label="24-hour emergency" />}
                {type && <ActiveChip tone={TYPE_META[type].tint} onRemove={() => setType(null)} label={TYPE_META[type].plural} />}
                {selectedServices.map((sv) => (
                  <ActiveChip key={sv} tone="bg-butter" onRemove={() => toggleService(sv)} label={sv} />
                ))}
                {term && <ActiveChip tone="bg-surface" icon={<Search className="size-3.5" aria-hidden />} onRemove={() => setSearch('')} label={`“${search.trim()}”`} />}
              </ul>
            )}

            {results.length === 0 ? (
              <NoMatches
                className="mt-5"
                emergency={emergency}
                term={search.trim()}
                type={type}
                service={selectedServices.length > 0}
                onEmergencyOff={() => setEmergency(false)}
                onTypeAll={() => setType(null)}
                onServiceAny={() => setSelectedServices([])}
                onSearchClear={() => setSearch('')}
                onReset={clearFilters}
              />
            ) : (
              <StaggerGrid className="mt-5 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {results.map(({ f, d }) => (
                  <FacilityCard key={f.id} facility={f} distanceM={d} />
                ))}
              </StaggerGrid>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function TypeTabs({ value, onChange, counts, total }: { value: FacilityType | null; onChange: (t: FacilityType | null) => void; counts: Record<FacilityType, number>; total: number }) {
  const items: { key: FacilityType | null; label: string; icon: ReactNode; count: number }[] = [
    { key: null, label: 'All', icon: <PawPrint className="size-4" />, count: total },
    ...FACILITY_TYPES.map((t) => {
      const Icon = TYPE_META[t].icon;
      return { key: t, label: TYPE_META[t].plural, icon: <Icon className="size-4" strokeWidth={2} aria-hidden />, count: counts[t] };
    }),
  ];
  return (
    <div>
      <p id="type-tabs-label" className="label-caps mb-2 text-ink-muted">
        Type of place
      </p>
      <div
        role="group"
        aria-labelledby="type-tabs-label"
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pt-0.5 pb-2 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {items.map((it) => {
          const active = value === it.key;
          return (
            <button
              key={it.key ?? 'all'}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active && it.key ? null : it.key)}
              className={cn(
                'relative inline-flex h-12 shrink-0 items-center gap-2 rounded-[var(--radius-btn)] border-2 pr-2.5 pl-1.5 text-sm font-bold transition-[transform,box-shadow,background-color,border-color] duration-150 ease-[var(--ease-out-soft)]',
                active ? 'border-ink bg-ink text-bg shadow-[var(--shadow-pop)]' : 'border-ink/20 bg-surface text-ink hover:-translate-y-0.5 hover:border-ink',
              )}
            >
              <span className={cn('grid size-8 place-items-center rounded-[10px] border-2', active ? 'border-bg/30 bg-bg/10' : cn('border-ink/80', it.key ? TYPE_META[it.key].tint : 'bg-apricot'))}>{it.icon}</span>
              {it.label}
              <span className={cn('min-w-6 rounded-full px-1.5 text-center text-xs tabular-nums', active ? 'bg-bg/20' : 'bg-ink/8', it.count === 0 && !active && 'text-ink-muted')}>
                {it.count}
                <span className="sr-only"> {it.count === 1 ? 'place' : 'places'}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Multi-select service chips: every chip toggles on/off independently; results honour all of them. */
function ServiceFilter({
  services,
  value,
  onToggle,
  onClear,
  matchAll,
  onMatchAll,
}: {
  services: string[];
  value: string[];
  onToggle: (s: string) => void;
  onClear: () => void;
  matchAll: boolean;
  onMatchAll: (v: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? services : services.slice(0, SERVICES_COLLAPSED);
  const hiddenSelected = value.filter((v) => !shown.includes(v));
  const more = services.length - SERVICES_COLLAPSED;
  return (
    <div className="mt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p id="service-filter-label" className="label-caps text-ink-muted">
          Services <span className="font-semibold tracking-normal normal-case">(choose any number)</span>
          {value.length > 0 && <span className="ml-2 rounded-full bg-ink px-2 py-0.5 text-[11px] tracking-normal text-bg">{value.length} selected</span>}
        </p>
        {value.length > 1 && (
          <Segmented
            label="How to combine services"
            size="sm"
            value={matchAll ? 'all' : 'any'}
            onChange={(v) => onMatchAll(v === 'all')}
            options={[
              { value: 'all', label: 'Has all' },
              { value: 'any', label: 'Has any' },
            ]}
          />
        )}
      </div>
      <div role="group" aria-labelledby="service-filter-label" className="flex flex-wrap gap-2">
        {[...hiddenSelected, ...shown].map((s) => (
          <Chip key={s} selected={value.includes(s)} onClick={() => onToggle(s)}>
            {s}
          </Chip>
        ))}
        {more > 0 && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((e) => !e)}
            className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full border-2 border-dashed border-ink/35 px-3.5 text-sm font-bold text-ink-muted hover:border-ink hover:text-ink"
          >
            {expanded ? 'Fewer services' : `${more} more`}
            <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} aria-hidden />
          </button>
        )}
        {value.length > 0 && <ClearChip onClick={onClear}>Clear services</ClearChip>}
      </div>
    </div>
  );
}

function ActiveChip({ label, onRemove, tone, icon }: { label: string; onRemove: () => void; tone: string; icon?: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove filter: ${label}`}
        className={cn(
          "relative inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border-2 border-ink pr-2 pl-3 text-sm font-bold text-ink transition-transform after:absolute after:-inset-y-1 after:inset-x-0 after:content-[''] hover:-translate-y-0.5",
          tone,
        )}
      >
        {icon}
        <span className="max-w-[16rem] truncate">{label}</span>
        <span className="grid size-5 place-items-center rounded-full bg-ink/10">
          <X className="size-3" aria-hidden />
        </span>
      </button>
    </li>
  );
}

/* ------------------------------------------------------------------ */

function FacilityCard({ facility: f, distanceM }: { facility: Facility; distanceM?: number }) {
  const { icon: TypeIcon } = TYPE_META[f.type];
  const extra = f.services.length - 3;
  return (
    <Link
      to={`/facilities/${f.id}`}
      className="group relative flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border-2 border-ink bg-surface transition-shadow duration-200 hover:shadow-[var(--shadow-pop-lg)] focus-visible:shadow-[var(--shadow-pop-lg)] active:shadow-[var(--shadow-pop)]"
    >
      {f.photo ? (
        <Photo photo={f.photo} className="aspect-[16/10]" imgClassName="transition-transform duration-500 ease-[var(--ease-out-soft)] group-hover:scale-[1.04]" />
      ) : (
        <FacilityPlaceholder type={f.type} className="aspect-[16/10]" />
      )}

      <div className="flex flex-1 flex-col border-t-2 border-ink p-5">
        <div className="flex items-center justify-between gap-2">
          <p className="label-caps flex min-w-0 items-center gap-1.5 text-ink-muted">
            <TypeIcon className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{FACILITY_TYPE[f.type]}</span>
          </p>
          <VerifiedBadge verified={f.verified} className="shrink-0" />
        </div>

        <h2 className="mt-2 text-[22px] leading-tight font-semibold">{f.name}</h2>
        <OriginTag origin={f.origin} className="mt-1" />

        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-sm text-ink-muted">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          <span>{f.locality}</span>
          {distanceM !== undefined && (
            <>
              <span aria-hidden>·</span>
              <span className="font-bold text-ink">{fmtDistance(distanceM)} away</span>
            </>
          )}
        </p>

        <p className={cn('mt-3 flex items-center gap-1.5 text-sm', f.hours ? 'font-semibold' : 'text-ink-muted italic')}>
          <Clock className="size-4 shrink-0" aria-hidden />
          {f.hours ?? 'Hours not verified'}
        </p>

        {f.services.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Services">
            {f.services.slice(0, 3).map((s) => (
              <li key={s} className="rounded-full border border-ink/25 bg-bg px-2.5 py-0.5 text-xs font-bold">
                {s}
              </li>
            ))}
            {extra > 0 && <li className="px-1 py-0.5 text-xs font-bold text-ink-muted">+{extra} more</li>}
          </ul>
        )}

        <span className="mt-auto flex items-center gap-1.5 pt-5 text-sm font-bold">
          See details
          <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
        </span>
      </div>

      {/* Overlays sit on the media; placed last so the name is read first. */}
      {f.emergency24h === true && (
        <span className="absolute top-3 left-3 inline-flex h-7 items-center gap-1 rounded-full border-2 border-ink bg-rose px-2.5 text-xs font-bold text-danger-ink">
          <Siren className="size-3.5" aria-hidden />
          Open 24 hours
        </span>
      )}
      {distanceM !== undefined && (
        <span className="absolute top-3 right-3 inline-flex h-7 items-center gap-1 rounded-full border-2 border-ink bg-surface px-2.5 text-xs font-bold tabular-nums" aria-hidden>
          <Navigation className="size-3" aria-hidden />
          {fmtDistance(distanceM)}
        </span>
      )}
    </Link>
  );
}

function NoMatches({
  emergency,
  term,
  type,
  service,
  onEmergencyOff,
  onTypeAll,
  onServiceAny,
  onSearchClear,
  onReset,
  className,
}: {
  emergency: boolean;
  term: string;
  type: FacilityType | null;
  service: boolean;
  onEmergencyOff: () => void;
  onTypeAll: () => void;
  onServiceAny: () => void;
  onSearchClear: () => void;
  onReset: () => void;
  className?: string;
}) {
  const hint = emergency
    ? 'Only a few places are verified as open 24 hours. Turn that off to include clinics with regular hours, and call ahead.'
    : term
      ? `No names or areas match “${term}”. Try a nearby area, or use “Near a place” to sort every facility by distance.`
      : 'Try another type or service. Widening the search usually turns up somewhere close.';

  const widen: { label: string; onClick: () => void }[] = [
    ...(emergency ? [{ label: 'Include all hours', onClick: onEmergencyOff }] : []),
    ...(type ? [{ label: 'Show every type', onClick: onTypeAll }] : []),
    ...(service ? [{ label: 'Clear services', onClick: onServiceAny }] : []),
    ...(term ? [{ label: 'Clear name search', onClick: onSearchClear }] : []),
  ];

  return (
    <div role="status" className={cn('flex flex-col items-center rounded-[var(--radius-card)] border-2 border-dashed border-ink/25 bg-surface px-6 py-12 text-center', className)}>
      <span className="grid size-16 -rotate-6 place-items-center rounded-2xl border-2 border-ink bg-butter shadow-[var(--shadow-pop)]">
        <PawOutline className="size-8" />
      </span>
      <h3 className="mt-5 text-2xl font-semibold">
        No <em className="italic-accent">matches</em> here yet
      </h3>
      <p className="mt-2 max-w-md text-ink-muted">{hint}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {widen.slice(0, 2).map((w) => (
          <Button key={w.label} variant="ghost" onClick={w.onClick}>
            {w.label}
          </Button>
        ))}
        <Button icon={<RotateCcw className="size-4" aria-hidden />} onClick={onReset}>
          Show all facilities
        </Button>
      </div>
    </div>
  );
}
