import { env, type Domain } from '@/config/env';
import { isAuthRejection } from './http';

export type Source = 'live' | 'mock' | 'mixed';
/** Where ONE record came from. */
export type Origin = 'supabase' | 'demo';
export interface Result<T> {
  data: T;
  source: Source;
}

/**
 * Route a call to the live API or to labelled demo data.
 * Mock results always carry source: 'mock' so the UI can show a Demo badge.
 */
export async function pick<T>(domain: Domain, live: () => Promise<T>, mock: () => Promise<T>): Promise<Result<T>> {
  // Copies, so in-place demo edits always produce new references for React Query.
  if (env.isMocked(domain)) return { data: structuredClone(await mock()), source: 'mock' };
  return { data: await live(), source: 'live' };
}

/**
 * Hybrid lists: real records (Supabase via the backend API) first, then retained demo records that
 * have no real equivalent. Real records always win a duplicate; demo values never overwrite them.
 * If the API is unreachable, demo records are still shown and the error is kept for the UI.
 */
export async function hybrid<T extends { origin?: Origin }>(
  domain: Domain,
  live: () => Promise<T[]>,
  mock: () => Promise<T[]>,
  key: (t: T) => string,
  opts: { keepDemo?: boolean } = {},
): Promise<Result<T[]> & { liveError?: string; authRejected?: boolean }> {
  if (env.isMocked(domain)) return { data: structuredClone(await mock()).map((t) => ({ ...t, origin: 'demo' as const })), source: 'mock' };
  if (!env.keepDemo || opts.keepDemo === false) return { data: (await live()).map((t) => ({ ...t, origin: 'supabase' as const })), source: 'live' };
  const [l, m] = await Promise.allSettled([live(), mock()]);
  const real = l.status === 'fulfilled' ? l.value.map((t) => ({ ...t, origin: 'supabase' as const })) : [];
  const demo = m.status === 'fulfilled' ? structuredClone(m.value) : [];
  const seen = new Set(real.map(key));
  const kept = demo.filter((d) => !seen.has(key(d))).map((t) => ({ ...t, origin: 'demo' as const }));
  if (l.status === 'rejected' && !kept.length) throw l.reason;
  return {
    data: [...real, ...kept],
    source: real.length && kept.length ? 'mixed' : real.length ? 'live' : 'mock',
    liveError: l.status === 'rejected' ? (l.reason as Error).message : undefined,
    authRejected: l.status === 'rejected' && isAuthRejection(l.reason),
  };
}

/** Normalised text key for duplicate matching (case, spacing and punctuation insensitive). */
export const norm = (...parts: (string | number | null | undefined)[]) =>
  parts
    .map((p) => String(p ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim())
    .join('|');

/** UUIDs belong to real records; demo ids look like 'fac-1' / 'DEMO-RQ-0101'. */
export const isRealId = (id: string | undefined) => Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id));

/** Simulated latency for demo data so loading states are visible and honest. */
export function delay(ms = 350 + Math.random() * 250) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Single records: real ids (UUID) go to the API, demo ids to the demo store. */
export async function byId<T>(domain: Domain, id: string, live: () => Promise<T>, mock: () => Promise<T>): Promise<Result<T>> {
  if (isRealId(id) && !env.isMocked(domain)) return { data: await live(), source: 'live' };
  return { data: structuredClone(await mock()), source: 'mock' };
}
