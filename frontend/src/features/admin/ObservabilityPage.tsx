import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, ArrowLeft, Gauge, Timer, Users } from 'lucide-react';
import { http, ApiError } from '@/services/http';
import { cn } from '@/lib/cn';
import { Card, PageHeader } from '@/components/ui/Card';
import { ErrorState, Skeleton } from '@/components/ui/States';
import { MfaPanel } from './MfaPanel';

interface Point { t: string; requests: number; errors: number; avgMs: number; p95Ms: number }
interface Evt { at: string; type: string; label: string; method: string; path: string; status: number; ms: number; role: string }
interface Metrics {
  monitoring: { active: boolean; startedAt: string; uptimeSeconds: number; storage: string; windowMinutes: number };
  totals: { requests: number; user?: number; automatic?: number; success: number; failed: number; errorRate: number };
  window: { requestsPerMinute: number; userRequestsPerMinute?: number; automaticPerMinute?: number; failedLastMinute: number; errorRate5m: number; avgMs: number; p95Ms: number; samples: number };
  statusCodes: { code: number; count: number }[];
  endpoints: { method: string; path: string; count: number; automatic?: number; failed: number; avgMs: number; lastAt: string }[];
  active: { users: number; devices: number; windowMinutes: number; lastActivityAt: string | null };
  series: Point[];
  activity: Evt[];
  recentErrors: Evt[];
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const statusTone = (s: number) => (s >= 500 ? 'bg-rose text-danger-ink' : s >= 400 ? 'bg-butter text-warn-ink' : 'bg-pistachio text-ok-ink');

function Bars({ data, pick, pick2, label }: { data: Point[]; pick: (p: Point) => number; pick2?: (p: Point) => number; label: string }) {
  const max = Math.max(1, ...data.map((p) => Math.max(pick(p), pick2 ? pick2(p) : 0)));
  const w = 100 / data.length;
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-36 w-full" role="img" aria-label={label}>
      {data.map((p, i) => {
        const h = (pick(p) / max) * 38;
        const h2 = pick2 ? (pick2(p) / max) * 38 : 0;
        return (
          <g key={p.t}>
            <rect x={i * w + w * 0.15} y={40 - h} width={w * 0.7} height={h} rx="0.6" className="fill-powder" />
            {pick2 && h2 > 0 && <rect x={i * w + w * 0.15} y={40 - h2} width={w * 0.7} height={h2} rx="0.6" className="fill-danger-ink" />}
          </g>
        );
      })}
    </svg>
  );
}

