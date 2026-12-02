import { cn } from '@/lib/cn';
import type { FacilityType } from '@/types/domain';
import { TYPE_META } from './meta';

/**
 * Stand-in for a facility with no photo: a soft panel tinted by facility type, a stitched
 * inner frame (the same dashed "collar stitch" as the site switch) and a framed line icon.
 * Decorative by default; pass `label` when it stands alone (e.g. on the detail page).
 */
export function FacilityPlaceholder({ type, className, label, size = 'md' }: { type: FacilityType; className?: string; label?: string; size?: 'md' | 'lg' }) {
  const { icon: Icon, tintSoft } = TYPE_META[type];
  return (
    <div className={cn('relative flex flex-col items-center justify-center overflow-hidden', tintSoft, className)} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span className="pointer-events-none absolute inset-3 rounded-[14px] border-2 border-dashed border-ink/20" />
      <span
        className={cn(
          'relative grid place-items-center rounded-2xl border-2 border-ink bg-surface text-ink shadow-[var(--shadow-pop)]',
          size === 'lg' ? 'size-24 rounded-[22px]' : 'size-16',
        )}
      >
        <Icon className={size === 'lg' ? 'size-11' : 'size-8'} strokeWidth={1.5} />
      </span>
      <span className={cn('label-caps relative text-ink-muted', size === 'lg' ? 'mt-5' : 'mt-3 text-[11px]')}>Photo coming soon</span>
    </div>
  );
}
