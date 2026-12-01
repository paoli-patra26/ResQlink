import { Link } from 'react-router';
import { ArrowUpRight, HeartPulse, Siren, Stethoscope, Truck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Reveal } from '@/components/motion';
import { SectionLabel } from '@/components/ui/Card';
import { PawPrint } from '@/design/paws';
import { cn } from '@/lib/cn';

const STEPS: { title: string; body: string; icon: LucideIcon; to?: string; cta?: string; fill: string }[] = [
  { title: 'Report', body: 'Drop a pin, add a photo and a line about what you see. You get a case ID and a tracking code.', icon: Siren, fill: 'bg-peach' },
  { title: 'Assess', body: 'An admin reviews the AI-suggested priority, checks for duplicate reports, then releases the case to verified rescuers.', icon: Stethoscope, to: '/map', cta: 'See active cases', fill: 'bg-butter' },
  { title: 'Rescue', body: 'A verified rescuer nearby accepts the case and heads out. Only one rescuer can take it.', icon: Truck, to: '/rescuers', cta: 'Meet the rescuers', fill: 'bg-powder' },
  { title: 'Recover', body: 'Partner vets and shelters treat, foster and, when ready, rehome the animal.', icon: HeartPulse, to: '/facilities', cta: 'Find vets and shelters', fill: 'bg-pistachio' },
];

function PawTrail({ className }: { className?: string }) {
  return (
    <div className={cn('pointer-events-none flex items-center justify-center gap-0.5 text-ink/35', className)} aria-hidden>
      <PawPrint className="size-3 rotate-90" />
      <PawPrint className="size-3 translate-y-1 rotate-90 text-apricot" />
      <PawPrint className="size-3 rotate-90" />
    </div>
  );
}

function StepCard({ to, className, children }: { to?: string; className: string; children: React.ReactNode }) {
  if (to)
    return (
      <Link to={to} className={cn(className, 'hover:-translate-y-1 hover:shadow-[var(--shadow-pop-lg)]')}>
        {children}
      </Link>
    );
  return <div className={className}>{children}</div>;
}

export function HowItWorks() {
  return (
    <section aria-labelledby="how-title" className="wrap py-20 md:py-28">
      <Reveal className="max-w-2xl">
        <SectionLabel>How it works</SectionLabel>
        <h2 id="how-title" className="mt-4 text-4xl font-semibold md:text-5xl">
          From a photo on the pavement to a <em className="italic-accent">safe</em> recovery.
        </h2>
        <p className="mt-4 text-lg text-ink-muted">Four steps, one shared case. Everyone involved sees the same timeline, so nothing falls between calls.</p>
      </Reveal>

      <ol className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4 lg:gap-0">
        {STEPS.map((s, i) => (
          <Reveal as="li" key={s.title} delay={i * 0.08} className="relative flex lg:pr-10 last:lg:pr-0">
            <StepCard
              to={s.to}
              className="group flex w-full flex-col rounded-[var(--radius-card)] border-2 border-ink bg-surface p-6 transition-[transform,box-shadow] duration-200 ease-[var(--ease-out-soft)]"
            >
              <span className="flex items-center justify-between">
                <span className={cn('grid size-12 place-items-center rounded-2xl border-2 border-ink', s.fill)}>
                  <s.icon className="size-6" aria-hidden />
                </span>
                <span className="font-display text-4xl font-medium text-ink/20 italic" aria-hidden>
                  0{i + 1}
                </span>
              </span>
              <h3 className="mt-6 text-2xl font-semibold">{s.title}</h3>
              <p className="mt-2 flex-1 text-ink-muted">{s.body}</p>
              {s.cta ? (
                <span className="mt-5 inline-flex min-h-11 items-center gap-1.5 text-sm font-bold underline decoration-apricot decoration-2 underline-offset-4">
                  {s.cta}
                  <ArrowUpRight className="size-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
                </span>
              ) : (
                <span className="mt-5 inline-flex min-h-11 items-center text-sm font-bold text-ink-muted">Takes under a minute</span>
              )}
            </StepCard>
            {i < STEPS.length - 1 && <PawTrail className="absolute top-1/2 right-0 hidden w-10 -translate-y-1/2 lg:flex" />}
          </Reveal>
        ))}
      </ol>
    </section>
  );
}
