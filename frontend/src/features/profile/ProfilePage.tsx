import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, ChevronRight, ClipboardList, FlaskConical, HandHeart, LogOut, MapPin, RotateCcw, Siren } from 'lucide-react';
import { useAuth } from '@/services/auth';
import { useMyApplication, useMyReports } from '@/services/queries';
import { resetDemo } from '@/mocks/store';
import { animalLabel, INCIDENT_CATEGORY } from '@/config/status';
import { timeAgo, dateTime } from '@/lib/format';
import type { Incident, Role } from '@/types/domain';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Badge, DemoBadge, SeverityBadge, StatusBadge, VerifiedBadge } from '@/components/ui/Badge';
import { Card, PageHeader, SectionLabel } from '@/components/ui/Card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { ApplicationStatusCard } from '@/features/rescuers/ApplicationStatus';

const ROLE_LABEL: Record<Role, { label: string; tone: 'peach' | 'ok' | 'info' }> = {
  user: { label: 'Reporter', tone: 'peach' },
  rescuer: { label: 'Rescuer', tone: 'ok' },
  admin: { label: 'Admin', tone: 'info' },
};

export default function ProfilePage() {
  const { user, isDemo, signOut, can } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  if (!user) return null; // route is guarded by RequireAuth

  const role = ROLE_LABEL[user.role];
  const firstName = user.name.split(/[\s(]/)[0] || user.name;

  async function onSignOut() {
    setSigningOut(true);
    try {
      await signOut();
      navigate('/');
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Your profile"
        title={
          <>
            Hello, <em className="italic-accent">{firstName}</em>
          </>
        }
        lead={
          <span className="flex flex-wrap items-center gap-2 text-base">
            <span className="font-bold text-ink">{user.name}</span>
            <Badge tone={role.tone}>{role.label}</Badge>
            {user.role === 'rescuer' && <VerifiedBadge verified={user.verification === 'verified' || (!user.verification && Boolean(user.verified))} />}
            {user.email && <span className="text-ink-muted">{user.email}</span>}
          </span>
        }
        actions={
          <Button variant="ghost" icon={<LogOut className="size-4" aria-hidden />} loading={signingOut} onClick={onSignOut}>
            Sign out
          </Button>
        }
      />

      <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ButtonLink to="/report" variant="primary" className="justify-between">
          Report an animal <Siren className="size-4" aria-hidden />
        </ButtonLink>
        <ButtonLink to="/map" variant="secondary" className="justify-between">
          Browse rescue cases <MapPin className="size-4" aria-hidden />
        </ButtonLink>
        <ButtonLink to="/adopt?type=adoption" variant="ghost" className="justify-between">
          Adoption listings <HandHeart className="size-4" aria-hidden />
        </ButtonLink>
        <ButtonLink to="/adopt?type=foster" variant="ghost" className="justify-between">
          Foster care &amp; shelters <ClipboardList className="size-4" aria-hidden />
        </ButtonLink>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <section aria-labelledby="my-reports-title">
          <MyReports userId={user.id} />
        </section>

        <aside className="flex flex-col gap-4">
          {can('rescuer') ? (
            <Card className="bg-pistachio/40 p-5">
              <span className="grid size-11 place-items-center rounded-full border-2 border-ink bg-pistachio">
                <ClipboardList className="size-5" aria-hidden />
              </span>
              <h2 className="mt-3 text-xl font-semibold">
                Rescue <em className="italic-accent">reports</em>
              </h2>
              <p className="mt-1 text-sm text-ink-muted">See released cases, confirm severity and coordinate volunteers.</p>
              <ButtonLink to="/reports" variant="secondary" className="mt-4 w-full" iconRight={<ArrowRight className="size-4" aria-hidden />}>
                Open Reports
              </ButtonLink>
            </Card>
          ) : user.role === 'rescuer' || user.verification ? (
            <MyApplication userId={user.id} />
          ) : (
            <BecomeRescuer />
          )}
          {user.role === 'admin' && (
            <Card className="p-5">
              <h2 className="text-xl font-semibold">Admin</h2>
              <p className="mt-1 text-sm text-ink-muted">Verification, moderation and listings.</p>
              <ButtonLink to="/admin" variant="ghost" className="mt-4 w-full" iconRight={<ArrowRight className="size-4" aria-hidden />}>
                Open admin
              </ButtonLink>
            </Card>
          )}
          <Card className="p-5">
            <h2 className="text-xl font-semibold">
              See an animal in <em className="italic-accent">need</em>?
            </h2>
            <p className="mt-1 text-sm text-ink-muted">It takes about a minute. Nearby rescuers are alerted.</p>
            <ButtonLink to="/report" className="mt-4 w-full" icon={<Siren className="size-4" aria-hidden />}>
              Report an animal
            </ButtonLink>
          </Card>
          {isDemo && <DemoTools />}
        </aside>
      </div>
    </div>
  );
}

function MyApplication({ userId }: { userId: string }) {
  const q = useMyApplication(userId);
  if (q.isPending) return <Skeleton className="h-48 w-full rounded-[var(--radius-card)]" />;
  const app = q.data?.data;
  if (q.isError || !app) return <BecomeRescuer />;
  return <ApplicationStatusCard application={app} compact />;
}

function BecomeRescuer() {
  return (
    <Link
      to="/rescuers/apply"
      className="hover-wag group flex min-h-11 items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4 transition-colors hover:border-ink"
    >
      <span className="wag-target grid size-10 shrink-0 place-items-center rounded-full border-2 border-ink bg-peach">
        <HandHeart className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">Become a rescuer</span>
        <span className="block text-sm text-ink-muted">Apply to help with cases near you.</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

function MyReports({ userId }: { userId: string }) {
  const q = useMyReports(userId);
  const reports = q.data?.data;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SectionLabel>
          <span id="my-reports-title">My reports</span>
        </SectionLabel>
        {reports && <span className="text-sm font-bold text-ink-muted">{reports.length}</span>}
        <DemoBadge source={q.data?.source} className="ml-auto" />
      </div>
      {q.isPending ? (
        <ul className="flex flex-col gap-3" role="status" aria-label="Loading your reports">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3">
              <Skeleton className="size-20 shrink-0" />
              <div className="flex-1">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="mt-2 h-5 w-2/3" />
                <Skeleton className="mt-2 h-4 w-1/2" />
              </div>
            </li>
          ))}
        </ul>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !reports?.length ? (
        <EmptyState
          title="No reports yet"
          body="When you report an animal in distress, you can follow every step of the rescue here."
          action={
            <ButtonLink to="/report" icon={<Siren className="size-4" aria-hidden />}>
              Report an animal
            </ButtonLink>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {reports.map((r) => (
            <li key={r.id}>
              <ReportRow incident={r} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ReportRow({ incident: r }: { incident: Incident }) {
  return (
    <Link
      to={`/cases/${r.caseId}`}
      className="group flex items-start gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-[var(--shadow-soft)] transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)] sm:gap-4"
    >
      <Photo photo={r.photos[0]} className="size-20 shrink-0 rounded-xl border border-line sm:size-24" sizes="96px" />
      <div className="min-w-0 flex-1">
        <p className="font-mono text-sm font-bold tracking-tight">{r.displayId ?? r.caseId}</p>
        <p className="mt-0.5 truncate font-bold">
          {INCIDENT_CATEGORY[r.category].label} · {r.animalCount > 1 ? `${r.animalCount} × ` : ''}
          {animalLabel(r.animalType)}
        </p>
        <p className="mt-0.5 flex items-center gap-1 text-sm text-ink-muted">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{r.location.locality}</span>
          <span aria-hidden>·</span>
          <time dateTime={r.reportedAt} title={dateTime(r.reportedAt)} className="shrink-0">
            {timeAgo(r.reportedAt)}
          </time>
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <StatusBadge status={r.status} />
          <SeverityBadge severity={r.severity} />
        </div>
      </div>
      <ChevronRight className="mt-1 size-5 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

function DemoTools() {
  const [done, setDone] = useState(false);
  return (
    <Card className="border-2 border-dashed border-ink/40 p-5 shadow-none">
      <p className="label-caps flex items-center gap-1.5 text-ink-muted">
        <FlaskConical className="size-3.5" aria-hidden /> Demo tools
      </p>
      <p className="mt-2 text-sm text-ink-muted">Put every demo report, post and notification back to its starting state.</p>
      <Button
        variant="ghost"
        size="sm"
        className="mt-3 h-11"
        icon={<RotateCcw className="size-4" aria-hidden />}
        onClick={() => {
          if (window.confirm('Reset all demo data to the starting state? Your demo reports will be removed.')) {
            resetDemo();
            setDone(true);
          }
        }}
      >
        Reset demo data
      </Button>
      {done && (
        <p role="status" className="mt-2 text-sm font-semibold text-ok-ink">
          Demo data reset.
        </p>
      )}
    </Card>
  );
}
