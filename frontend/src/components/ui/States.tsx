import type { ReactNode } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { PawPrint } from '@/design/paws';
import { Button } from './Button';

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-xl bg-ink/8', className)} aria-hidden />;
}

export function CardSkeletons({ count = 6, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('grid gap-4 sm:grid-cols-2 lg:grid-cols-3', className)} role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
          <Skeleton className="aspect-[4/3] w-full" />
          <Skeleton className="mt-3 h-5 w-2/3" />
          <Skeleton className="mt-2 h-4 w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ title, body, action, className }: { title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('paw-pattern flex flex-col items-center rounded-[var(--radius-card)] border-2 border-dashed border-ink/20 px-6 py-12 text-center', className)}>
      <span className="grid size-14 place-items-center rounded-2xl border-2 border-ink bg-butter">
        <PawPrint className="size-7" />
      </span>
      <h3 className="mt-4 text-2xl font-semibold">{title}</h3>
      {body && <p className="mt-2 max-w-md text-ink-muted">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const msg = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <div role="alert" className={cn('flex flex-col items-center rounded-[var(--radius-card)] border-2 border-danger-ink/40 bg-rose/30 px-6 py-10 text-center', className)}>
      <WifiOff className="size-8 text-danger-ink" aria-hidden />
      <h3 className="mt-3 font-sans text-lg font-bold">We couldn't load this</h3>
      <p className="mt-1 max-w-md text-ink-muted">{msg}</p>
      {onRetry && (
        <Button variant="ghost" size="sm" className="mt-4" icon={<RefreshCw className="size-4" aria-hidden />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function ProgressBar({ value, max = 100, label, tone = 'apricot', className }: { value: number; max?: number; label: string; tone?: 'apricot' | 'pistachio' | 'butter'; className?: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const fill = { apricot: 'bg-apricot', pistachio: 'bg-pistachio', butter: 'bg-butter' }[tone];
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className={cn('h-3 overflow-hidden rounded-full border-2 border-ink bg-surface', className)}>
      <div className={cn('h-full rounded-full border-r-2 border-ink transition-[width] duration-1000 ease-[var(--ease-out-soft)]', fill)} style={{ width: `${pct}%` }} />
    </div>
  );
}
