import * as Switch from '@radix-ui/react-switch';
import { Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/cn';
import { switchRootClass } from '@/components/ui/Controls';
import { useTheme } from './ThemeProvider';

/** Light/dark switch in the collar-tag style. The tag carries a sun or a moon so the state is never colour-only. */
export function ThemeToggle({ className, showLabel = false }: { className?: string; showLabel?: boolean }) {
  const { theme, toggle, busy } = useTheme();
  const dark = theme === 'dark';
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {showLabel && (
        <label htmlFor="theme-switch" className="cursor-pointer text-sm font-bold">
          Dark theme
        </label>
      )}
      <Switch.Root
        id="theme-switch"
        checked={dark}
        onCheckedChange={() => toggle()}
        aria-label={showLabel ? undefined : 'Dark theme'}
        aria-disabled={busy || undefined}
        title={dark ? 'Switch to light theme' : 'Switch to dark theme'}
        className={cn(switchRootClass, 'bg-butter')}
      >
        <Sun className="pointer-events-none absolute right-1.5 size-3.5 text-ink/50 transition-opacity group-data-[state=checked]/sw:opacity-0" aria-hidden />
        <Moon className="pointer-events-none absolute left-1.5 size-3.5 text-bg/70 opacity-0 transition-opacity group-data-[state=checked]/sw:opacity-100" aria-hidden />
        <Switch.Thumb className="relative z-10 grid size-6 translate-x-[2px] place-items-center rounded-full border-2 border-ink bg-surface shadow-[0_1px_0_0_var(--color-ink)] transition-[transform,background-color] duration-200 ease-[var(--ease-out-soft)] data-[state=checked]:translate-x-[26px] data-[state=checked]:bg-apricot">
          {dark ? <Moon className="size-3.5" aria-hidden /> : <Sun className="size-3.5" aria-hidden />}
        </Switch.Thumb>
      </Switch.Root>
    </span>
  );
}
