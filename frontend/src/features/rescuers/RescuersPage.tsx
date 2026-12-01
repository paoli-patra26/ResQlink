import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { MapPinned, Radio } from 'lucide-react';
import { useAuth } from '@/services/auth';
import { useRescuers, useUpdateAvailability } from '@/services/queries';
import { number } from '@/lib/format';
import { DemoBadge, VerifiedBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/Card';
import { ClearChip, Segmented, Toggle } from '@/components/ui/Controls';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { MagneticCard, StaggerGrid } from '@/components/motion';
import { ChipRow, FilterChip, ResultCount, useRefetchAware } from '@/features/community/kit';
import type { Availability, Rescuer } from '@/types/domain';
import { AVAILABILITY, AvailabilityBadge, Avatar, freeCapacity, KIND_LABEL } from './meta';

type KindFilter = 'all' | Rescuer['kind'];
const AVAILS = Object.keys(AVAILABILITY) as Availability[];

export default function RescuersPage() {
  const q = useRefetchAware(useRescuers());
  const { user, can } = useAuth();
  const [kind, setKind] = useState<KindFilter>('all');
  const [avail, setAvail] = useState<Availability | null>(null);
  const [skill, setSkill] = useState<string | null>(null);
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  const rescuers = q.data?.data;
  const me = can('rescuer') && user ? rescuers?.find((r) => r.id === user.id) : undefined;
  const skills = useMemo(() => [...new Set((rescuers ?? []).flatMap((r) => r.skills))].sort((a, b) => a.localeCompare(b)), [rescuers]);
  const filtered = useMemo(
    () =>
      (rescuers ?? []).filter(
        (r) => (kind === 'all' || r.kind === kind) && (!avail || r.availability === avail) && (!skill || r.skills.includes(skill)) && (!verifiedOnly || r.verified),
      ),
    [rescuers, kind, avail, skill, verifiedOnly],
  );
  const hasFilters = kind !== 'all' || Boolean(avail) || Boolean(skill) || verifiedOnly;
  const clear = () => {
    setKind('all');
    setAvail(null);
    setSkill(null);
    setVerifiedOnly(false);
  };

  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Rescuers"
        title={
          <>
            The people who <em className="italic-accent">show up</em>
          </>
        }
        lead="Volunteers and rescue organisations across Bangalore. Locations are approximate areas, never home addresses."
        actions={<DemoBadge source={q.data?.source} />}
      />

      {me && <MyAvailability rescuer={me} />}

      <div className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 md:p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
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
          <div className="md:w-64">
            <Toggle id="verified-only" checked={verifiedOnly} onCheckedChange={setVerifiedOnly} label="Verified only" description="Checked by the ResQLink team" />
          </div>
        </div>
        <ChipRow label="Availability">
          {AVAILS.map((a) => (
            <FilterChip key={a} selected={avail === a} onClick={() => setAvail(avail === a ? null : a)}>
              {AVAILABILITY[a].label}
            </FilterChip>
          ))}
        </ChipRow>
        {skills.length > 0 && (
          <ChipRow label="Skill">
            {skills.map((s) => (
              <FilterChip key={s} selected={skill === s} onClick={() => setSkill(skill === s ? null : s)}>
                {s}
              </FilterChip>
            ))}
            {hasFilters && <ClearChip onClick={clear} />}
          </ChipRow>
        )}
      </div>

      <div className="mt-8">
        {q.isPending ? (
          <CardSkeletons count={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={rescuers?.length ? 'No rescuers match' : 'No rescuers listed yet'}
            body={rescuers?.length ? 'Try a different skill or availability.' : 'Verified volunteers and organisations will appear here.'}
            action={
              rescuers?.length ? (
                <Button variant="ghost" onClick={clear}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <ResultCount count={filtered.length} noun="rescuer" />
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
    </div>
  );
}

function MyAvailability({ rescuer }: { rescuer: Rescuer }) {
  const update = useUpdateAvailability(rescuer.id);
  const current = update.isPending && update.variables ? update.variables : rescuer.availability;
  return (
    <section aria-labelledby="my-availability-heading" className="mb-8 flex flex-col gap-4 rounded-[var(--radius-card)] border-2 border-ink bg-pistachio/60 p-5 shadow-[var(--shadow-pop)] md:flex-row md:items-center md:justify-between">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl border-2 border-ink bg-surface">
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
          options={AVAILS.map((a) => ({ value: a, label: AVAILABILITY[a].label }))}
        />
      </div>
    </section>
  );
}

function RescuerCard({ rescuer: r }: { rescuer: Rescuer }) {
  const free = freeCapacity(r);
  return (
    <Link
      to={`/rescuers/${r.id}`}
      className="group flex h-full flex-col rounded-[var(--radius-card)] border-2 border-ink bg-surface p-5 transition-shadow duration-200 hover:shadow-[var(--shadow-pop-lg)] focus-visible:shadow-[var(--shadow-pop-lg)] active:shadow-[var(--shadow-pop)]"
    >
      <div className="flex items-start gap-4">
        <Avatar rescuer={r} />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold">{r.displayName}</h2>
          <p className="text-sm text-ink-muted">{KIND_LABEL[r.kind]}</p>
          <p className="mt-1 inline-flex items-center gap-1 text-sm">
            <MapPinned className="size-3.5" aria-hidden />
            Around {r.locality}
            <span className="sr-only">(approximate area)</span>
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5">
        <AvailabilityBadge value={r.availability} />
        <VerifiedBadge verified={r.verified} />
      </div>
      <ul className="mt-4 mb-4 flex flex-wrap gap-1.5" aria-label="Skills">
        {r.skills.map((s) => (
          <li key={s} className="rounded-full border border-ink/25 bg-bg px-2.5 py-0.5 text-xs font-bold">
            {s}
          </li>
        ))}
      </ul>
      <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-line pt-4">
        <div>
          <dt className="label-caps text-ink-muted">Rescues</dt>
          <dd className="font-display text-2xl font-semibold">{r.rescuesCompleted !== undefined ? number(r.rescuesCompleted) : '—'}</dd>
        </div>
        <div>
          <dt className="label-caps text-ink-muted">Free capacity</dt>
          <dd className="font-display text-2xl font-semibold">
            {free}
            <span className="font-sans text-sm font-semibold text-ink-muted"> of {r.capacity}</span>
          </dd>
        </div>
      </dl>
    </Link>
  );
}
