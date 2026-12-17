import type { ReactNode } from 'react';
import { FlaskConical, ShieldCheck, MapPinned } from 'lucide-react';
import { cn } from '@/lib/cn';
import { env } from '@/config/env';
import { INCIDENT_STATUS, SEVERITY, TONE_CLASSES, type Tone } from '@/config/status';
import type { IncidentStatus, Severity } from '@/types/domain';
import type { Source } from '@/services/source';

export function Badge({ tone = 'neutral', children, className, icon }: { tone?: Tone; children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <span className={cn('inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-bold whitespace-nowrap', TONE_CLASSES[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function StatusBadge({ status, className }: { status: IncidentStatus; className?: string }) {
  const s = INCIDENT_STATUS[status];
  return (
    <Badge tone={s.tone} className={className}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {s.label}
    </Badge>
  );
}

const SEV_BARS: Record<Severity, number> = { low: 1, moderate: 2, high: 3, critical: 4, unclear: 0 };

export function SeverityBadge({ severity, className, pending }: { severity?: Severity; className?: string; pending?: boolean }) {
  if (!severity) return <Badge className={className}>Not assessed</Badge>;
  const s = SEVERITY[severity];
  return (
    <Badge tone={s.tone} className={cn(severity === 'critical' && 'ring-2 ring-danger-ink/40', className)}>
      <span className="flex items-end gap-px" aria-hidden>
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={cn('w-[3px] rounded-sm bg-current', n <= SEV_BARS[severity] ? 'opacity-100' : 'opacity-25')} style={{ height: 3 + n * 2 }} />
        ))}
      </span>
      {s.label}
      {pending && <span className="font-medium opacity-80">· unreviewed</span>}
    </Badge>
  );
}

/** Shown on anything rendered from demo data. Never hide this for mock data. */
export function DemoBadge({ source, className }: { source?: Source; className?: string }) {
  if (source === 'mixed')
    return (
      <span
        className={cn('inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-ink/50 bg-surface px-2 text-[11px] font-bold tracking-wide text-ink-muted uppercase', className)}
        title="Real ResQLink records plus demo examples (each demo record is marked)"
      >
        <FlaskConical className="size-3" aria-hidden />
        Real + demo
      </span>
    );
  if (source !== 'mock') return null;
  return (
    <span
      className={cn('inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-ink/50 bg-surface px-2 text-[11px] font-bold tracking-wide text-ink-muted uppercase', className)}
      title="This is demo data, not live ResQLink data"
    >
      <FlaskConical className="size-3" aria-hidden />
      Demo data
    </span>
  );
}

export function VerifiedBadge({ verified, className }: { verified: boolean; className?: string }) {
  return verified ? (
    <Badge tone="ok" className={className} icon={<ShieldCheck className="size-3.5" aria-hidden />}>
      Verified
    </Badge>
  ) : (
    <Badge className={className}>Unverified</Badge>
  );
}

export function ApproxBadge({ approximate, className }: { approximate: boolean; className?: string }) {
  if (!approximate) return null;
  return (
    <Badge tone="peach" className={className} icon={<MapPinned className="size-3.5" aria-hidden />}>
      Approximate area
    </Badge>
  );
}

/** Per-record marker: shown on retained demo records when real and demo data are mixed. */
export function OriginTag({ origin, className }: { origin?: 'supabase' | 'demo'; className?: string }) {
  if (origin !== 'demo' || !env.apiBaseUrl) return null;
  return (
    <span className={cn('inline-flex h-5 items-center gap-1 rounded-full border border-dashed border-ink/50 bg-surface px-1.5 text-[10px] font-bold tracking-wide text-ink-muted uppercase', className)} title="Demo example: not a real report">
      <FlaskConical className="size-3" aria-hidden />
      Demo example
    </span>
  );
}
