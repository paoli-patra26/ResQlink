import { Suspense, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router';
import { motion } from 'motion/react';
import * as Dropdown from '@radix-ui/react-dropdown-menu';
import { Activity, Bell, ChevronDown, FlaskConical, HeartHandshake, Home, LayoutGrid, LogOut, Map, Menu, MessagesSquare, Plus, ShieldCheck, Siren, User, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Logo, PawPrint } from '@/design/paws';
import { useAuth, PERSONA_LABEL, type PersonaKey } from '@/services/auth';
import { DogLoader } from '@/components/dog/DogLoader';
import { useDemoSync, useNotifications, useRealtimeNotifications } from '@/services/queries';
import { env } from '@/config/env';
import { resetDemo } from '@/mocks/store';
import { allCredits } from '@/mocks/photos';
import { ButtonLink } from '@/components/ui/Button';

const NAV = [
  { to: '/map', label: 'Rescue map' },
  { to: '/community', label: 'Community' },
  { to: '/adopt', label: 'Adopt & foster', short: 'Adopt' },
  { to: '/facilities', label: 'Facilities' },
  { to: '/rescuers', label: 'Rescuers' },
  { to: '/support', label: 'Support' },
];

/** Tab title per section, so the previous page's title never sticks (screen readers announce it). */
const TITLES: [string, string][] = [
  ['/map', 'Rescue map'], ['/report', 'Report an animal'], ['/cases', 'Case tracking'], ['/track', 'Track a report'],
  ['/community', 'Community'], ['/lost-found', 'Lost & found'], ['/adopt', 'Adopt & foster'], ['/facilities', 'Facilities'],
  ['/rescuers', 'Rescuers'], ['/support', 'Support'], ['/signin', 'Sign in'], ['/me', 'My profile'],
  ['/notifications', 'Notifications'], ['/reports', 'Reports'], ['/admin/observability', 'Observability'], ['/admin', 'Admin'],
];

export function AppShell() {
  useDemoSync();
  const { user, isDemo, loading } = useAuth();
  useRealtimeNotifications(isDemo ? undefined : user?.id);
  const { pathname, search } = useLocation();
  const fullBleed = pathname.startsWith('/map');
  const needsLogin = !loading && !user && pathname !== '/signin';
  useEffect(() => {
    const hit = TITLES.find(([p]) => pathname === p || pathname.startsWith(`${p}/`));
    document.title = pathname === '/' ? 'ResQLink · No Paws Left Behind' : `${hit?.[1] ?? 'Page not found'} · ResQLink`;
  }, [pathname]);
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only z-[2000] rounded-lg bg-ink px-4 py-2 font-bold text-bg focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
        Skip to content
      </a>
      {(isDemo || env.anyMocked) && <DemoStrip />}
      <TopNav />
      <main id="main" className={cn('flex-1', !fullBleed && 'pb-24 lg:pb-0')}>
        <Suspense fallback={<PageFallback />}>
          {loading ? <PageFallback /> : needsLogin ? <Navigate to={`/signin?next=${encodeURIComponent(pathname + search)}`} replace /> : <Outlet />}
        </Suspense>
      </main>
      {!fullBleed && <Footer />}
      <MobileTabBar />
      <ScrollRestoration />
    </div>
  );
}

function PageFallback() {
  return <DogLoader />;
}

