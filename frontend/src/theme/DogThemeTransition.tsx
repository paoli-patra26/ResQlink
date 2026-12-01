/**
 * Full-screen dog theme transition.
 *
 * 1. The dog hops in from the bottom-right inside a round "window", tilts its head, crouches.
 * 2. It rushes at the viewer: the window grows past the corners of the viewport, so the dog
 *    covers the entire screen (nothing of the old theme is visible).
 * 3. While covered, the theme is switched (onCovered) and we wait two frames so it is painted.
 * 4. The dog runs off toward the top-left, revealing the new theme.
 *
 * The dog is the real dog: the 3D model when VITE_DOG_MODEL_URL is set and WebGL is available,
 * otherwise the reference photograph (a clearly labelled temporary substitute, see dogAsset.ts).
 * Reduced motion: a 0.35 s fade with a still portrait instead of the run.
 * Interaction is blocked during the run (#root is made inert); focus returns to the toggle after.
 */
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DOG, hasWebGL, checkDogModel } from '@/components/dog/dogAsset';
import type { Theme } from './ThemeProvider';

const DogModel = lazy(() => import('@/components/dog/DogModel'));

type Vars = { x: number; y: number; r: number; zoom: number; tilt: number };
type Ease = (t: number) => number;
const easeOutBack: Ease = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const easeInOut: Ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const easeIn: Ease = (t) => t * t * t;
const easeOut: Ease = (t) => 1 - (1 - t) ** 3;
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

function tween(apply: (v: Vars) => void, from: Vars, to: Vars, ms: number, ease: Ease, alive: () => boolean) {
  return new Promise<Vars>((resolve) => {
    const start = performance.now();
    const step = (now: number) => {
      if (!alive()) return resolve(to);
      const t = Math.min(1, (now - start) / ms);
      const k = ease(t);
      const v = Object.fromEntries((Object.keys(from) as (keyof Vars)[]).map((key) => [key, from[key] + (to[key] - from[key]) * k])) as Vars;
      apply(v);
      if (t < 1) requestAnimationFrame(step);
      else resolve(to);
    };
    requestAnimationFrame(step);
  });
}

