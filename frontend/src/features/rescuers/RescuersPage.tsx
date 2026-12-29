import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, ArrowUpRight, HandHeart, MapPinned, Radio, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/services/auth';
import { useRescuers, useSetMyAlerts, useUpdateAvailability } from '@/services/queries';
import { number } from '@/lib/format';
import { DemoBadge, OriginTag } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/Card';
import { ClearChip, Segmented, Toggle } from '@/components/ui/Controls';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { MagneticCard, StaggerGrid } from '@/components/motion';
import { ChipRow, FilterChip, ResultCount, useRefetchAware } from '@/features/community/kit';
import type { Availability, Rescuer } from '@/types/domain';
import { AVAILABILITY, AvailabilityBadge, freeCapacity, KIND_LABEL, Portrait } from './meta';

type KindFilter = 'all' | Rescuer['kind'];
const AVAILS = Object.keys(AVAILABILITY) as Availability[];
const MAX_SKILLS = 3;

export default function RescuersPage() {
  const q = useRefetchAware(useRescuers());
  const { user, can } = useAuth();
  const [kind, setKind] = useState<KindFilter>('all');
  const [avail, setAvail] = useState<Availability | null>(null);
  const [area, setArea] = useState<string>('');

  const rescuers = q.data?.data;
  const myId = user?.rescuerId ?? user?.id;
  const me = can('rescuer') && myId ? rescuers?.find((r) => r.id === myId) : undefined;
  const areas = useMemo(() => [...new Set((rescuers ?? []).map((r) => r.locality).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rescuers]);
  const filtered = useMemo(
    () => (rescuers ?? []).filter((r) => (kind === 'all' || r.kind === kind) && (!avail || r.availability === avail) && (!area || r.locality === area)),
    [rescuers, kind, avail, area],
  );
  const hasFilters = kind !== 'all' || Boolean(avail) || Boolean(area);
  const clear = () => {
    setKind('all');
    setAvail(null);
    setArea('');
  };

  // Verified rescuers and admins don't need the call to action; applicants see their status instead.
  const applicant = Boolean(user?.verification && user.verification !== 'verified');
  const showCta = !can('rescuer');
  const ctaLabel = applicant ? 'View my application' : 'Become a rescuer';

  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Rescuers"
        title={
          <>
            The people who <em className="italic-accent">show up</em>
          </>
        }
        lead="Volunteers and rescue organisations across Bangalore. Areas are approximate, never home addresses."
        actions={
          <>
            <DemoBadge source={q.data?.source} className="self-center" />
            {showCta && (
              <ButtonLink to="/rescuers/apply" icon={<HandHeart className="size-4" aria-hidden />}>
                {ctaLabel}
              </ButtonLink>
            )}
          </>
        }
      />

      <p className="mb-6 flex items-start gap-3 rounded-[var(--radius-card)] border-2 border-ink bg-pistachio/45 px-4 py-3 text-sm md:items-center">
        <span className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink bg-pistachio">
          <ShieldCheck className="size-4" aria-hidden />
        </span>
        <span>
          <strong className="font-bold">Everyone listed here is verified.</strong> A ResQLink admin reviews each application before a rescuer appears in this directory or can take a case.
        </span>
      </p>

      {me && <MyAvailability rescuer={me} />}

      <div className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 md:p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="overflow-x-auto">
          <Segmented<KindFilter>
            label="Rescuer kind"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: 'All' },
              { value: 'individual', label: 'Individuals' },
              { value: 'organisation', label: 'Organisations' },
            ]}
          />
        </div>
          <label className="flex flex-col gap-1.5 text-sm font-bold md:w-64">
            Area
            <select value={area} onChange={(e) => setArea(e.target.value)} className="h-11 rounded-[var(--radius-input)] border-2 border-ink/40 bg-surface px-3 font-semibold focus:border-ink">
              <option value="">All areas</option>
              {areas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
        </div>
        <ChipRow label="Availability">
          {AVAILS.map((a) => {
            const A = AVAILABILITY[a];
            return (
              <FilterChip key={a} selected={avail === a} onClick={() => setAvail(avail === a ? null : a)} icon={<A.Icon className="size-3.5" aria-hidden />}>
                {A.label}
              </FilterChip>
            );
          })}
          {hasFilters && <ClearChip onClick={clear} />}
        </ChipRow>
      </div>

      <div className="mt-8">
        {q.isPending ? (
          <CardSkeletons count={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={rescuers?.length ? 'No rescuers match' : 'No verified rescuers yet'}
            body={rescuers?.length ? 'Try another area or availability.' : 'Verified volunteers and organisations will appear here once an admin approves them.'}
            action={
              rescuers?.length ? (
                <Button variant="ghost" onClick={clear}>
                  Clear filters
                </Button>
              ) : showCta ? (
                <ButtonLink to="/rescuers/apply">{ctaLabel}</ButtonLink>
              ) : undefined
            }
          />
        ) : (
          <>
            <ResultCount count={filtered.length} noun="verified rescuer" />
            <StaggerGrid className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((r) => (
                <MagneticCard key={r.id}>
                  <RescuerCard rescuer={r} />
                </MagneticCard>
              ))}
            </StaggerGrid>
          </>
        )}
      </div>

      {showCta && <JoinBand label={ctaLabel} applicant={Boolean(applicant)} />}
    </div>
  );
}

