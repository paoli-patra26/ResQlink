import { motion, useReducedMotion } from 'motion/react';
import { Map as MapIcon, Siren } from 'lucide-react';
import { ButtonLink } from '@/components/ui/Button';
import { DemoBadge } from '@/components/ui/Badge';
import { SectionLabel } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/States';
import { useStats } from '@/services/queries';
import { number } from '@/lib/format';
import { HeroArt } from './HeroArt';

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
      <div className="wrap relative grid items-center gap-10 pt-10 pb-12 md:pt-16 lg:min-h-[calc(100dvh-8rem)] lg:grid-cols-[1.05fr_0.95fr] lg:gap-8 lg:py-12">
        <div className="max-w-2xl">
          <motion.div {...enter(0)}>
            <SectionLabel>Bangalore · animal rescue network</SectionLabel>
          </motion.div>
          <motion.h1 id="hero-title" className="mt-5 text-[2.6rem] font-semibold text-balance sm:text-6xl lg:text-[4.4rem]" {...enter(0)}>
            Every street animal in trouble deserves a <em className="italic-accent text-ink underline decoration-apricot decoration-[0.14em] underline-offset-[0.12em]">fast</em> rescue.
          </motion.h1>
          <motion.p className="mt-6 max-w-xl text-lg text-ink-muted md:text-xl" {...enter(0.06)}>
            ResQLink connects Bangalore residents who spot an injured or stranded animal with verified rescuers, vets and shelters nearby, and lets you follow the case until the animal is safe.
          </motion.p>
          <motion.div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap" {...enter(0.12)}>
            <ButtonLink to="/report" size="lg" icon={<Siren className="size-5" aria-hidden />}>
              Report an animal
            </ButtonLink>
            <ButtonLink to="/map" variant="ghost" size="lg" icon={<MapIcon className="size-5" aria-hidden />}>
              Open the rescue map
            </ButtonLink>
          </motion.div>
          <motion.div className="mt-8 border-t border-line pt-5" {...enter(0.18)}>
            <LiveFact />
          </motion.div>
        </div>
        <div className="relative">
          <HeroArt />
        </div>
      </div>
    </section>
  );
}