export default function DogThemeTransition({ to, calm, onCovered, onDone }: { to: Theme; calm: boolean; onCovered: () => void; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const [use3D, setUse3D] = useState(false);
  const [action, setAction] = useState<'hop' | 'idle' | 'run'>('hop');
  const host = document.getElementById('overlay-root') ?? document.body;
  const cb = useRef({ onCovered, onDone });
  cb.current = { onCovered, onDone };

  useEffect(() => {
    if (calm) return;
    let live = true;
    checkDogModel().then((ok) => live && setUse3D(ok && hasWebGL()));
    return () => {
      live = false;
    };
  }, [calm]);

  // Block the page underneath while the dog is on screen.
  useLayoutEffect(() => {
    const root = document.getElementById('root');
    const previous = document.activeElement as HTMLElement | null;
    root?.setAttribute('inert', '');
    root?.setAttribute('aria-busy', 'true');
    return () => {
      root?.removeAttribute('inert');
      root?.removeAttribute('aria-busy');
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let covered = false;
    let finished = false;
    const isAlive = () => alive && !finished;
    const coverNow = () => {
      if (covered || !alive) return; // a cancelled run must never switch the theme
      covered = true;
      cb.current.onCovered();
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      coverNow(); // never leave the page in the old theme
      cb.current.onDone();
    };
    // Watchdog: animation frames pause in background tabs; the switch must never get stuck.
    const watchdog = window.setTimeout(finish, calm ? 1500 : 4200);
    const el = stage.current!;
    const cover = Math.hypot(window.innerWidth, window.innerHeight) / 2 + 60; // radius that reaches past every corner
    el.style.setProperty('--c', `${cover}px`);
    const set = (v: Vars) => {
      el.style.setProperty('--s', `${Math.max(0, v.r) / cover}`);
      el.style.setProperty('--x', `${v.x}px`);
      el.style.setProperty('--y', `${v.y}px`);
      el.style.setProperty('--r', `${Math.max(0, v.r)}px`);
      el.style.setProperty('--zoom', `${v.zoom}`);
      el.style.setProperty('--tilt', `${v.tilt}deg`);
    };

    async function runCalm() {
      el.style.opacity = '0';
      el.style.transition = 'opacity 160ms ease-out';
      await nextFrame();
      el.style.opacity = '1';
      await wait(170);
      coverNow();
      await nextFrame();
      await nextFrame();
      el.style.transition = 'opacity 200ms ease-in';
      el.style.opacity = '0';
      await wait(210);
    }

    async function runDog() {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const R0 = Math.max(70, Math.min(W, H) * 0.17);
      let v: Vars = { x: W * 0.86, y: H + R0 * 1.2, r: R0, zoom: 1.3, tilt: 10 };
      set(v);
      await nextFrame();
      v = await tween(set, v, { x: W * 0.78, y: H * 0.68, r: R0, zoom: 1.15, tilt: -7 }, 460, easeOutBack, isAlive); // hop in
      setAction('idle');
      v = await tween(set, v, { ...v, x: W * 0.77, tilt: 7 }, 240, easeInOut, isAlive); // head tilt
      v = await tween(set, v, { ...v, tilt: -3, r: R0 * 0.9, y: H * 0.7 }, 170, easeInOut, isAlive); // crouch
      setAction('run');
      v = await tween(set, v, { x: W / 2, y: H / 2, r: cover, zoom: 1.25, tilt: 0 }, 560, easeIn, isAlive); // rush the camera
      // Fully covered: switch the theme now, then make sure it has painted before revealing.
      coverNow();
      await nextFrame();
      await nextFrame();
      await wait(140);
      await tween(set, v, { x: W * 0.1, y: -R0 * 1.4, r: R0 * 0.55, zoom: 1.05, tilt: -12 }, 560, easeOut, isAlive); // run off
    }

    (calm ? runCalm() : runDog())
      .catch(() => undefined)
      .finally(() => {
        window.clearTimeout(watchdog);
        if (alive) finish();
      });
    return () => {
      alive = false;
      window.clearTimeout(watchdog);
    };
  }, [calm]);

  const photo = DOG.photos.portrait;
  const label = `Switching to ${to} theme`;

  if (calm) {
    return createPortal(
      <div ref={stage} role="status" aria-live="assertive" className="fixed inset-0 z-[5000] grid cursor-progress place-items-center" style={{ background: to === 'dark' ? '#1F1A1C' : '#FFF4EC' }}>
        <img src={photo.src} alt="" className="size-28 rounded-full border-2 border-[#35333C] object-cover" style={{ objectPosition: photo.focus }} />
        <span className="sr-only">{label}</span>
      </div>,
      host,
    );
  }

  return createPortal(
    <div ref={stage} role="status" aria-live="assertive" className="fixed inset-0 z-[5000] cursor-progress overflow-hidden" style={{ touchAction: 'none' }}>
      <span className="sr-only">{label}</span>
      {/* The dog's window. clip-path keeps everything outside the circle untouched until it covers the screen. */}
      <div
        className="absolute inset-0"
        style={{
          clipPath: 'circle(var(--r, 0px) at var(--x, 50%) var(--y, 120%))',
          background: `radial-gradient(circle at var(--x) var(--y), ${DOG.coat.light}, ${DOG.coat.mid} 55%, ${DOG.coat.deep})`,
        }}
      >
        {/* A fixed-size square centred on the window, scaled with it: the dog's face always sits in the window. */}
        <div
          className="absolute"
          style={{
            left: 'calc(var(--x) - var(--c))',
            top: 'calc(var(--y) - var(--c))',
            width: 'calc(var(--c) * 2)',
            height: 'calc(var(--c) * 2)',
            transform: 'scale(calc(var(--s, 0) * var(--zoom, 1))) rotate(var(--tilt, 0deg))',
            willChange: 'transform',
          }}
        >
          {use3D ? (
            <Suspense fallback={<img src={photo.src} alt="" className="h-full w-full object-cover" style={{ objectPosition: photo.focus }} />}>
              <DogModel className="absolute! inset-0" action={action} follow={false} distance={3.2} />
            </Suspense>
          ) : (
            /* Framed on the dog's face (at ~72% / 41% of the photo), so the face sits in the middle of the window. */
            <img src={photo.src} alt="" decoding="sync" className="absolute max-w-none" style={{ width: '190%', left: '-87%', top: '-54%' }} />
          )}
        </div>
      </div>
      {/* A soft collar-coloured ring around the window while it is small. */}
      <div
        aria-hidden
        className="pointer-events-none absolute rounded-full"
        style={{
          left: 'calc(var(--x) - var(--r))',
          top: 'calc(var(--y) - var(--r))',
          width: 'calc(var(--r) * 2)',
          height: 'calc(var(--r) * 2)',
          boxShadow: '0 0 0 4px #FFB99F, 0 0 0 6px #35333C, 0 18px 50px rgb(0 0 0 / 0.25)',
        }}
      />
    </div>,
    host,
  );
}
