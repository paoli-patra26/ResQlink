/**
 * Small building blocks shared by the community, lost & found, adoption,
 * facilities, rescuers and support pages. Kept inside the feature folders on
 * purpose: these are page-level patterns, not design-system primitives.
 */
import { useDebugValue, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, LogIn, Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Chip } from '@/components/ui/Controls';
import { ButtonLink } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/States';
import { LOCALITIES } from '@/data/localities';
import type { GeoPoint } from '@/types/domain';

/** Horizontal chip row: scrolls sideways on phones, wraps on larger screens. */
export function ChipRow({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3', className)}>
      <span className="label-caps shrink-0 text-ink-muted sm:w-28" id={`chiprow-${slug(label)}`}>
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={`chiprow-${slug(label)}`}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
    </div>
  );
}

/** Chip with a 44px touch target. */
export function FilterChip(props: Parameters<typeof Chip>[0]) {
  return <Chip {...props} className={cn('h-11', props.className)} />;
}

export function SearchInput({ id, label, value, onChange, placeholder, className }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-12 w-full rounded-[var(--radius-input)] border-2 border-ink/70 bg-surface pr-3.5 pl-10 text-[16px] text-ink placeholder:text-ink-muted/70 transition-colors hover:border-ink focus:border-ink focus:outline-none focus-visible:outline-3 focus-visible:outline-offset-2"
      />
    </div>
  );
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex min-h-11 items-center gap-1.5 rounded-full pr-3 text-sm font-bold text-ink-muted hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden />
      {children}
    </Link>
  );
}

export function ResultCount({ count, noun, plural }: { count: number; noun: string; plural?: string }) {
  return (
    <p className="text-sm font-semibold text-ink-muted" aria-live="polite">
      {count} {count === 1 ? noun : (plural ?? `${noun}s`)}
    </p>
  );
}

/** Shown in place of a form when a signed-in account is required. */
export function SignInPrompt({ title, body, className }: { title: string; body: string; className?: string }) {
  return (
    <div className={cn('flex flex-col items-start gap-3 rounded-[var(--radius-card)] border-2 border-ink bg-butter/60 p-5', className)}>
      <LogIn className="size-6" aria-hidden />
      <div>
        <p className="font-display text-xl font-semibold">{title}</p>
        <p className="mt-1 text-sm text-ink-muted">{body}</p>
      </div>
      <ButtonLink to="/signin" size="sm" icon={<LogIn className="size-4" aria-hidden />}>
        Sign in to continue
      </ButtonLink>
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div className="wrap py-8" role="status" aria-label="Loading">
      <Skeleton className="h-4 w-28" />
      <div className="mt-6 grid gap-8 lg:grid-cols-[1.1fr_1fr]">
        <Skeleton className="aspect-[4/3] w-full rounded-[var(--radius-card)]" />
        <div>
          <Skeleton className="h-10 w-3/4" />
          <Skeleton className="mt-4 h-4 w-1/2" />
          <Skeleton className="mt-8 h-24 w-full" />
          <Skeleton className="mt-4 h-24 w-full" />
        </div>
      </div>
    </div>
  );
}

/** A definition-list row used on detail pages. Missing values read "Not provided". */
export function Fact({ label, value }: { label: string; value?: ReactNode }) {
  const empty = value === undefined || value === null || value === '';
  return (
    <div className="flex flex-col gap-0.5 border-b border-line py-3 last:border-b-0">
      <dt className="label-caps text-ink-muted">{label}</dt>
      <dd className={cn('font-semibold', empty && 'font-medium text-ink-muted italic')}>{empty ? 'Not provided' : value}</dd>
    </div>
  );
}

/** Approximate locality centre as a GeoPoint (used when creating posts/listings). */
export function localityPoint(name: string): GeoPoint | undefined {
  const l = LOCALITIES.find((x) => x.name === name);
  return l ? { lat: l.lat, lng: l.lng, locality: l.name, approximate: true } : undefined;
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/**
 * The demo store mutates records in place, so after a mutation + refetch React
 * Query's structural sharing returns the same `data` reference and a component
 * that only reads `data` is not re-rendered. Reading `dataUpdatedAt` subscribes
 * the component to every successful refetch.
 */
export function useRefetchAware<Q extends { dataUpdatedAt: number }>(q: Q): Q {
  useDebugValue(q.dataUpdatedAt);
  return q;
}
