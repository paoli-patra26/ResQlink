import { useMemo } from 'react';
import { Link } from 'react-router';
import { CalendarClock, Users } from 'lucide-react';
import { useCampaigns } from '@/services/queries';
import { number, rupees } from '@/lib/format';
import { Badge, DemoBadge, VerifiedBadge } from '@/components/ui/Badge';
import { PageHeader, SectionLabel } from '@/components/ui/Card';
import { CardSkeletons, EmptyState, ErrorState, ProgressBar } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { MagneticCard, Reveal, StaggerGrid } from '@/components/motion';
import type { Campaign } from '@/types/domain';
import { env } from '@/config/env';
import { GiveDirectly } from './GiveDirectly';
import { causeTone, daysLeftLabel, pctRaised } from './meta';

/** Payments are not built: only demo mode shows sample campaigns, the real site links to real charities. */
export default function SupportPage() {
  return env.dataMode === 'demo' ? <DemoCampaigns /> : <GiveDirectly />;
}

function DemoCampaigns() {
  const q = useCampaigns();
  const campaigns = q.data?.data;
  const orgs = useMemo(() => {
    const map = new Map<string, Campaign['org'] & { campaigns: number }>();
    for (const c of campaigns ?? []) {
      const o = map.get(c.org.id);
      if (o) o.campaigns += 1;
      else map.set(c.org.id, { ...c.org, campaigns: 1 });
    }
    return [...map.values()].sort((a, b) => Number(b.verified) - Number(a.verified) || a.name.localeCompare(b.name));
  }, [campaigns]);

  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Support"
        title={
          <>
            Fuel the next <em className="italic-accent">rescue</em>
          </>
        }
        lead="Surgeries, shelter repairs, sterilisation drives and ambulances, funded by people who care. Every campaign shows exactly who runs it."
        actions={<DemoBadge source={q.data?.source} />}
      />

      {q.isPending ? (
        <CardSkeletons count={3} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={q.refetch} />
      ) : !campaigns || campaigns.length === 0 ? (
        <EmptyState title="No open campaigns right now" body="When a rescue needs funds, its campaign will appear here." />
      ) : (
        <>
          <StaggerGrid className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {campaigns.map((c) => (
              <MagneticCard key={c.id}>
                <CampaignCard campaign={c} />
              </MagneticCard>
            ))}
          </StaggerGrid>

          <Reveal as="section" className="mt-16 grid gap-8 rounded-[var(--radius-card)] border-2 border-ink bg-butter/50 p-6 md:grid-cols-[1fr_1.3fr] md:p-10">
            <div>
              <SectionLabel>Who you're giving to</SectionLabel>
              <h2 className="mt-3 text-3xl font-semibold md:text-4xl">
                Verified <em className="italic-accent">NGOs</em>, named up front
              </h2>
              <p className="mt-3 text-ink-muted">
                The ResQLink team checks each organisation's registration and rescue work before marking it verified. Unverified organisations can still run campaigns, and are clearly labelled so you can decide.
              </p>
            </div>
            <ul className="flex flex-col divide-y divide-ink/15 self-start rounded-[var(--radius-card)] border border-line bg-surface">
              {orgs.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="font-bold">{o.name}</p>
                    <p className="text-sm text-ink-muted">
                      {o.campaigns} {o.campaigns === 1 ? 'campaign' : 'campaigns'}
                    </p>
                  </div>
                  <VerifiedBadge verified={o.verified} />
                </li>
              ))}
            </ul>
          </Reveal>
        </>
      )}
    </div>
  );
}

function CampaignCard({ campaign: c }: { campaign: Campaign }) {
  const pct = pctRaised(c);
  return (
    <Link
      to={`/support/${c.id}`}
      className="group flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border-2 border-ink bg-surface transition-shadow duration-200 hover:shadow-[var(--shadow-pop-lg)] focus-visible:shadow-[var(--shadow-pop-lg)] active:shadow-[var(--shadow-pop)]"
    >
      <div className="relative">
        <Photo photo={c.photo} className="aspect-[4/3]" imgClassName="transition-transform duration-500 ease-[var(--ease-out-soft)] group-hover:scale-[1.04]" />
        <Badge tone={causeTone(c.cause)} className="absolute top-3 left-3 ring-1 ring-ink/30">
          {c.cause}
        </Badge>
      </div>
      <div className="flex flex-1 flex-col border-t-2 border-ink p-5">
        <h2 className="text-2xl font-semibold">{c.title}</h2>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold">{c.org.name}</span>
          <VerifiedBadge verified={c.org.verified} />
        </p>
        <div className="mt-auto pt-5">
          <ProgressBar value={c.raisedAmount} max={c.targetAmount} label={`${pct}% of ${rupees(c.targetAmount)} raised`} />
          <p className="mt-2 text-sm">
            <span className="font-display text-xl font-semibold">{rupees(c.raisedAmount)}</span> <span className="text-ink-muted">raised of {rupees(c.targetAmount)}</span>
          </p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted">
            {c.donorCount !== undefined && (
              <span className="inline-flex items-center gap-1">
                <Users className="size-4" aria-hidden />
                {number(c.donorCount)} {c.donorCount === 1 ? 'donor' : 'donors'}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="size-4" aria-hidden />
              {daysLeftLabel(c)}
            </span>
          </div>
        </div>
      </div>
    </Link>
  );
}