function DemoStrip() {
  const { isDemo, persona, switchPersona } = useAuth();
  return (
    <div className="border-b border-dashed border-ink/30 bg-surface text-xs">
      <div className="wrap flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5">
        <span className="inline-flex items-center gap-1.5 font-bold">
          <FlaskConical className="size-3.5" aria-hidden />
          <span className="sm:hidden">Demo mode · sample data</span>
          <span className="hidden sm:inline">Demo mode: records marked “Demo data” are sample data, not live reports.</span>
        </span>
        {isDemo && (
          <label className="ml-auto inline-flex items-center gap-2">
            <span className="text-ink-muted">View as</span>
            <select
              className="h-7 rounded-md border border-ink/40 bg-surface px-1.5 font-bold"
              value={persona}
              onChange={(e) => switchPersona(e.target.value as PersonaKey)}
            >
              {(Object.keys(PERSONA_LABEL) as PersonaKey[]).map((k) => (
                <option key={k} value={k}>
                  {PERSONA_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className="font-bold underline underline-offset-2" onClick={() => window.confirm('Reset all demo data to the starting state?') && resetDemo()}>
          Reset demo
        </button>
      </div>
    </div>
  );
}

function TopNav() {
  const { user, can, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const mobileLinks = [...NAV, { to: '/track', label: 'Track a report' }, ...(can('rescuer') ? [{ to: '/reports', label: 'Reports' }] : []), ...(can('admin') ? [{ to: '/admin', label: 'Admin' }, { to: '/admin/observability', label: 'Observability' }] : [])];
  return (
    <header className="sticky top-0 z-[900] border-b border-line bg-bg/85 backdrop-blur-md">
      <div className="wrap flex h-16 items-center gap-4">
        <Link to="/" className="shrink-0 rounded-lg" aria-label="ResQLink home">
          <Logo />
        </Link>
        <nav aria-label="Main" className="ml-2 hidden items-center gap-0.5 lg:flex xl:ml-4 xl:gap-1">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} className="relative rounded-full px-2 py-2 text-[13px] font-bold whitespace-nowrap xl:px-3 xl:text-sm">
              {({ isActive }) => (
                <>
                  {isActive && <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-full bg-peach ring-2 ring-ink" transition={{ type: 'spring', stiffness: 450, damping: 36 }} />}
                  <span className="relative">
                    {'short' in n ? (
                      <>
                        <span className="xl:hidden">{n.short}</span>
                        <span className="hidden xl:inline">{n.label}</span>
                      </>
                    ) : (
                      n.label
                    )}
                  </span>
                </>
              )}
            </NavLink>
          ))}
          {can('rescuer') && (
            <NavLink to="/reports" className={({ isActive }) => cn('ml-1 inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[13px] font-bold whitespace-nowrap xl:text-sm', isActive ? 'bg-pistachio ring-2 ring-ink' : 'bg-pistachio/50')}>
              <ShieldCheck className="size-4" aria-hidden /> Reports
            </NavLink>
          )}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 xl:gap-2">
          {/* On Home the hero carries the one Report action; elsewhere the header does. */}
          {pathname !== '/' && (
            <ButtonLink to="/report" size="sm" className="hidden whitespace-nowrap sm:inline-flex lg:max-xl:px-3" icon={<Siren className="size-4" aria-hidden />}>
              <span className="lg:hidden 2xl:inline">Report an animal</span>
              <span className="hidden xl:inline 2xl:hidden">Report</span>
              <span className="sr-only hidden lg:inline xl:hidden">Report an animal</span>
            </ButtonLink>
          )}
          {user && <NotificationBell />}
          {user ? (
            <Dropdown.Root>
              <Dropdown.Trigger className="inline-flex h-11 items-center gap-1.5 rounded-full border-2 border-ink/20 pr-2 pl-1 hover:border-ink" aria-label="Account menu">
                <span className="grid size-8 place-items-center rounded-full bg-butter text-sm font-extrabold">{user.name.slice(0, 1)}</span>
                <ChevronDown className="size-4" aria-hidden />
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <Dropdown.Content align="end" sideOffset={8} className="z-[1100] min-w-56 rounded-2xl border-2 border-ink bg-surface p-1.5 shadow-[var(--shadow-pop)]">
                  <div className="px-3 py-2">
                    <p className="text-sm font-bold">{user.name}</p>
                    <p className="text-xs text-ink-muted">{user.role === 'user' ? 'Member' : user.role === 'admin' ? 'Admin' : user.verification === 'verified' ? 'Verified rescuer' : user.verification === 'rejected' ? 'Rescuer application not approved' : 'Rescuer · pending verification'}</p>
                  </div>
                  <MenuLink to="/me" icon={<User className="size-4" />}>Profile & my reports</MenuLink>
                  {can('rescuer') && <MenuLink to="/reports" icon={<ShieldCheck className="size-4" />}>Reports</MenuLink>}
                  {can('admin') && <MenuLink to="/admin" icon={<LayoutGrid className="size-4" />}>Admin</MenuLink>}
                  {can('admin') && <MenuLink to="/admin/observability" icon={<Activity className="size-4" />}>Observability</MenuLink>}
                  <Dropdown.Item onSelect={() => signOut()} className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold outline-none data-[highlighted]:bg-peach">
                    <LogOut className="size-4" /> Sign out
                  </Dropdown.Item>
                </Dropdown.Content>
              </Dropdown.Portal>
            </Dropdown.Root>
          ) : (
            <ButtonLink to="/signin" variant="ghost" size="sm">
              Sign in
            </ButtonLink>
          )}
          <button type="button" className="grid size-11 place-items-center rounded-full hover:bg-ink/6 lg:hidden" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>
      {open && (
        <nav aria-label="Mobile" className="border-t border-line bg-bg lg:hidden">
          <ul className="wrap grid grid-cols-2 gap-2 py-3">
            {mobileLinks.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to} onClick={() => setOpen(false)} className={({ isActive }) => cn('flex h-12 items-center rounded-xl border-2 px-3 font-bold', isActive ? 'border-ink bg-peach' : 'border-ink/15')}>
                  {n.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}

function MenuLink({ to, icon, children }: { to: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <Dropdown.Item asChild>
      <Link to={to} className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold outline-none data-[highlighted]:bg-peach">
        {icon}
        {children}
      </Link>
    </Dropdown.Item>
  );
}

function NotificationBell() {
  const { data } = useNotifications();
  const unread = data?.data.filter((n) => !n.read).length ?? 0;
  return (
    <Link to="/notifications" className="relative grid size-11 place-items-center rounded-full hover:bg-ink/6" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
      <Bell className="size-5" aria-hidden />
      {unread > 0 && (
        <span className="absolute top-1.5 right-1.5 grid min-w-5 place-items-center rounded-full border-2 border-bg bg-danger-ink px-1 text-[10px] font-extrabold text-bg">
          {unread}
        </span>
      )}
    </Link>
  );
}

function MobileTabBar() {
  const tabs = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/map', label: 'Map', icon: Map },
    { to: '/report', label: 'Report', icon: Plus, primary: true },
    { to: '/community', label: 'Community', icon: MessagesSquare },
    { to: '/adopt', label: 'Adopt', icon: HeartHandshake },
  ];
  return (
    <nav aria-label="Quick" className="safe-bottom fixed inset-x-0 bottom-0 z-[950] border-t border-line bg-surface/95 backdrop-blur-md lg:hidden">
      <ul className="mx-auto flex max-w-lg items-end justify-around px-2 pt-1.5 pb-1.5">
        {tabs.map((t) =>
          t.primary ? (
            <li key={t.to} className="-mt-6">
              <NavLink to={t.to} className="flex flex-col items-center gap-0.5 text-[11px] font-bold">
                <span className="grid size-14 place-items-center rounded-2xl bg-ink text-bg shadow-[var(--shadow-pop)]">
                  <t.icon className="size-6" aria-hidden />
                </span>
                {t.label}
              </NavLink>
            </li>
          ) : (
            <li key={t.to}>
              <NavLink to={t.to} end={t.end} className={({ isActive }) => cn('flex min-w-14 flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-bold', isActive ? 'text-ink' : 'text-ink-muted')}>
                {({ isActive }) => (
                  <>
                    <span className={cn('grid h-8 w-12 place-items-center rounded-full transition-colors', isActive && 'bg-peach')}>
                      <t.icon className="size-5" aria-hidden />
                    </span>
                    {t.label}
                  </>
                )}
              </NavLink>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}

function Footer() {
  const credits = allCredits();
  return (
    <footer className="mt-16 border-t-2 border-ink bg-ink text-bg">
      <div className="wrap grid gap-10 py-12 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-4 max-w-sm text-bg/75">Animal rescue, coordinated across Bangalore: report, rescue, treat, rehome.</p>
          <p className="mt-6 inline-flex items-center gap-2 text-sm text-bg/60">
            <PawPrint className="size-4 text-apricot" /> In an emergency, report first. Every minute counts.
          </p>
        </div>
        <FooterCol title="Help now" links={[['/report', 'Report an animal'], ['/map', 'Rescue map'], ['/community', 'Community help'], ['/community?tab=lost-found', 'Lost / Abandoned']]} />
        <FooterCol title="Get involved" links={[['/adopt', 'Adopt or foster'], ['/rescuers', 'Rescuers & volunteers'], ['/facilities', 'Vets & shelters'], ['/support', 'Support a campaign']]} />
      </div>
      {credits.length > 0 && (
        <p className="wrap border-t border-bg/15 py-4 text-[11px] leading-relaxed text-bg/55">
          Demo photographs from Unsplash by{' '}
          {credits.map((c, i) => (
            <span key={c.name}>
              <a className="underline-offset-2 hover:underline" href={c.url} target="_blank" rel="noreferrer">
                {c.name}
              </a>
              {i < credits.length - 1 ? ', ' : '.'}
            </span>
          ))}
        </p>
      )}
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <p className="label-caps text-apricot">{title}</p>
      <ul className="mt-3 space-y-2">
        {links.map(([to, label]) => (
          <li key={to}>
            <Link to={to} className="font-semibold text-bg/85 underline-offset-4 hover:text-bg hover:underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
