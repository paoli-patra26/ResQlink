import { motion } from 'motion/react';
import { cn } from '@/lib/cn';
import { PawOutline, PawPrint } from './paws';

/** Paw-shaped step milestones, always paired with "Step n of N" in words. */
export function PawProgress({ steps, current, onJump }: { steps: string[]; current: number; onJump?: (i: number) => void }) {
  return (
    <nav aria-label="Report progress">
      <p className="label-caps text-ink-muted" aria-live="polite">
        Step {current + 1} of {steps.length} · <span className="text-ink">{steps[current]}</span>
      </p>
      <ol className="mt-3 flex items-center">
        {steps.map((s, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li key={s} className="flex flex-1 items-center last:flex-none">
              <button
                type="button"
                disabled={!onJump || i > current}
                onClick={() => onJump?.(i)}
                aria-current={active ? 'step' : undefined}
                aria-label={`${s}${done ? ' (done)' : active ? ' (current)' : ''}`}
                className={cn('relative grid size-10 shrink-0 place-items-center rounded-full border-2 transition-colors', done ? 'border-ink bg-ink text-apricot' : active ? 'border-ink bg-apricot text-ink' : 'border-ink/25 bg-surface text-ink/30')}
              >
                {done || active ? <PawPrint className={cn('size-5', i % 2 ? 'rotate-12' : '-rotate-12')} /> : <PawOutline className="size-5" />}
              </button>
              {i < steps.length - 1 && (
                <span className="mx-1.5 h-1 flex-1 overflow-hidden rounded-full bg-ink/12" aria-hidden>
                  <motion.span className="block h-full bg-ink" initial={false} animate={{ width: done ? '100%' : '0%' }} transition={{ duration: 0.35 }} />
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
