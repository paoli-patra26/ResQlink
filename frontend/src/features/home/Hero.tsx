import { Link } from 'react-router';
import { motion, useReducedMotion } from 'motion/react';
import { MapPinned, SearchCheck, Siren } from 'lucide-react';
import { ButtonLink } from '@/components/ui/Button';
import { DemoBadge } from '@/components/ui/Badge';
import { SectionLabel } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/States';
import { useStats } from '@/services/queries';
import { number } from '@/lib/format';
import { DogHero } from '@/components/dog/DogHero';

const EASE = [0.2, 0.8, 0.2, 1] as const;

function LiveFact() {
  const { data, isLoading, isError } = useStats();
  if (isError) return null;
  if (isLoading || !data) return <Skeleton className="h-6 w-72" />;
  const n = data.data.activeCases;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[15px]">
      <span className="inline-flex items-center gap-2.5 font-semibold">
        <span className="relative flex size-2.5" aria-hidden>
          <span className="absolute inset-0 animate-ping-soft rounded-full bg-danger-ink" />
          <span className="relative size-2.5 rounded-full bg-danger-ink" />
        </span>
        <span>
          <strong className="font-extrabold">{number(n)}</strong> active {n === 1 ? 'case' : 'cases'} being coordinated right now
        </span>
      </span>
      <DemoBadge source={data.source} />
    </p>
  );
}

export function Hero() {
  const reduce = useReducedMotion();
  // Transform-only entrance: text is fully opaque and readable from the first frame.
  const enter = (d: number) => (reduce ? {} : { initial: { y: 14 }, animate: { y: 0 }, transition: { duration: 0.5, ease: EASE, delay: d } });

  return (
    <section aria-labelledby="hero-title" className="relative overflow-hidden">
      <div className="paw-pattern pointer-events-none absolute inset-0 opacity-70" aria-hidden />
      <div className="wrap relative grid items-center gap-10 pt-10 pb-12 md:pt-16 lg:min-h-[calc(100dvh-8rem)] lg:grid-cols-[1.1fr_0.9fr] lg:gap-8 lg:py-12">
        <div className="max-w-2xl">
          <motion.div {...enter(0)}>
            <SectionLabel>Bangalore · animal rescue network</SectionLabel>
          </motion.div>
          <motion.h1 id="hero-title" className="mt-5 text-[3.1rem] leading-[0.98] font-semibold text-balance sm:text-7xl lg:text-[5.6rem]" {...enter(0)}>
            No <em className="italic-accent underline decoration-apricot decoration-[0.12em] underline-offset-[0.1em]">Paws</em> Left Behind.
          </motion.h1>
          <motion.p className="mt-6 max-w-xl text-lg text-ink-muted md:text-xl" {...enter(0.06)}>
            Spotted an injured, trapped or abandoned dog or cat in Bangalore? Report it in a minute. Verified rescuers, vets and shelters nearby take it from there, and you can follow the case until the animal is safe.
          </motion.p>
          <motion.div className="mt-8" {...enter(0.12)}>
            <ButtonLink to="/report" size="lg" className="w-full sm:w-auto" icon={<Siren className="size-5" aria-hidden />}>
              Report an animal
            </ButtonLink>
            <nav aria-label="Other ways to get help" className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-[15px] font-bold">
              <Link to="/facilities" className="inline-flex min-h-11 items-center gap-2 underline decoration-apricot decoration-2 underline-offset-4 hover:decoration-ink">
                <MapPinned className="size-4" aria-hidden /> Find a vet or shelter nearby
              </Link>
              <Link to="/track" className="inline-flex min-h-11 items-center gap-2 underline decoration-apricot decoration-2 underline-offset-4 hover:decoration-ink">
                <SearchCheck className="size-4" aria-hidden /> Track a report
              </Link>
            </nav>
          </motion.div>
          <motion.div className="mt-8 border-t border-line pt-5" {...enter(0.18)}>
            <LiveFact />
          </motion.div>
        </div>
        <motion.div className="relative" {...enter(0.08)}>
          <DogHero />
        </motion.div>
      </div>
    </section>
  );
}
