/**
 * Resolves demo photographs. The library (src/mocks/photoLibrary.ts) holds verified
 * Unsplash stand-ins; if it is missing or an id is unknown, callers get `undefined`
 * and components render a pastel paw placeholder instead of a broken image.
 */
import type { Photo } from '@/types/domain';

interface StockPhoto {
  id: string;
  url: string;
  alt: string;
  credit: { name: string; url: string };
  tags: string[];
}

const mods = import.meta.glob<{ photoLibrary: StockPhoto[] }>('./photoLibrary.ts', { eager: true });
const library: StockPhoto[] = Object.values(mods)[0]?.photoLibrary ?? [];
const byId = new Map(library.map((p) => [p.id, p]));

export function demoPhoto(id: string, alt?: string): Photo | undefined {
  const p = byId.get(id);
  if (!p) return undefined;
  return { url: p.url, alt: alt ?? p.alt, credit: p.credit };
}

export function demoPhotos(...ids: string[]): Photo[] {
  return ids.map((id) => demoPhoto(id)).filter((p): p is Photo => Boolean(p));
}

/** All photographers credited on the page — used for the footer credit line. */
export function allCredits() {
  const seen = new Map<string, string>();
  for (const p of library) seen.set(p.credit.name, p.credit.url);
  return [...seen.entries()].map(([name, url]) => ({ name, url }));
}

export const hasPhotoLibrary = library.length > 0;
