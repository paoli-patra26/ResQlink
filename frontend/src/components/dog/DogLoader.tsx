import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';

/** Line-art sitting dog with a wagging tail. Decorative: always paired with text. */
export function SittingDog({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 56h48" className="opacity-30" />
      <path d="M30 22c-1-6-6-10-11-9-4 1-7 5-6 8l-4 2c-1 1 0 3 2 3h6" />
      <path d="M24 13c4-2 8 1 7 6-.5 2-2 3-3 3" />
      <path d="M28 24c-3 6-4 14-2 22 1 4 4 6 8 6h12c3 0 4-3 2-5-3-3-4-8-6-12-2-5-7-8-12-9" />
      <path d="M26 46v6h5" />
      <circle cx="19" cy="17" r="1.2" fill="currentColor" stroke="none" />
      <g className="rq-tail" style={{ transformOrigin: '46px 47px' }}>
        <path d="M46 47c4-1 7-5 7-10" />
      </g>
    </svg>
  );
}

/**
 * Route loading state. Waits 200 ms before showing anything, so fast page loads never flash a
 * loader; never delays content (it is only shown while code is actually loading).
 */
export function DogLoader({ label = 'Fetching help for little paws…', className, delay = 200 }: { label?: string; className?: string; delay?: number }) {
  const [show, setShow] = useState(delay === 0);
  useEffect(() => {
    const t = window.setTimeout(() => setShow(true), delay);
    return () => window.clearTimeout(t);
  }, [delay]);
  return (
    <div role="status" aria-live="polite" className={cn('grid min-h-[50vh] place-items-center px-4', className)}>
      {show && (
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="grid size-20 place-items-center rounded-full border-2 border-ink bg-peach">
            <SittingDog className="size-14 text-ink" />
          </span>
          <p className="text-sm font-bold text-ink-muted">{label}</p>
        </div>
      )}
    </div>
  );
}
