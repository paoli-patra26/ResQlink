import { lazy, Suspense, useEffect, useState } from 'react';
import { PawOutline, PawPrint } from '@/design/paws';
import { Photo } from '@/components/ui/Photo';
import { demoPhoto } from '@/mocks/photos';
import { cn } from '@/lib/cn';

const HeroScene = lazy(() => import('@/components/three/HeroScene'));

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    const opts = { failIfMajorPerformanceCaveat: true };
    const ctx = c.getContext('webgl2', opts) || c.getContext('webgl', opts);
    // Release the probe context right away so the scene stays the only one on the page.
    (ctx as WebGLRenderingContext | null)?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(ctx);
  } catch {
    return false;
  }
}

/** True only after first paint, without reduced motion, with WebGL. */
function useShould3D() {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    const check = () => {
      // Desktop and mobile alike; reduced motion and no-WebGL devices get the static composition.
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!calm && hasWebGL()) setOk(true);
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(check, { timeout: 900 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(check, 300);
    return () => window.clearTimeout(t);
  }, []);
  return ok;
}

/** Static composition: soft blobs, a layered paw and one real photo card. */
export function HeroFallback({ className }: { className?: string }) {
  return (
    <div className={cn('relative mx-auto aspect-square w-full max-w-[520px]', className)}>
      <div className="absolute top-[4%] right-[6%] size-[46%] rounded-[42%_58%_55%_45%/50%_45%_55%_50%] bg-butter" aria-hidden />
      <div className="absolute bottom-[6%] left-[2%] size-[38%] rounded-[55%_45%_40%_60%/50%_60%_40%_50%] bg-powder" aria-hidden />
      <div className="absolute right-[14%] bottom-[10%] size-[14%] rounded-full bg-pistachio ring-2 ring-ink" aria-hidden />
      <div className="absolute inset-[12%] rounded-full border-2 border-ink/80" aria-hidden />
      <PawPrint className="absolute top-[8%] left-[6%] size-[34%] -rotate-12 text-apricot drop-shadow-[4px_4px_0_#35333c]" />
      <PawOutline className="absolute top-[14%] left-[12%] size-[30%] -rotate-12 text-ink/30" />
      <div className="absolute top-[20%] right-[8%] w-[54%] rotate-3 rounded-[var(--radius-card)] border-2 border-ink bg-surface p-2 shadow-[var(--shadow-pop-lg)]">
        <Photo photo={demoPhoto('care-1')} className="aspect-[4/5] rounded-[14px]" sizes="(min-width: 1024px) 300px, 60vw" priority />
      </div>
      <span className="absolute bottom-[18%] left-[18%] inline-flex -rotate-6 items-center gap-1.5 rounded-full border-2 border-ink bg-rose px-3 py-1.5 text-xs font-extrabold tracking-wide uppercase" aria-hidden>
        <PawPrint className="size-3.5" /> Fed, safe, seen
      </span>
    </div>
  );
}

/** Right side of the hero: 3D scene when suitable, static composition otherwise. Never an empty box. */
export function HeroArt() {
  const show3D = useShould3D();
  if (!show3D) return <HeroFallback />;
  return (
    <Suspense fallback={<HeroFallback />}>
      <div className="relative mx-auto aspect-square w-full max-w-[560px]">
        <div className="absolute inset-[8%] rounded-full bg-peach/70 blur-2xl" aria-hidden />
        <HeroScene className="absolute inset-0" />
      </div>
    </Suspense>
  );
}