function JoinBand({ label, applicant }: { label: string; applicant: boolean }) {
  return (
    <section aria-labelledby="join-heading" className="mt-14 grid gap-5 rounded-[var(--radius-sheet)] border-2 border-ink bg-peach p-6 md:grid-cols-[1fr_auto] md:items-center md:p-8">
      <div className="max-w-2xl">
        <h2 id="join-heading" className="text-3xl font-semibold md:text-4xl">
          Know your way around a <em className="italic-accent">frightened</em> dog?
        </h2>
        <p className="mt-2 text-ink-muted">
          {applicant
            ? 'Your application is with the ResQLink team. Check its status any time.'
            : 'Feeders, fosterers, drivers and first-aiders all help. Apply once, an admin verifies you, and you can start taking cases near you.'}
        </p>
      </div>
      <ButtonLink to="/rescuers/apply" size="lg" iconRight={<ArrowRight className="size-4" aria-hidden />} className="justify-self-start">
        {label}
      </ButtonLink>
    </section>
  );
}

function MyAvailability({ rescuer }: { rescuer: Rescuer }) {
  const update = useUpdateAvailability(rescuer.id);
  const alerts = useSetMyAlerts(rescuer.id);
  const alertsOn = (alerts.isPending ? alerts.variables : rescuer.alertsOn ?? alerts.data?.data) ?? false;
  const current = update.isPending && update.variables ? update.variables : rescuer.availability;
  return (
    <section aria-labelledby="my-availability-heading" className="mb-8 flex flex-col gap-4 rounded-[var(--radius-card)] border-2 border-ink bg-surface p-5 shadow-[var(--shadow-pop)] md:flex-row md:flex-wrap md:items-center md:justify-between">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full border-2 border-ink bg-apricot">
          <Radio className="size-5" aria-hidden />
        </span>
        <div>
          <h2 id="my-availability-heading" className="text-2xl font-semibold">
            Your availability
          </h2>
          <p className="text-sm text-ink-muted">Coordinators only send case invites to rescuers who are available.</p>
          {update.isError && (
            <p role="alert" className="mt-1 text-sm font-semibold text-danger-ink">
              We couldn't update your availability: {update.error instanceof Error ? update.error.message : 'please try again.'}
            </p>
          )}
        </div>
      </div>
      <div className="overflow-x-auto">
        <Segmented<Availability>
          label="Your availability"
          value={current}
          onChange={(v) => v !== rescuer.availability && update.mutate(v)}
          options={AVAILS.map((a) => {
            const A = AVAILABILITY[a];
            return { value: a, label: A.label, icon: <A.Icon className="size-4" aria-hidden /> };
          })}
        />
      </div>
      <div className="border-t border-line pt-3 md:w-full">
        <Toggle
          id="my-alerts"
          label="Alert me about new reports"
          description="Get a notification in ResQLink when an animal is reported near you, or anywhere in the city if no rescuer is closer."
          checked={alertsOn}
          disabled={alerts.isPending}
          onCheckedChange={(on) => alerts.mutate(on)}
        />
        {alerts.isError && (
          <p role="alert" className="mt-1 text-sm font-semibold text-danger-ink">
            We couldn't change your alerts: {alerts.error instanceof Error ? alerts.error.message : 'please try again.'}
          </p>
        )}
      </div>
    </section>
  );
}

