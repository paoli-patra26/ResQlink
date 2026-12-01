import { useState, type ComponentType, type ReactNode } from 'react';
import { Link } from 'react-router';
import * as Tabs from '@radix-ui/react-tabs';
import { Building2, Check, ChevronRight, Heart, MessagesSquare, ShieldCheck, Unplug, UserCog, X } from 'lucide-react';
import { useAdoptions, useCommunityPosts, useFacilities, useRescuers, useSetPostStatus } from '@/services/queries';
import { useAuth, DEMO_PERSONAS } from '@/services/auth';
import { ANIMAL_TYPE, COMMUNITY_CATEGORY, FACILITY_TYPE, type Tone } from '@/config/status';
import { timeAgo, dateTime } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { AdoptionListing, CommunityPost, Role } from '@/types/domain';
import type { Source } from '@/services/source';
import { Button } from '@/components/ui/Button';
import { Badge, DemoBadge, VerifiedBadge } from '@/components/ui/Badge';
import { Card, PageHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';

type TabKey = 'rescuers' | 'moderation' | 'listings' | 'facilities' | 'users';

const TABS: { value: TabKey; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { value: 'rescuers', label: 'Rescuer verification', icon: ShieldCheck },
  { value: 'moderation', label: 'Moderation', icon: MessagesSquare },
  { value: 'listings', label: 'Listings', icon: Heart },
  { value: 'facilities', label: 'Facilities', icon: Building2 },
  { value: 'users', label: 'Users & roles', icon: UserCog },
];

export default function AdminPage() {
  const [tab, setTab] = useState<TabKey>('rescuers');
  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Admin"
        title={
          <>
            Keep the network <em className="italic-accent">trustworthy</em>
          </>
        }
        lead="Verify rescuers, moderate community posts and keep an eye on listings and facilities."
      />
      <SummaryStats />
      <Tabs.Root value={tab} onValueChange={(v) => setTab(v as TabKey)} className="mt-8">
        <Tabs.List aria-label="Admin sections" className="-mx-4 flex gap-2 overflow-x-auto border-b border-line px-4 pb-3 sm:mx-0 sm:flex-wrap sm:px-0">
          {TABS.map((t) => (
            <Tabs.Trigger
              key={t.value}
              value={t.value}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border-2 border-ink/25 bg-surface px-4 text-sm font-bold transition-colors hover:border-ink data-[state=active]:border-ink data-[state=active]:bg-ink data-[state=active]:text-bg"
            >
              <t.icon className="size-4" aria-hidden />
              {t.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="rescuers" className="pt-6 focus-visible:outline-none">
          <RescuersTab />
        </Tabs.Content>
        <Tabs.Content value="moderation" className="pt-6 focus-visible:outline-none">
          <ModerationTab />
        </Tabs.Content>
        <Tabs.Content value="listings" className="pt-6 focus-visible:outline-none">
          <ListingsTab />
        </Tabs.Content>
        <Tabs.Content value="facilities" className="pt-6 focus-visible:outline-none">
          <FacilitiesTab />
        </Tabs.Content>
        <Tabs.Content value="users" className="pt-6 focus-visible:outline-none">
          <UsersTab />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

/* ---------------- Shared bits ---------------- */

function SummaryStats() {
  const rescuers = useRescuers();
  const posts = useCommunityPosts();
  const adoptions = useAdoptions();
  const facilities = useFacilities();
  const stats: { label: string; value?: number; tone: string; icon: ComponentType<{ className?: string }>; error: boolean }[] = [
    { label: 'Unverified rescuers', value: rescuers.data?.data.filter((r) => !r.verified).length, tone: 'bg-butter', icon: ShieldCheck, error: rescuers.isError },
    { label: 'Open community posts', value: posts.data?.data.filter((p) => p.status === 'open').length, tone: 'bg-peach', icon: MessagesSquare, error: posts.isError },
    { label: 'Adoption listings', value: adoptions.data?.data.length, tone: 'bg-rose', icon: Heart, error: adoptions.isError },
    { label: 'Facilities', value: facilities.data?.data.length, tone: 'bg-powder', icon: Building2, error: facilities.isError },
  ];
  const anyMock = [rescuers, posts, adoptions, facilities].some((q) => q.data?.source === 'mock');
  return (
    <section aria-label="Summary">
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <li key={s.label}>
            <Card className="flex h-full items-start gap-3 p-4">
              <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl border-2 border-ink', s.tone)}>
                <s.icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0">
                {s.value !== undefined ? (
                  <p className="font-display text-3xl leading-none font-semibold">{s.value}</p>
                ) : s.error ? (
                  <p className="text-sm font-bold text-danger-ink">Unavailable</p>
                ) : (
                  <Skeleton className="h-7 w-10" />
                )}
                <p className="mt-1 text-sm text-ink-muted">{s.label}</p>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {anyMock && <DemoBadge source="mock" className="mt-3" />}
    </section>
  );
}

/** Honest notice for admin actions the backend doesn't support yet. */
function EndpointNotice({ endpoints, children }: { endpoints: string[]; children?: ReactNode }) {
  return (
    <div className="mb-5 flex gap-3 rounded-[var(--radius-input)] border-2 border-dashed border-ink/40 bg-surface p-4 text-sm">
      <Unplug className="mt-0.5 size-5 shrink-0 text-ink-muted" aria-hidden />
      <div className="min-w-0">
        <p className="font-bold">Needs backend endpoint — not connected yet</p>
        {children && <p className="mt-0.5 text-ink-muted">{children}</p>}
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {endpoints.map((e) => (
            <li key={e}>
              <code className="rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-xs break-all">{e}</code>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function TabHeader({ title, source, children }: { title: ReactNode; source?: Source; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <h2 className="text-2xl font-semibold">{title}</h2>
      {children}
      <DemoBadge source={source} className="ml-auto" />
    </div>
  );
}

function RowSkeletons({ count = 4 }: { count?: number }) {
  return (
    <ul className="flex flex-col gap-3" role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4">
          <Skeleton className="size-12 shrink-0 rounded-full" />
          <div className="flex-1">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="mt-2 h-4 w-1/2" />
          </div>
        </li>
      ))}
    </ul>
  );
}

const rowCls = 'flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-soft)] sm:flex-row sm:items-center';

/* ---------------- Rescuer verification ---------------- */

function RescuersTab() {
  const q = useRescuers();
  const list = q.data?.data;
  const sorted = list ? [...list].sort((a, b) => Number(a.verified) - Number(b.verified) || a.displayName.localeCompare(b.displayName)) : undefined;
  const pending = list?.filter((r) => !r.verified).length ?? 0;
  return (
    <>
      <EndpointNotice endpoints={['PATCH /admin/rescuers/:id/verify', 'PATCH /admin/rescuers/:id/reject']}>
        Verify and Reject stay disabled until the backend can record the decision.
      </EndpointNotice>
      <TabHeader title="Rescuer verification" source={q.data?.source}>
        {list && <Badge tone={pending ? 'warn' : 'ok'}>{pending ? `${pending} awaiting review` : 'All verified'}</Badge>}
      </TabHeader>
      {q.isPending ? (
        <RowSkeletons />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !sorted?.length ? (
        <EmptyState title="No rescuers yet" body="Rescuer applications will appear here for review." />
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((r) => (
            <li key={r.id} className={cn(rowCls, !r.verified && 'border-ink/40 bg-butter/30')}>
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Photo photo={r.photo} className="size-12 shrink-0 rounded-full border-2 border-ink" sizes="48px" />
                <div className="min-w-0">
                  <Link to={`/rescuers/${r.id}`} className="font-bold underline-offset-2 hover:underline">
                    {r.displayName}
                  </Link>
                  <p className="truncate text-sm text-ink-muted">
                    {r.kind === 'organisation' ? 'Organisation' : 'Individual'} · {r.locality}
                    {r.skills.length ? ` · ${r.skills.slice(0, 3).join(', ')}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <VerifiedBadge verified={r.verified} />
                {!r.verified && (
                  <>
                    <Button size="sm" variant="secondary" className="h-11" disabled icon={<Check className="size-4" aria-hidden />} title="Needs backend endpoint — not connected yet">
                      Verify
                    </Button>
                    <Button size="sm" variant="ghost" className="h-11" disabled icon={<X className="size-4" aria-hidden />} title="Needs backend endpoint — not connected yet">
                      Reject
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ---------------- Moderation ---------------- */

const POST_STATUS: Record<CommunityPost['status'], { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'peach' },
  fulfilled: { label: 'Fulfilled', tone: 'ok' },
  closed: { label: 'Closed', tone: 'neutral' },
};

function ModerationTab() {
  const q = useCommunityPosts();
  const posts = q.data?.data;
  const sorted = posts ? [...posts].sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open')) : undefined;
  return (
    <>
      <EndpointNotice endpoints={['DELETE /admin/community/posts/:id', 'POST /admin/community/posts/:id/flags']}>
        Closing a post works today. Removing posts or reviewing reports from members needs admin endpoints.
      </EndpointNotice>
      <TabHeader title="Community moderation" source={q.data?.source} />
      {q.isPending ? (
        <RowSkeletons />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !sorted?.length ? (
        <EmptyState title="No community posts" body="New requests for help and offers will appear here." />
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((p) => (
            <li key={p.id} className={rowCls}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={POST_STATUS[p.status].tone}>{POST_STATUS[p.status].label}</Badge>
                  <Badge>{COMMUNITY_CATEGORY[p.category]}</Badge>
                </div>
                <Link to={`/community/${p.id}`} className="mt-1.5 block font-bold underline-offset-2 hover:underline">
                  {p.title}
                </Link>
                <p className="text-sm text-ink-muted">
                  {p.authorName} · <time dateTime={p.createdAt} title={dateTime(p.createdAt)}>{timeAgo(p.createdAt)}</time> · {p.replies.length}{' '}
                  {p.replies.length === 1 ? 'reply' : 'replies'}
                  {p.location ? ` · ${p.location.locality}` : ''}
                </p>
              </div>
              {p.status !== 'closed' && <ClosePostButton id={p.id} title={p.title} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ClosePostButton({ id, title }: { id: string; title: string }) {
  const m = useSetPostStatus(id);
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button
        size="sm"
        variant="ghost"
        className="h-11"
        loading={m.isPending}
        icon={<X className="size-4" aria-hidden />}
        aria-label={`Close post: ${title}`}
        onClick={() => {
          if (window.confirm(`Close “${title}”? Members will no longer be able to reply.`)) m.mutate('closed');
        }}
      >
        Close post
      </Button>
      {m.isError && (
        <p role="alert" className="text-xs font-semibold text-danger-ink">
          Couldn't close. Try again.
        </p>
      )}
    </div>
  );
}

/* ---------------- Listings ---------------- */

const LISTING_STATUS: Record<AdoptionListing['status'], { label: string; tone: Tone }> = {
  available: { label: 'Available', tone: 'ok' },
  reserved: { label: 'Reserved', tone: 'warn' },
  adopted: { label: 'Adopted', tone: 'neutral' },
};
const LISTING_TYPE: Record<AdoptionListing['listingType'], string> = { adoption: 'Adoption', foster: 'Foster', rehoming: 'Rehoming' };

function ListingsTab() {
  const q = useAdoptions();
  const list = q.data?.data;
  const counts = list?.reduce<Record<AdoptionListing['status'], number>>((acc, l) => ((acc[l.status] += 1), acc), { available: 0, reserved: 0, adopted: 0 });
  return (
    <>
      <EndpointNotice endpoints={['PATCH /admin/adoptions/:id', 'DELETE /admin/adoptions/:id']}>Editing, pausing or removing listings needs admin endpoints. This view is read-only.</EndpointNotice>
      <TabHeader title="Adoption listings" source={q.data?.source}>
        {counts && (
          <span className="flex flex-wrap gap-1.5">
            {(Object.keys(LISTING_STATUS) as AdoptionListing['status'][]).map((s) => (
              <Badge key={s} tone={LISTING_STATUS[s].tone}>
                {counts[s]} {LISTING_STATUS[s].label.toLowerCase()}
              </Badge>
            ))}
          </span>
        )}
      </TabHeader>
      {q.isPending ? (
        <RowSkeletons />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !list?.length ? (
        <EmptyState title="No listings" body="Adoption, foster and rehoming listings will appear here." />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {list.map((l) => (
            <li key={l.id}>
              <Link to={`/adopt/${l.id}`} className="group flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-[var(--shadow-soft)] hover:shadow-[var(--shadow-lift)]">
                <Photo photo={l.photos[0]} className="size-16 shrink-0 rounded-xl border border-line" sizes="64px" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{l.name ?? `Unnamed ${ANIMAL_TYPE[l.animalType].toLowerCase()}`}</p>
                  <p className="truncate text-sm text-ink-muted">
                    {ANIMAL_TYPE[l.animalType]} · {l.ageLabel} · {l.locality}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge tone={LISTING_STATUS[l.status].tone}>{LISTING_STATUS[l.status].label}</Badge>
                    <Badge>{LISTING_TYPE[l.listingType]}</Badge>
                  </div>
                </div>
                <ChevronRight className="size-5 shrink-0 text-ink-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ---------------- Facilities ---------------- */

function FacilitiesTab() {
  const q = useFacilities();
  const list = q.data?.data;
  const sorted = list ? [...list].sort((a, b) => Number(a.verified) - Number(b.verified) || a.name.localeCompare(b.name)) : undefined;
  return (
    <>
      <EndpointNotice endpoints={['PATCH /admin/facilities/:id/verify']}>Marking a facility as verified (and confirming hours and 24h emergency care) needs an admin endpoint.</EndpointNotice>
      <TabHeader title="Facilities" source={q.data?.source}>
        {list && <Badge tone="warn">{list.filter((f) => !f.verified).length} unverified</Badge>}
      </TabHeader>
      {q.isPending ? (
        <RowSkeletons />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !sorted?.length ? (
        <EmptyState title="No facilities" body="Vets, shelters and rescue organisations will appear here." />
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((f) => (
            <li key={f.id} className={rowCls}>
              <div className="min-w-0 flex-1">
                <Link to={`/facilities/${f.id}`} className="font-bold underline-offset-2 hover:underline">
                  {f.name}
                </Link>
                <p className="text-sm text-ink-muted">
                  {FACILITY_TYPE[f.type]} · {f.locality}
                  {f.emergency24h ? ' · 24h emergency' : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <VerifiedBadge verified={f.verified} />
                {!f.verified && (
                  <Button size="sm" variant="secondary" className="h-11" disabled icon={<Check className="size-4" aria-hidden />} title="Needs backend endpoint — not connected yet">
                    Mark verified
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ---------------- Users & roles ---------------- */

const ROLE_INFO: Record<Role, { label: string; can: string; tone: Tone }> = {
  user: { label: 'Reporter', can: 'Report animals, track own cases, post in community.', tone: 'peach' },
  rescuer: { label: 'Rescuer', can: 'Everything a reporter can, plus the rescue console. Verified rescuers get assignments.', tone: 'ok' },
  admin: { label: 'Admin', can: 'Everything, plus verification, moderation and role changes.', tone: 'info' },
};

function UsersTab() {
  const { isDemo } = useAuth();
  const people = isDemo ? (Object.values(DEMO_PERSONAS).filter(Boolean) as NonNullable<(typeof DEMO_PERSONAS)['user']>[]) : [];
  return (
    <>
      <EndpointNotice endpoints={['GET /admin/users', 'PATCH /admin/users/:id/role']}>
        There's no user directory or role-change endpoint yet. Roles are currently read from the auth provider's app metadata.
      </EndpointNotice>
      <TabHeader title="Users & roles" source={isDemo ? 'mock' : undefined} />
      <div className="grid gap-3 md:grid-cols-3">
        {(Object.keys(ROLE_INFO) as Role[]).map((r) => (
          <Card key={r} className="p-4">
            <Badge tone={ROLE_INFO[r].tone}>{ROLE_INFO[r].label}</Badge>
            <p className="mt-2 text-sm">{ROLE_INFO[r].can}</p>
          </Card>
        ))}
      </div>
      <div className="mt-6">
        {people.length ? (
          <ul className="flex flex-col gap-3">
            {people.map((p) => (
              <li key={p.id} className={rowCls}>
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{p.name}</p>
                  <p className="font-mono text-xs text-ink-muted">{p.id}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={ROLE_INFO[p.role].tone}>{ROLE_INFO[p.role].label}</Badge>
                  <Button size="sm" variant="ghost" className="h-11" disabled icon={<UserCog className="size-4" aria-hidden />} title="Needs backend endpoint — not connected yet">
                    Change role
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="User directory not connected" body="Once GET /admin/users exists, members and their roles will be listed here." />
        )}
      </div>
    </>
  );
}
