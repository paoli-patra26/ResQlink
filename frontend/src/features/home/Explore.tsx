import { Link } from 'react-router';
import { Activity, ArrowUpRight } from 'lucide-react';
import { useAuth } from '@/services/auth';
import { MagneticCard, Reveal, StaggerGrid } from '@/components/motion';
import { SectionLabel } from '@/components/ui/Card';
import { Photo } from '@/components/ui/Photo';
import { demoPhoto } from '@/mocks/photos';

const FEATURES = [
  { to: '/map', title: 'Rescue map', body: 'Every active case, vet and shelter across Bangalore on one live map.', photo: 'dog-1' },
  { to: '/community', title: 'Community help', body: 'Ask neighbours for help, and post or search lost, found and abandoned animals.', photo: 'cat-1' },
  { to: '/adopt', title: 'Adopt & foster', body: 'Give a recovered animal a home, for good or for a few weeks.', photo: 'dog-2' },
  { to: '/facilities', title: 'Vets & shelters', body: 'Find open clinics and shelters with space, sorted by distance.', photo: 'vet-1' },
  { to: '/rescuers', title: 'Rescuers', body: 'Verified volunteers and their areas, ready to be matched to a case.', photo: 'care-2' },
  { to: '/support', title: 'Support campaigns', body: 'Fund surgeries, food drives and shelter repairs that need help today.', photo: 'shelter-2' },
];

export function Explore() {
  const { user, can } = useAuth();
  return (
    <section aria-labelledby="explore-title" className="wrap pb-20 md:pb-28">
      <Reveal className="max-w-2xl">
        <SectionLabel>Explore ResQLink</SectionLabel>
        <h2 id="explore-title" className="mt-4 text-4xl font-semibold md:text-5xl">
          Everything a rescue <em className="italic-accent">needs</em>, in one place.
        </h2>
      </Reveal>
      <StaggerGrid className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f) => (
          <MagneticCard key={f.to}>
            <Link
              to={f.to}
              className="group flex h-full flex-col rounded-[var(--radius-card)] border-2 border-ink bg-surface p-3 transition-shadow duration-200 hover:shadow-[var(--shadow-pop-lg)]"
            >
              <Photo
                photo={demoPhoto(f.photo)}
                className="aspect-[4/3] rounded-[14px]"
                imgClassName="transition-transform duration-500 ease-[var(--ease-out-soft)] group-hover:scale-[1.03]"
                sizes="(min-width: 1024px) 380px, (min-width: 640px) 50vw, 100vw"
              />
              <div className="flex flex-1 items-start justify-between gap-3 px-2 pt-4 pb-2">
                <div>
                  <h3 className="text-2xl font-semibold">{f.title}</h3>
                  <p className="mt-1.5 text-ink-muted">{f.body}</p>
                </div>
                <span className="grid size-11 shrink-0 place-items-center rounded-full border-2 border-ink bg-butter transition-colors group-hover:bg-apricot" aria-hidden>
                  <ArrowUpRight className="size-5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </span>
              </div>
            </Link>
          </MagneticCard>
        ))}
      </StaggerGrid>
      {user && can('admin') && (
        <Link
          to="/admin/observability"
          className="group mt-5 flex items-center justify-between gap-4 rounded-[var(--radius-card)] border-2 border-ink bg-powder/50 p-5 transition-shadow duration-200 hover:shadow-[var(--shadow-pop-lg)] md:p-6"
        >
          <span className="flex items-center gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-2xl border-2 border-ink bg-surface" aria-hidden>
              <Activity className="size-5" />
            </span>
            <span>
              <span className="block text-sm font-extrabold tracking-wide uppercase">Admin</span>
              <span className="block text-2xl font-semibold">Observability dashboard</span>
              <span className="mt-1 block text-ink-muted">Live API traffic, errors, latency and activity.</span>
            </span>
          </span>
          <span className="grid size-11 shrink-0 place-items-center rounded-full border-2 border-ink bg-butter transition-colors group-hover:bg-apricot" aria-hidden>
            <ArrowUpRight className="size-5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </span>
        </Link>
      )}
    </section>
  );
}