function RescuerCard({ rescuer: r }: { rescuer: Rescuer }) {
  const free = freeCapacity(r);
  const shown = r.skills.slice(0, MAX_SKILLS);
  const more = r.skills.length - shown.length;
  return (
    <Link
      to={`/rescuers/${r.id}`}
      className="hover-wag cursor-paw group flex h-full flex-col rounded-[var(--radius-card)] border-2 border-ink bg-surface p-5 transition-shadow duration-200 hover:shadow-[var(--shadow-pop-lg)] focus-visible:shadow-[var(--shadow-pop-lg)] active:shadow-[var(--shadow-pop)] md:p-6"
    >
      <div className="flex items-center gap-4">
        <Portrait rescuer={r} />
        <div className="min-w-0 flex-1">
          <p className="label-caps text-ink-muted">{KIND_LABEL[r.kind]}</p>
          <h2 className="mt-1 text-[22px] leading-tight font-semibold break-words">{r.displayName}</h2>
          <OriginTag origin={r.origin} className="mt-1" />
          <p className="mt-1.5 inline-flex items-center gap-1.5 text-sm text-ink-muted">
            <ShieldCheck className="size-3.5 shrink-0 text-ok-ink" aria-hidden />
            Verified
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <AvailabilityBadge value={r.availability} />
        <span className="inline-flex items-center gap-1 text-sm">
          <MapPinned className="size-3.5 shrink-0" aria-hidden />
          Around {r.locality}
          <span className="sr-only">(approximate area)</span>
        </span>
      </div>

      <ul className="mt-4 mb-5 flex flex-wrap gap-1.5" aria-label="Skills">
        {shown.map((s) => (
          <li key={s} className="rounded-full border border-ink/20 bg-bg px-2.5 py-1 text-xs font-bold">
            {s}
          </li>
        ))}
        {more > 0 && (
          <li className="rounded-full px-1.5 py-1 text-xs font-bold text-ink-muted">
            +{more} more<span className="sr-only"> skills</span>
          </li>
        )}
      </ul>

      <div className="mt-auto flex items-end justify-between gap-3 border-t border-dashed border-ink/20 pt-4">
        <dl className="flex gap-6">
          <div>
            <dt className="label-caps text-ink-muted">Rescues</dt>
            <dd className="mt-0.5 font-display text-2xl font-semibold">{r.rescuesCompleted !== undefined ? number(r.rescuesCompleted) : '—'}</dd>
          </div>
          <div>
            <dt className="label-caps text-ink-muted">Free slots</dt>
            <dd className="mt-0.5 font-display text-2xl font-semibold">
              {free}
              <span className="font-sans text-sm font-semibold text-ink-muted"> of {r.capacity}</span>
            </dd>
          </div>
        </dl>
        <span className="grid size-10 shrink-0 place-items-center rounded-full border-2 border-ink bg-peach transition-colors group-hover:bg-apricot" aria-hidden>
          <ArrowUpRight className="size-4" />
        </span>
      </div>
    </Link>
  );
}
