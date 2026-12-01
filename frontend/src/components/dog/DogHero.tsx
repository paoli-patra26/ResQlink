import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useReducedMotion } from 'motion/react';
import { cn } from '@/lib/cn';
import { DOG, hasWebGL, useDogModelAvailable } from './dogAsset';

const DogModel = lazy(() => import('./DogModel'));

/**
 * The photo substitute: the real dog in an arched frame with a slow breath and a gentle
 * parallax toward the pointer. Used until a GLB exists, on devices without WebGL, and under reduced motion.
 */
export function DogPortrait({ className, labelled = true }: { className?: string; labelled?: boolean }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (reduce || e.pointerType !== 'mouse' || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty('--px', `${((e.clientX - r.left) / r.width - 0.5) * 2}`);
    ref.current.style.setProperty('--py', `${((e.clientY - r.top) / r.height - 0.5) * 2}`);
  };
  const p = DOG.photos.portrait;
  return (
    <div
      ref={ref}
      onPointerMove={onMove}
      onPointerLeave={() => {
        ref.current?.style.setProperty('--px', '0');
        ref.current?.style.setProperty('--py', '0');
      }}
      className={cn('relative mx-auto aspect-[4/5] w-full max-w-[440px]', className)}
    >
      {/* soft coat-toned halo behind the arch */}
      <div className="absolute inset-[6%_-4%_10%_8%] rounded-[48px] rounded-tl-[180px] bg-butter" aria-hidden />
      <div className="absolute -right-2 bottom-[14%] size-[26%] rounded-full bg-rose" aria-hidden />
      <div className="relative h-full overflow-hidden rounded-[40px] rounded-tl-[160px] border-2 border-ink bg-peach shadow-[var(--shadow-pop-lg)]">
        <div className="h-full w-full" style={{ animation: reduce ? undefined : 'rq-breathe 4.6s ease-in-out infinite', transformOrigin: '60% 80%' }}>
          <img
            src={p.src}
            alt={p.alt}
            width={960}
            height={1280}
            fetchPriority="high"
            className="h-full w-full object-cover transition-transform duration-500 ease-[var(--ease-out-soft)]"
            style={{ objectPosition: p.focus, transform: 'scale(1.06) translate3d(calc(var(--px, 0) * -8px), calc(var(--py, 0) * -6px), 0)' }}
          />
        </div>
      </div>
      {/* collar tag */}
      <span className="absolute bottom-[7%] -left-3 inline-flex -rotate-6 items-center gap-2 rounded-full border-2 border-ink bg-surface py-1.5 pr-3.5 pl-1.5 text-xs font-extrabold tracking-wide uppercase shadow-[var(--shadow-soft)]" aria-hidden>
        <span className="grid size-6 place-items-center rounded-full border-2 border-ink bg-apricot">
          <span className="size-1.5 rounded-full bg-ink" />
        </span>
        Rescued · safe · loved
      </span>
      {labelled && (
        <span className="absolute right-3 bottom-3 rounded-full bg-surface/90 px-2.5 py-1 text-[11px] font-bold text-ink-muted backdrop-blur" title="A 3D model of this dog is in progress. Until then we show the reference photo.">
          Photo preview · 3D dog coming
        </span>
      )}
    </div>
  );
}

/** Hero dog: the interactive 3D model when a model file is configured and the device can show it, otherwise the portrait. */
export function DogHero({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  const available = useDogModelAvailable();
  const [canGL, setCanGL] = useState(false);
  useEffect(() => setCanGL(hasWebGL()), []);
  const use3D = available === true && canGL && !reduce;

  if (!use3D) return <DogPortrait className={className} />;
  return (
    <div className={cn('relative mx-auto aspect-[4/5] w-full max-w-[460px]', className)}>
      <div className="absolute inset-[10%_4%_4%] rounded-[48px] rounded-tl-[180px] bg-butter" aria-hidden />
      <Suspense fallback={<DogPortrait labelled={false} className="absolute inset-0" />}>
        <DogModel className="absolute! inset-0" action="idle" follow />
      </Suspense>
      <span className="sr-only">A friendly golden-tan dog, our rescue mascot, looking around.</span>
    </div>
  );
}