function Line({ data, label }: { data: Point[]; label: string }) {
  const max = Math.max(1, ...data.map((p) => p.p95Ms));
  const pts = (f: (p: Point) => number) => data.map((p, i) => `${(i / (data.length - 1)) * 100},${40 - (f(p) / max) * 37}`).join(' ');
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-36 w-full" role="img" aria-label={label}>
      <polyline points={pts((p) => p.p95Ms)} fill="none" className="stroke-apricot" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      <polyline points={pts((p) => p.avgMs)} fill="none" className="stroke-ink" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Stat({ icon, label, value, sub, tone = 'bg-surface' }: { icon: React.ReactNode; label: string; value: string | number; sub?: string; tone?: string }) {
  return (
    <Card className={cn('p-4', tone)}>
      <p className="label-caps flex items-center gap-2 text-ink-muted">
        {icon}
        {label}
      </p>
      <p className="mt-2 font-display text-4xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="mt-1 text-xs text-ink-muted">{sub}</p>}
    </Card>
  );
}

function isMfaError(e: unknown) {
  return e instanceof ApiError && e.status === 403 && /multi-factor|aal2/i.test(e.message);
}

function connectionReason(e: unknown) {
  if (!e) return 'Not connected';
  if (!(e instanceof ApiError)) return `Unexpected error: ${(e as Error).message}`;
  if (e.status === 401) return 'Not signed in or session expired. Sign in again as an admin.';
  if (e.status === 403) return 'Admin role required.';
  if (e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504) return 'Cannot reach the ResQLink API server. Check that the backend is running on port 4000.';
  if (e.status === 404) return 'The connected API server has no metrics endpoint. Restart the backend so it runs the latest version.';
  return `Error ${e.status}: ${e.message}`;
}

export default function ObservabilityPage() {
  useEffect(() => {
    document.title = 'Observability · ResQLink';
  }, []);
  const [mfaNeeded, setMfaNeeded] = useState(false);
  const q = useQuery({
    queryKey: ['observability'],
    queryFn: () => http<Metrics>('/admin/metrics'),
    enabled: !mfaNeeded,
    refetchInterval: mfaNeeded ? false : 2500,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const m = q.data;
  useEffect(() => {
    if (isMfaError(q.error)) setMfaNeeded(true);
  }, [q.error]);
  const live = Boolean(m) && !q.isError && !mfaNeeded;
  const reason = mfaNeeded ? 'Two-factor verification required' : connectionReason(q.error);

  return (
    <div className="wrap pb-16">
      <Link to="/admin" className="inline-flex items-center gap-1.5 pt-6 text-sm font-bold hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Admin
      </Link>
      <PageHeader
        label="Observability"
        title={
          <>
            ResQLink, <em className="italic-accent">live</em>
          </>
        }
        lead="Real API traffic, errors, latency and activity measured on the server. Updates every 2.5 seconds; the dashboard's own polling is not counted."
        actions={
          <span className={cn('inline-flex min-h-8 items-center gap-2 rounded-full border-2 px-3 py-1 text-xs font-extrabold', live ? 'border-ok-ink bg-pistachio text-ok-ink' : 'border-warn-ink bg-butter text-warn-ink')} role="status">
            <span className={cn('size-2 shrink-0 rounded-full', live ? 'animate-pulse bg-ok-ink' : 'bg-warn-ink')} />
            {live ? `Monitoring active · updated ${time(new Date(q.dataUpdatedAt).toISOString())}` : q.isPending && !mfaNeeded ? 'Connecting…' : reason}
          </span>
        }
      />
      <MfaPanel
        onVerified={() => {
          setMfaNeeded(false);
          void q.refetch();
        }}
      />
      {mfaNeeded && !m ? null : q.isPending ? (
        <div className="grid gap-4 md:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : q.isError && !m ? (
        <ErrorState error={new Error(reason)} onRetry={() => q.refetch()} />
      ) : m ? (
        <>
          <p className="mb-4 text-xs text-ink-muted">
            Collecting since {new Date(m.monitoring.startedAt).toLocaleString()} ({m.monitoring.storage}).{q.isError ? ' Last refresh failed; showing the previous reading.' : ''}
          </p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat icon={<Activity className="size-4" aria-hidden />} label="Requests" value={m.totals.requests} sub={`${m.totals.user ?? m.totals.requests} by users · ${m.totals.automatic ?? 0} auto-refresh · ${m.window.userRequestsPerMinute ?? m.window.requestsPerMinute} + ${m.window.automaticPerMinute ?? 0} last min`} tone="bg-powder/50" />
            <Stat icon={<AlertTriangle className="size-4" aria-hidden />} label="Failed" value={m.totals.failed} sub={`${m.totals.errorRate}% error rate · ${m.window.errorRate5m}% last 5 min`} tone="bg-rose/50" />
            <Stat icon={<Timer className="size-4" aria-hidden />} label="Latency" value={`${m.window.avgMs} ms`} sub={`p95 ${m.window.p95Ms} ms · ${m.window.samples} samples, last 5 min`} tone="bg-butter/60" />
            <Stat icon={<Users className="size-4" aria-hidden />} label="Active users" value={m.active.users} sub={`${m.active.devices} devices · last ${m.active.windowMinutes} min`} tone="bg-pistachio/50" />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <Card className="p-4">
              <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Traffic (20 s buckets, last 10 min)</h2>
              <Bars data={m.series} pick={(p) => p.requests} pick2={(p) => p.errors} label="Requests and errors over time" />
              <p className="text-xs text-ink-muted">
                <span className="mr-1 inline-block size-2 rounded-sm bg-powder" />requests <span className="mr-1 ml-3 inline-block size-2 rounded-sm bg-danger-ink" />errors
              </p>
            </Card>
            <Card className="p-4">
              <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Latency trend</h2>
              <Line data={m.series} label="Average and p95 latency over time" />
              <p className="text-xs text-ink-muted">
                <span className="mr-1 inline-block h-0.5 w-3 bg-ink align-middle" />average <span className="mr-1 ml-3 inline-block h-0.5 w-3 bg-apricot align-middle" />p95
              </p>
            </Card>
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
            <Card className="overflow-hidden">
              <h2 className="border-b border-line p-4 font-sans text-sm font-extrabold tracking-wider uppercase">Live activity</h2>
              {m.activity.length === 0 ? (
                <p className="p-4 text-sm text-ink-muted">No activity yet.</p>
              ) : (
                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-surface text-xs text-ink-muted">
                      <tr>
                        <th className="p-2 pl-4">Time</th>
                        <th className="p-2">Event</th>
                        <th className="p-2">Role</th>
                        <th className="p-2">Status</th>
                        <th className="p-2 pr-4 text-right">ms</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.activity.map((e, i) => (
                        <tr key={`${e.at}-${i}`} className="border-t border-line">
                          <td className="p-2 pl-4 whitespace-nowrap tabular-nums">{time(e.at)}</td>
                          <td className="p-2">
                            <span className="font-semibold">{e.label}</span>
                            <span className="block font-mono text-[11px] text-ink-muted">
                              {e.method} {e.path}
                            </span>
                          </td>
                          <td className="p-2 capitalize">{e.role}</td>
                          <td className="p-2">
                            <span className={cn('rounded-full px-2 py-0.5 text-xs font-bold', statusTone(e.status))}>{e.status}</span>
                          </td>
                          <td className="p-2 pr-4 text-right tabular-nums">{e.ms}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <div className="space-y-5">
              <Card className="p-4">
                <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Status codes</h2>
                {m.statusCodes.length === 0 ? (
                  <p className="mt-2 text-sm text-ink-muted">No requests yet.</p>
                ) : (
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {m.statusCodes.map((s) => (
                      <li key={s.code} className={cn('rounded-full px-3 py-1 text-sm font-bold tabular-nums', statusTone(s.code))}>
                        {s.code} · {s.count}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card className="overflow-hidden">
                <h2 className="border-b border-line p-4 font-sans text-sm font-extrabold tracking-wider uppercase">Recent errors</h2>
                {m.recentErrors.length === 0 ? (
                  <p className="p-4 text-sm text-ink-muted">No failed requests.</p>
                ) : (
                  <ul className="max-h-64 divide-y divide-line overflow-auto text-sm">
                    {m.recentErrors.map((e, i) => (
                      <li key={`${e.at}-${i}`} className="flex items-center gap-2 px-4 py-2">
                        <span className={cn('rounded-full px-2 py-0.5 text-xs font-bold', statusTone(e.status))}>{e.status}</span>
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">
                          {e.method} {e.path}
                        </span>
                        <span className="text-xs text-ink-muted tabular-nums">{time(e.at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card className="p-4">
                <h2 className="flex items-center gap-2 font-sans text-sm font-extrabold tracking-wider uppercase">
                  <Gauge className="size-4" aria-hidden /> Last activity
                </h2>
                <p className="mt-2 text-sm">{m.active.lastActivityAt ? new Date(m.active.lastActivityAt).toLocaleString() : 'No activity yet.'}</p>
              </Card>
            </div>
          </div>

          <Card className="mt-5 overflow-hidden">
            <h2 className="border-b border-line p-4 font-sans text-sm font-extrabold tracking-wider uppercase">Endpoints</h2>
            {m.endpoints.length === 0 ? (
              <p className="p-4 text-sm text-ink-muted">No requests yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-ink-muted">
                    <tr>
                      <th className="p-2 pl-4">Endpoint</th>
                      <th className="p-2 text-right">Requests</th>
                      <th className="p-2 text-right">Failed</th>
                      <th className="p-2 text-right">Avg ms</th>
                      <th className="p-2 pr-4">Last</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.endpoints.map((e) => (
                      <tr key={`${e.method} ${e.path}`} className="border-t border-line">
                        <td className="p-2 pl-4 font-mono text-xs">
                          {e.method} {e.path}
                        </td>
                        <td className="p-2 text-right tabular-nums">
                          {e.count}
                          {e.automatic ? <span className="block text-xs text-ink-muted">{e.automatic} auto</span> : null}
                        </td>
                        <td className={cn('p-2 text-right tabular-nums', e.failed > 0 && 'font-bold text-danger-ink')}>{e.failed}</td>
                        <td className="p-2 text-right tabular-nums">{e.avgMs}</td>
                        <td className="p-2 pr-4 whitespace-nowrap tabular-nums">{time(e.lastAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
