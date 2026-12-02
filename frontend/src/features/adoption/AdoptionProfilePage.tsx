import { useState } from 'react';
import { useParams } from 'react-router';
import { ClipboardList, ExternalLink, HeartPulse, MapPin, ShieldCheck, Stethoscope } from 'lucide-react';
import { useAdoption } from '@/services/queries';
import { env } from '@/config/env';
import { animalLabel } from '@/config/status';
import { cn } from '@/lib/cn';
import { DemoBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { SectionLabel } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { BackLink, DetailSkeleton, Fact } from '@/features/community/kit';
import type { AdoptionListing } from '@/types/domain';
import { AvailabilityBadge, displayName, GENDER, LISTING_TYPE, TypeBadge } from './meta';

const yesNo = (v: boolean | null | undefined) => (v === true ? 'Yes' : v === false ? 'No' : undefined);

/** Build the external application form link, prefilled when entry ids are configured. */
function buildApplicationUrl(l: AdoptionListing): string | null {
  if (!env.adoptionFormUrl) return null;
  const prefill = env.adoptionFormPrefill;
  if (!prefill) return env.adoptionFormUrl;
  try {
    const url = new URL(env.adoptionFormUrl);
    const values: Record<string, string> = {
      listingId: l.id,
      name: displayName(l),
      type: `${animalLabel(l.animalType)} · ${LISTING_TYPE[l.listingType].badge}`,
    };
    const params = new URLSearchParams(url.search);
    let added = false;
    for (const [key, value] of Object.entries(values)) {
      const entry = prefill[key];
      if (!entry) continue;
      params.set(entry.startsWith('entry.') ? entry : `entry.${entry}`, value);
      added = true;
    }
    if (added) params.set('usp', 'pp_url');
    url.search = params.toString();
    return url.toString();
  } catch {
    return env.adoptionFormUrl;
  }
}

export default function AdoptionProfilePage() {
  const { id } = useParams();
  return <Profile key={id} id={id} />;
}

function Profile({ id }: { id?: string }) {
  const q = useAdoption(id);
  const [active, setActive] = useState(0);

  if (q.isPending) return <DetailSkeleton />;
  if (q.isError)
    return (
      <div className="wrap py-10">
        <BackLink to="/adopt">Back to all animals</BackLink>
        <ErrorState className="mt-4" error={q.error} onRetry={q.refetch} />
      </div>
    );

  const l = q.data.data;
  const name = displayName(l);
  const photo = l.photos[active] ?? l.photos[0];
  const verb = l.listingType === 'foster' ? 'foster' : 'adopt';

  return (
    <div className="wrap pt-6 pb-16">
      <BackLink to="/adopt">Back to all animals</BackLink>
      <div className="mt-4 grid gap-8 lg:grid-cols-[1.05fr_1fr] lg:gap-14">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <Photo photo={photo} priority fit="contain" fallbackTone="bg-surface" className="aspect-[4/5] rounded-[var(--radius-card)] border-2 border-ink bg-surface shadow-[var(--shadow-pop-lg)]" sizes="(min-width: 1024px) 50vw, 100vw" />
          {l.photos.length > 1 && (
            <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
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
            <TypeBadge type={l.listingType} />
            <AvailabilityBadge status={l.status} />
            <DemoBadge source={q.data.source} />
          </div>
          <h1 className="mt-3 text-5xl font-semibold md:text-6xl">{name}</h1>
          <p className="mt-2 flex items-center gap-1.5 text-ink-muted">
            <MapPin className="size-4" aria-hidden />
            {l.locality}, Bangalore (approximate area)
          </p>

          {l.temperament && l.temperament.length > 0 && (
            <ul className="mt-5 flex flex-wrap gap-2" aria-label="Temperament">
              {l.temperament.map((t) => (
                <li key={t} className="rounded-full border-2 border-ink bg-butter px-3 py-1 text-sm font-bold">
                  {t}
                </li>
              ))}
            </ul>
          )}

          <p className="mt-6 text-lg leading-relaxed">{l.description}</p>

          <section aria-labelledby="facts-heading" className="mt-8">
            <h2 id="facts-heading" className="sr-only">
              Facts about {name}
            </h2>
            <dl className="grid grid-cols-2 gap-x-6 rounded-[var(--radius-card)] border border-line bg-surface px-5 py-1 sm:grid-cols-3">
              <Fact label="Animal" value={animalLabel(l.animalType)} />
              <Fact label="Age" value={l.ageLabel} />
              <Fact label="Gender" value={l.gender === 'unknown' ? undefined : GENDER[l.gender]} />
              <Fact label="Breed" value={l.breed} />
              <Fact label="Vaccinated" value={yesNo(l.vaccinated)} />
              <Fact label="Sterilised" value={yesNo(l.sterilised)} />
            </dl>
          </section>

          {l.medicalNotes && (
            <section aria-labelledby="medical-heading" className="mt-6 flex gap-3 rounded-[var(--radius-card)] border-2 border-ink bg-powder/60 p-5">
              <Stethoscope className="mt-1 size-5 shrink-0" aria-hidden />
              <div>
                <h2 id="medical-heading" className="font-sans text-base font-extrabold">
                  Medical notes
                </h2>
                <p className="mt-1">{l.medicalNotes}</p>
              </div>
            </section>
          )}

          <ApplyPanel listing={l} name={name} verb={verb} />
        </div>
      </div>
    </div>
  );
}

function ApplyPanel({ listing, name, verb }: { listing: AdoptionListing; name: string; verb: 'adopt' | 'foster' }) {
  const url = buildApplicationUrl(listing);
  const unavailable = listing.status !== 'available';
  return (
    <section aria-labelledby="apply-heading" className="mt-8 rounded-[var(--radius-card)] border-2 border-ink bg-peach p-6">
      <SectionLabel>How it works</SectionLabel>
      <h2 id="apply-heading" className="mt-2 text-3xl font-semibold">
        Give {name} a <em className="italic-accent">{verb === 'foster' ? 'soft landing' : 'home'}</em>
      </h2>
      <ol className="mt-4 flex flex-col gap-2 text-sm">
        <li className="flex gap-2">
          <ClipboardList className="mt-0.5 size-4 shrink-0" aria-hidden />
          Fill in a short application form. No ResQLink account is needed.
        </li>
        <li className="flex gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          The ResQLink team reviews every application and checks in with the rescuer caring for {name}.
        </li>
        <li className="flex gap-2">
          <HeartPulse className="mt-0.5 size-4 shrink-0" aria-hidden />
          If it's a good fit, we arrange a meet-and-greet and a home check.
        </li>
      </ol>

      {unavailable && (
        <p className="mt-4 rounded-xl bg-surface p-3 text-sm font-semibold">
          {name} is {listing.status === 'reserved' ? 'reserved by another family right now' : 'already adopted'}. You can still apply to be contacted if things change.
        </p>
      )}

      <div className="mt-5">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="relative inline-flex min-h-14 items-center justify-center gap-2 rounded-[var(--radius-btn)] bg-ink px-7 py-3 text-center text-base font-bold text-bg shadow-[var(--shadow-pop)] transition-[transform,box-shadow] duration-150 hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[var(--shadow-pop-lg)] active:translate-x-0.5 active:translate-y-0.5"
          >
            I'm interested — apply to {verb}
            <ExternalLink className="size-4" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ) : (
          <div className="flex flex-col items-start gap-2">
            <Button size="lg" disabled aria-describedby="apply-unavailable" className="h-auto min-h-14 py-3 whitespace-normal">
              I'm interested — apply to {verb}
            </Button>
            <p id="apply-unavailable" className="text-sm font-semibold">
              Applications open soon — the adoption form link hasn't been configured yet.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
