import { env, type Domain } from '@/config/env';

export type Source = 'live' | 'mock';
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

/** Simulated latency for demo data so loading states are visible and honest. */
export function delay(ms = 350 + Math.random() * 250) {
  return new Promise((r) => setTimeout(r, ms));
}
