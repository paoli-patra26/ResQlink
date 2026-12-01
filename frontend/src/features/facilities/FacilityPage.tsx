import { Link, useParams } from 'react-router';
import { Clock, ExternalLink, Globe, Heart, MapPin, Navigation, Phone, Siren } from 'lucide-react';
import { useAdoptions, useFacility } from '@/services/queries';
import { FACILITY_TYPE } from '@/config/status';
import { cn } from '@/lib/cn';
import { Badge, DemoBadge, VerifiedBadge } from '@/components/ui/Badge';
import { SectionLabel } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { BackLink, DetailSkeleton } from '@/features/community/kit';
import type { Facility } from '@/types/domain';
import { FacilityPlaceholder } from './FacilityPlaceholder';
import { TYPE_META } from './meta';

function emergencyText(v: Facility['emergency24h']) {
  if (v === true) return { text: 'Open for emergencies 24 hours a day', known: true };
  if (v === false) return { text: 'Not a 24-hour emergency facility. Call ahead outside opening hours.', known: true };
  return { text: 'Emergency availability not verified', known: false };
}

const linkBtn =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-btn)] px-5 text-[15px] font-bold transition-[transform,box-shadow,background-color] duration-150';

export default function FacilityPage() {
  const { id } = useParams();
  const q = useFacility(id);
  const adoptionsQ = useAdoptions();

  if (q.isPending) return <DetailSkeleton />;
  if (q.isError)
    return (
      <div className="wrap py-10">
        <BackLink to="/facilities">Back to facilities</BackLink>
        <ErrorState className="mt-4" error={q.error} onRetry={q.refetch} />
      </div>
    );

  const f = q.data.data;
  const { lat, lng } = f.location;
  const osm = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
  const emergency = emergencyText(f.emergency24h);
  const TypeIcon = TYPE_META[f.type].icon;

  return (
    <div className="wrap pt-6 pb-16">
      <BackLink to="/facilities">Back to facilities</BackLink>

      <div className="mt-4 grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-12">
        <div className="self-start overflow-hidden rounded-[var(--radius-card)] border-2 border-ink shadow-[var(--shadow-pop-lg)]">
          {f.photo ? (
            <Photo photo={f.photo} priority className="aspect-[4/3]" sizes="(min-width: 1024px) 55vw, 100vw" />
          ) : (
            <FacilityPlaceholder type={f.type} size="lg" className="aspect-[16/10] lg:aspect-[4/3]" label={`No photo yet of ${f.name}`} />
          )}
        </div>

        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge className={cn('border border-ink/30 text-ink', TYPE_META[f.type].tint)} icon={<TypeIcon className="size-3.5" aria-hidden />}>
              {FACILITY_TYPE[f.type]}
            </Badge>
            {f.emergency24h === true && (
              <Badge tone="danger" icon={<Siren className="size-3.5" aria-hidden />}>
                Open 24 hours
              </Badge>
            )}
            <VerifiedBadge verified={f.verified} />
            <DemoBadge source={q.data.source} />
          </div>
          <h1 className="mt-3 text-4xl font-semibold md:text-5xl">{f.name}</h1>
          <p className="mt-2 inline-flex items-center gap-1.5 text-ink-muted">
            <MapPin className="size-4" aria-hidden />
            {f.locality}, Bangalore
          </p>
          {!f.verified && <p className="mt-3 text-sm text-ink-muted">These details haven't been verified by the ResQLink team yet. Please confirm with the facility before visiting.</p>}

          <div className="mt-6 flex flex-wrap gap-2">
            <a href={osm} target="_blank" rel="noreferrer" className={cn(linkBtn, 'bg-ink text-bg shadow-[var(--shadow-pop)] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[var(--shadow-pop-lg)]')}>
              <Navigation className="size-4" aria-hidden />
              Get directions
              <span className="sr-only">(opens OpenStreetMap in a new tab)</span>
            </a>
            {f.publicPhone && (
              <a href={`tel:${f.publicPhone.replace(/\s+/g, '')}`} className={cn(linkBtn, 'border-2 border-ink bg-transparent text-ink hover:bg-peach')}>
                <Phone className="size-4" aria-hidden />
                Call {f.publicPhone}
              </a>
            )}
            {f.website && (
              <a href={f.website} target="_blank" rel="noreferrer" className={cn(linkBtn, 'border-2 border-ink bg-transparent text-ink hover:bg-peach')}>
                <Globe className="size-4" aria-hidden />
                Visit website
                <ExternalLink className="size-3.5" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            )}
          </div>

          <dl className="mt-8 divide-y-2 divide-ink/10 overflow-hidden rounded-[var(--radius-card)] border-2 border-ink bg-surface">
            <div className={cn('flex gap-3 p-5', f.emergency24h === true && 'bg-rose/45')}>
              <Siren className={cn('mt-0.5 size-5 shrink-0', f.emergency24h === true && 'text-danger-ink')} aria-hidden />
              <div>
                <dt className="label-caps text-ink-muted">Emergencies</dt>
                <dd className={cn('mt-1 font-semibold', !emergency.known && 'font-medium text-ink-muted italic')}>{emergency.text}</dd>
              </div>
            </div>
            <div className="flex gap-3 p-5">
              <Clock className="mt-0.5 size-5 shrink-0" aria-hidden />
              <div>
                <dt className="label-caps text-ink-muted">Hours</dt>
                <dd className={cn('mt-1 font-semibold', !f.hours && 'font-medium text-ink-muted italic')}>{f.hours ?? 'Hours not verified'}</dd>
              </div>
            </div>
            <div className="flex gap-3 p-5">
              <MapPin className="mt-0.5 size-5 shrink-0" aria-hidden />
              <div>
                <dt className="label-caps text-ink-muted">Address</dt>
                <dd className="mt-1 font-semibold">{f.address ? `${f.address}, ${f.locality}` : f.locality}</dd>
              </div>
            </div>
          </dl>

          <section aria-labelledby="services-heading" className="mt-8">
            <SectionLabel>What they offer</SectionLabel>
            <h2 id="services-heading" className="mt-2 text-2xl font-semibold">
              Services
            </h2>
            {f.services.length ? (
              <ul className="mt-4 flex flex-wrap gap-2">
                {f.services.map((s) => (
                  <li key={s} className="rounded-full border-2 border-ink bg-butter px-3 py-1 text-sm font-bold">
                    {s}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-ink-muted">Services haven't been listed yet.</p>
            )}
          </section>

          <section aria-labelledby="facility-animals-heading" className="mt-8">
            <SectionLabel>Pets &amp; Shelters</SectionLabel>
            <h2 id="facility-animals-heading" className="mt-2 text-2xl font-semibold">
              Animals available near {f.locality}
            </h2>
            {(() => {
              const nearby = (adoptionsQ.data?.data ?? []).filter(
                (l) => l.status === 'available' && l.locality.toLowerCase() === f.locality.toLowerCase(),
              );
              if (!nearby.length) {
                return (
                  <p className="mt-3 text-sm text-ink-muted">
                    No active adoption or foster listings in {f.locality} right now.{' '}
                    <Link to="/adopt" className="font-bold text-ink underline underline-offset-2">
                      Browse all available animals
                    </Link>
                    .
                  </p>
                );
              }
              return (
                <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                  {nearby.slice(0, 4).map((l) => (
                    <li key={l.id}>
                      <Link
                        to={`/adopt/${l.id}`}
                        className="flex items-center gap-3 rounded-2xl border-2 border-ink/20 bg-surface p-3 transition-colors hover:border-ink"
                      >
                        <Heart className="size-4 shrink-0 text-terracotta" aria-hidden />
                        <div className="min-w-0">
                          <p className="truncate font-bold">{l.name || l.breed || l.animalType}</p>
                          <p className="text-xs text-ink-muted">
                            {l.listingType === 'foster' ? 'Foster care' : 'Adoption'} · {l.locality}
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              );
            })()}
          </section>
        </div>
      </div>
    </div>
  );
}
