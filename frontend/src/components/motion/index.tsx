import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { Pause, Play } from 'lucide-react';
import { cn } from '@/lib/cn';
import { PawPrint } from '@/design/paws';

const EASE = [0.2, 0.8, 0.2, 1] as const;

/**
 * Reveal-once on scroll. Only for Home and browse grids (never on map, report,
 * case, console or admin). Content is visible immediately under reduced motion.
 */
export function Reveal({ children, delay = 0, className, as = 'div' }: { children: ReactNode; delay?: number; className?: string; as?: 'div' | 'section' | 'li' }) {
  const reduce = useReducedMotion();
  const M = motion[as];
  if (reduce) return <M className={className}>{children}</M>;
  return (
    <M className={className} initial={{ opacity: 0, y: 18 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '0px 0px -10% 0px' }} transition={{ duration: 0.52, ease: EASE, delay }}>
      {children}
    </M>
  );
}

/** Staggered grid: children reveal 60ms apart, once. */
export function StaggerGrid({ children, className }: { children: ReactNode[]; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} initial="hidden" whileInView="show" viewport={{ once: true, margin: '0px 0px -8% 0px' }} variants={{ hidden: {}, show: { transition: { staggerChildren: 0.06 } } }}>
      {children.map((c, i) => (
        <motion.div key={i} className="h-full" variants={{ hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE } } }}>
          {c}
        </motion.div>
      ))}
    </motion.div>
  );
}

function useFinePointer() {
  const [fine, setFine] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    setFine(mq.matches);
    const on = () => setFine(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return fine;
}

/**
 * Magnetic card: leans ≤6px toward the cursor, ≤2° tilt, desktop fine pointer only.
 * Touch devices get a 0.98 press-scale instead.
 */
export function MagneticCard({ children, className, strength = 6 }: { children: ReactNode; className?: string; strength?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const fine = useFinePointer();
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, { stiffness: 220, damping: 20, mass: 0.4 });
  const sy = useSpring(my, { stiffness: 220, damping: 20, mass: 0.4 });
  const x = useTransform(sx, (v) => v * strength);
  const y = useTransform(sy, (v) => v * strength);
  const rotateY = useTransform(sx, (v) => v * 2);
  const rotateX = useTransform(sy, (v) => v * -2);

  if (reduce || !fine) {
    return <motion.div className={cn('h-full', className)} whileTap={reduce ? undefined : { scale: 0.98 }}>{children}</motion.div>;
  }
  return (
    <motion.div
      ref={ref}
      className={cn('h-full [transform-style:preserve-3d]', className)}
      style={{ x, y, rotateX, rotateY, transformPerspective: 900 }}
      onPointerMove={(e) => {
        const r = ref.current!.getBoundingClientRect();
        mx.set(((e.clientX - r.left) / r.width - 0.5) * 2);
        my.set(((e.clientY - r.top) / r.height - 0.5) * 2);
      }}
      onPointerLeave={() => {
        mx.set(0);
        my.set(0);
      }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Seamless marquee strip. Pauses on hover/focus, has a visible pause button (WCAG 2.2.2),
 * and stops under reduced motion. Screen readers get one readable copy.
 */
export function Marquee({
  words,
  duration = 40,
  reverse,
  variant = 'butter',
  size = 'lg',
  className,
}: {
  words: string[];
  duration?: number;
  reverse?: boolean;
  variant?: 'butter' | 'ink' | 'peach';
  size?: 'lg' | 'sm';
  className?: string;
}) {
  const [paused, setPaused] = useState(false);
  const reduce = useReducedMotion();
  const styles = {
    butter: 'bg-butter text-ink border-y-2 border-ink',
    ink: 'bg-ink text-bg',
    peach: 'bg-peach text-ink border-y-2 border-ink',
  }[variant];
  const text =
    variant === 'butter'
      ? 'font-display italic font-medium'
      : 'font-sans font-extrabold uppercase tracking-[0.08em]';
  const sizeCls = size === 'lg' ? 'text-3xl md:text-5xl py-3 md:py-4' : 'text-sm md:text-base py-2.5';
  const run = (
    <div className="flex shrink-0 items-center" aria-hidden>
      {words.map((w, i) => (
        <span key={i} className="flex items-center">
          <span className="px-5 md:px-7">{w}</span>
          <PawPrint className={cn(size === 'lg' ? 'size-6 md:size-8' : 'size-4', variant === 'ink' ? 'text-apricot' : 'text-ink', i % 2 ? 'rotate-12' : '-rotate-12')} />
        </span>
      ))}
    </div>
  );
  const stopped = paused || reduce;
  return (
    <div className={cn('group relative overflow-hidden', styles, className)}>
      <p className="sr-only">{words.join(', ')}</p>
      <div
        className={cn('flex w-max', text, sizeCls, !reduce && (reverse ? 'animate-marquee-reverse' : 'animate-marquee'), 'group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused]')}
        style={{ ['--marquee-duration' as string]: `${duration}s`, animationPlayState: stopped ? 'paused' : undefined }}
      >
        {run}
        {run}
      </div>
      {!reduce && (
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-label={paused ? 'Play scrolling text' : 'Pause scrolling text'}
          className={cn(
            'absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center rounded-full border-2 shadow-sm transition-opacity',
            variant === 'ink' ? 'border-bg/60 bg-ink text-bg' : 'border-ink bg-surface text-ink',
          )}
        >
          {paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
        </button>
      )}
    </div>
  );
}

/** Count up once when visible. Shows the final number immediately under reduced motion. */
export function Counter({ value, className, format = (n: number) => n.toLocaleString('en-IN') }: { value: number; className?: string; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  useEffect(() => {
    if (reduce) {
      setShown(value);
      return;
    }
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const tick = (t: number) => {
        const p = Math.min(1, (t - start) / 1100);
        setShown(Math.round(value * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value, reduce]);
  return (
    <span ref={ref} className={className} aria-label={format(value)}>
      <span aria-hidden>{format(shown)}</span>
    </span>
  );
}
