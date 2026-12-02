import { cn } from '@/lib/cn';

/** Filled paw mark (decorative). */
export function PawPrint({ className, title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-5', className)} fill="currentColor" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <ellipse cx="16" cy="21" rx="6.5" ry="5.6" />
      <ellipse cx="8.2" cy="13.6" rx="2.6" ry="3.4" transform="rotate(-18 8.2 13.6)" />
      <ellipse cx="12.8" cy="8.4" rx="2.6" ry="3.5" transform="rotate(-6 12.8 8.4)" />
      <ellipse cx="19.2" cy="8.4" rx="2.6" ry="3.5" transform="rotate(6 19.2 8.4)" />
      <ellipse cx="23.8" cy="13.6" rx="2.6" ry="3.4" transform="rotate(18 23.8 13.6)" />
    </svg>
  );
}

/** Outline paw used for empty / upcoming milestones. */
export function PawOutline({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-5', className)} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <ellipse cx="16" cy="21" rx="6.5" ry="5.6" />
      <ellipse cx="8.2" cy="13.6" rx="2.6" ry="3.4" transform="rotate(-18 8.2 13.6)" />
      <ellipse cx="12.8" cy="8.4" rx="2.6" ry="3.5" transform="rotate(-6 12.8 8.4)" />
      <ellipse cx="19.2" cy="8.4" rx="2.6" ry="3.5" transform="rotate(6 19.2 8.4)" />
      <ellipse cx="23.8" cy="13.6" rx="2.6" ry="3.4" transform="rotate(18 23.8 13.6)" />
    </svg>
  );
}

/** Section divider: hairline with a tiny paw trail. */
export function PawDivider({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-3 text-ink/30', className)} aria-hidden>
      <span className="h-px flex-1 bg-current" />
      <PawPrint className="size-3 -rotate-12" />
      <PawPrint className="size-3.5 translate-y-1 rotate-6 text-apricot" />
      <PawPrint className="size-3 -rotate-12" />
      <span className="h-px flex-1 bg-current" />
    </div>
  );
}

/** Brand mark + wordmark. */
export function Logo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span className="grid size-9 place-items-center rounded-xl bg-ink text-apricot shadow-[2px_2px_0_0_var(--color-pop)]">
        <PawPrint className="size-5" />
      </span>
      {!compact && (
        <span className="font-display text-[22px] leading-none font-semibold tracking-tight">
          ResQ<em className="italic-accent font-medium">Link</em>
        </span>
      )}
    </span>
  );
}
