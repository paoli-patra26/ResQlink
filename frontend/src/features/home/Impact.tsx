import { env } from '@/config/env';
import { Activity, HandHeart, HeartHandshake, PawPrint as PawIcon, ShieldCheck, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Counter, Reveal } from '@/components/motion';
import { DemoBadge } from '@/components/ui/Badge';
import { SectionLabel } from '@/components/ui/Card';
import { ErrorState, Skeleton } from '@/components/ui/States';
import { useStats } from '@/services/queries';
import type { ImpactStats } from '@/types/domain';
import { cn } from '@/lib/cn';

const TILES: { key: keyof ImpactStats; label: string; icon: LucideIcon; fill: string }[] = [
  { key: 'animalsHelped', label: 'Animals helped', icon: PawIcon, fill: 'bg-peach' },
  { key: 'activeCases', label: 'Active cases', icon: Activity, fill: 'bg-butter' },
  { key: 'completedRescues', label: 'Completed rescues', icon: ShieldCheck, fill: 'bg-pistachio' },
  { key: 'volunteers', label: 'Volunteer rescuers', icon: Users, fill: 'bg-powder' },
  { key: 'reunions', label: 'Pets reunited', icon: HeartHandshake, fill: 'bg-rose' },
  { key: 'activeCampaigns', label: 'Active campaigns', icon: HandHeart, fill: 'bg-surface' },
];

export function Impact() {
  const { data, isLoading, isError, error, refetch } = useStats();
  return (
    <section aria-labelledby="impact-title" className="border-y-2 border-ink bg-surface/60">
      <div className="wrap py-20 md:py-28">
        <Reveal className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <SectionLabel>Impact so far</SectionLabel>
            <h2 id="impact-title" className="mt-4 text-4xl font-semibold md:text-5xl">
              Small reports, <em className="italic-accent">real</em> outcomes.
            </h2>
          </div>
          <DemoBadge source={data?.source} className="self-start md:self-end" />
        </Reveal>

        {isError ? (
          <ErrorState error={error} onRetry={() => void refetch()} className="mt-10" />
        ) : (
          <dl className="mt-10 grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-3" aria-busy={isLoading || undefined}>
            {TILES.filter((t) => t.key !== 'activeCampaigns' || env.dataMode === 'demo').map((t, i) => (
              <Reveal key={t.key} delay={i * 0.05} className={cn('flex flex-col justify-between last:odd:col-span-2 rounded-[var(--radius-card)] border-2 border-ink p-5 md:p-7', t.fill)}>
                <dt className="flex items-center gap-2 text-sm font-bold md:text-base">
                  <t.icon className="size-4 shrink-0 md:size-5" aria-hidden />
                  {t.label}
                </dt>
                <dd className="mt-6 font-display text-5xl leading-none font-semibold tracking-tight md:mt-10 md:text-7xl">
                  {isLoading || !data ? (
                    <Skeleton className="h-12 w-24 md:h-16 md:w-32" />
                  ) : data.data[t.key] == null ? (
                    <span aria-label="Not available yet">—</span>
                  ) : (
                    <Counter value={data.data[t.key] as number} />
                  )}
                </dd>
              </Reveal>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}
