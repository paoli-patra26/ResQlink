/**
 * DEMO DATA STORE — never used when a domain is live.
 * Persists demo mutations (a submitted demo report, a review decision) to
 * localStorage so the demo story survives reloads. resetDemo() restores the seed.
 */
import { seed, type DemoDB } from './seed/index';

const KEY = 'resqlink.demo.v3';
const OLD_KEYS = ['resqlink.demo.v1', 'resqlink.demo.v2'];
let db: DemoDB | null = null;
const listeners = new Set<() => void>();

function load(): DemoDB {
  try {
    // v2 restricted animals to dogs and cats and added verification + assignment data: drop older demo stores.
    OLD_KEYS.forEach((k) => localStorage.removeItem(k));
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoDB;
      if (parsed.version === 3) return parsed;
    }
  } catch {
    /* storage unavailable — fall back to the seed */
  }
  return seed();
}

export function demoDb(): DemoDB {
  if (!db) db = load();
  return db;
}

export function saveDemo() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function resetDemo() {
  db = seed();
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function onDemoChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function nextCaseId() {
  const d = demoDb();
  d.counters.case += 1;
  return `DEMO-RQ-${String(d.counters.case).padStart(4, '0')}`;
}

export function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}
