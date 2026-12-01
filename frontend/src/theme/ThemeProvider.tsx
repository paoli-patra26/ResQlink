import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DOG, prefersReducedMotion } from '@/components/dog/dogAsset';
import DogThemeTransition from './DogThemeTransition';

export type Theme = 'light' | 'dark';
const KEY = 'resqlink.theme';
const THEME_COLOR: Record<Theme, string> = { light: '#FFF4EC', dark: '#1F1A1C' };


function stored(): Theme | null {
  try {
    const t = localStorage.getItem(KEY);
    return t === 'light' || t === 'dark' ? t : null;
  } catch {
    return null;
  }
}
const system = (): Theme => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export function applyTheme(t: Theme) {
  const root = document.documentElement;
  root.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[t]);
}

interface ThemeState {
  theme: Theme;
  /** True while the dog transition is running (the toggle ignores clicks). */
  busy: boolean;
  /** Switch theme with the dog transition (a short fade under reduced motion). */
  toggle: () => void;
  /** True when the user picked a theme; otherwise we follow the system setting. */
  explicit: boolean;
}

const Ctx = createContext<ThemeState | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme as Theme) || stored() || system());
  const [explicit, setExplicit] = useState(() => stored() !== null);
  const [run, setRun] = useState<{ id: number; to: Theme; calm: boolean } | null>(null);
  const busy = run !== null;
  const lock = useRef(false);

  // Follow the system theme until the user chooses one. No transition for system changes.
  useEffect(() => {
    if (explicit) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => {
      const t = mq.matches ? 'dark' : 'light';
      applyTheme(t);
      setTheme(t);
    };
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [explicit]);

  // Warm the transition's photo so the dog is ready the moment someone clicks.
  useEffect(() => {
    const id = window.setTimeout(() => {
      const img = new Image();
      img.src = DOG.photos.portrait.src;
    }, 2500);
    return () => window.clearTimeout(id);
  }, []);

  const commit = useCallback((t: Theme) => {
    applyTheme(t);
    setTheme(t);
    setExplicit(true);
    try {
      localStorage.setItem(KEY, t);
    } catch {
      /* preference just won't persist */
    }
  }, []);

  const toggle = useCallback(() => {
    if (lock.current) return; // ignore rapid repeat clicks
    lock.current = true;
    const to: Theme = (document.documentElement.dataset.theme as Theme) === 'dark' ? 'light' : 'dark';
    setRun({ id: Date.now(), to, calm: prefersReducedMotion() });
  }, []);

  const value = useMemo<ThemeState>(() => ({ theme, busy, toggle, explicit }), [theme, busy, toggle, explicit]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {run && (
          <DogThemeTransition
            key={run.id}
            to={run.to}
            calm={run.calm}
            onCovered={() => commit(run.to)}
            onDone={() => {
              lock.current = false;
              setRun(null);
            }}
          />
      )}
    </Ctx.Provider>
  );
}

export function useTheme() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTheme outside ThemeProvider');
  return v;
}
