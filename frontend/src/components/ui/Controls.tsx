import type { ReactNode } from 'react';
import * as Switch from '@radix-ui/react-switch';
import { motion } from 'motion/react';
import { Check, X } from 'lucide-react';
import { cn } from '@/lib/cn';

/** Filter chip (toggle button). */
export function Chip({
  selected,
  onClick,
  children,
  icon,
  count,
  className,
}: {
  selected?: boolean;
  onClick?: () => void;
  children: ReactNode;
  icon?: ReactNode;
  count?: number;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-bold transition-all duration-150',
        selected ? 'border-ink bg-ink text-bg' : 'border-ink/25 bg-surface text-ink hover:border-ink',
        className,
      )}
    >
      {selected ? <Check className="size-3.5" aria-hidden /> : icon}
      {children}
      {count !== undefined && <span className={cn('rounded-full px-1.5 text-xs', selected ? 'bg-bg/20' : 'bg-ink/8')}>{count}</span>}
    </button>
  );
}

export function ClearChip({ onClick, children = 'Clear filters' }: { onClick: () => void; children?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-bold text-ink-muted underline-offset-2 hover:text-ink hover:underline">
      <X className="size-3.5" aria-hidden />
      {children}
    </button>
  );
}

/** Segmented control with an animated thumb. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
  size = 'md',
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; icon?: ReactNode }[];
  label: string;
  className?: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex rounded-full border-2 border-ink bg-surface p-1', className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cn('relative inline-flex items-center gap-1.5 rounded-full font-bold transition-colors', size === 'sm' ? 'h-9 px-3 text-xs' : 'h-10 px-4 text-sm', active ? 'text-bg' : 'text-ink hover:bg-ink/6')}
          >
            {active && <motion.span layoutId={`seg-${label}`} className="absolute inset-0 rounded-full bg-ink" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {o.icon}
              {o.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Tiny bone glyph used on the switch's "on" tag. */
function Bone({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 12" className={className} aria-hidden>
      <path fill="currentColor" d="M4 2.2a2.2 2.2 0 0 1 3.9-1.3l.4.6h7.4l.4-.6A2.2 2.2 0 1 1 20 3.3a2.2 2.2 0 1 1-3.9 4.6l-.4-.6H8.3l-.4.6A2.2 2.2 0 1 1 4 6.6a2.2 2.2 0 0 1 0-4.4Z" />
    </svg>
  );
}

/**
 * The ResQLink switch: a soft collar with a round tag that slides along it.
 * OFF: outlined collar with a stitched line, white tag with an empty ring.
 * ON: charcoal collar, apricot tag carrying a tiny bone. Position, colour AND glyph all change,
 * so the state never relies on colour alone. 44px hit area, Radix handles keyboard + ARIA.
 */
export const switchRootClass =
  "group/sw relative inline-flex h-8 w-[3.6rem] shrink-0 items-center rounded-full border-2 border-ink bg-surface transition-colors duration-200 after:absolute after:-inset-[7px] after:content-[''] data-[state=checked]:bg-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-50";

export function SwitchTag() {
  return (
    <>
      {/* collar stitching, visible when off */}
      <span className="pointer-events-none absolute inset-x-2.5 top-1/2 border-t-2 border-dashed border-ink/20 transition-opacity group-data-[state=checked]/sw:opacity-0" aria-hidden />
      <Switch.Thumb className="relative z-10 grid size-6 translate-x-[2px] place-items-center rounded-full border-2 border-ink bg-surface shadow-[0_1px_0_0_var(--color-ink)] transition-[transform,background-color] duration-200 ease-[var(--ease-out-soft)] data-[state=checked]:translate-x-[26px] data-[state=checked]:bg-apricot">
        <span className="size-2 rounded-full border-2 border-ink/45 group-data-[state=checked]/sw:hidden" aria-hidden />
        <Bone className="hidden w-3.5 text-ink group-data-[state=checked]/sw:block" />
      </Switch.Thumb>
    </>
  );
}

/** Accessible labelled switch (Radix) with the collar-tag design. */
export function Toggle({
  checked,
  onCheckedChange,
  label,
  description,
  id,
  swatch,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  id: string;
  swatch?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <label htmlFor={id} className="flex min-w-0 cursor-pointer items-center gap-2.5">
        {swatch}
        <span className="min-w-0">
          <span className="block text-sm font-bold">{label}</span>
          {description && <span className="block text-xs text-ink-muted">{description}</span>}
        </span>
      </label>
      <Switch.Root id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} className={switchRootClass}>
        <SwitchTag />
      </Switch.Root>
    </div>
  );
}

/** Large selectable cards used for single-choice questions (report wizard). */
export function RadioCards<T extends string>({
  name,
  value,
  onChange,
  options,
  columns = 2,
  labelledBy,
}: {
  name: string;
  value: T | undefined;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; hint?: ReactNode; icon?: ReactNode }[];
  columns?: 2 | 3;
  labelledBy?: string;
}) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className={cn('grid grid-cols-1 gap-3', columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <label
            key={o.value}
            className={cn(
              'group relative flex cursor-pointer items-start gap-3 rounded-[18px] border-2 p-4 transition-all duration-150 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink',
              active ? 'border-ink bg-peach shadow-[var(--shadow-pop)]' : 'border-ink/20 bg-surface hover:-translate-y-0.5 hover:border-ink',
            )}
          >
            <input type="radio" name={name} value={o.value} checked={active} onChange={() => onChange(o.value)} className="sr-only" />
            {o.icon && <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl border-2 border-ink transition-colors', active ? 'bg-apricot' : 'bg-bg group-hover:bg-butter')}>{o.icon}</span>}
            <span className="min-w-0">
              <span className="block font-bold">{o.label}</span>
              {o.hint && <span className="mt-0.5 block text-sm text-ink-muted">{o.hint}</span>}
            </span>
            {active && <Check className="absolute top-3 right-3 size-4" aria-hidden />}
          </label>
        );
      })}
    </div>
  );
}
