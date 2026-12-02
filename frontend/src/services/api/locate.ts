/**
 * Approximate positions for records that have no coordinates (most imported WhatsApp reports).
 *
 * Order: 1) the record's own coordinates (from the API) · 2) the API's verified locality centre ·
 * 3) an ESTIMATE from the locality/area the report names, resolved with the built-in Bangalore
 * locality list or the place-search provider (Photon/OpenStreetMap or Google) · 4) unavailable.
 *
 * Estimates are drawn as an area (dashed circle, never a pin), are labelled as estimated from the
 * named locality, are cached in this browser only, and are NEVER written back to the record.
 */
import { searchLocalities } from '@/data/localities';
import { resolvePlace, searchPlaces } from '@/services/geocoder';
import type { GeoPoint } from '@/types/domain';

const CACHE_KEY = 'resqlink.localityEstimates.v1';
type Hit = { lat: number; lng: number; radiusM: number; label: string } | null;
let cache: Record<string, Hit> = {};
try {
  cache = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
} catch {
  cache = {};
}
const inflight = new Map<string, Promise<Hit>>();
// One lookup at a time, ~1 s apart: public geocoders rate-limit bursts (and then answer without CORS headers).
let queue: Promise<unknown> = Promise.resolve();
const throttled = <T,>(fn: () => Promise<T>) => {
  const run = queue.then(fn, fn);
  queue = run.then(() => new Promise((r) => setTimeout(r, 1100)), () => new Promise((r) => setTimeout(r, 1100)));
  return run;
};
class LookupFailed extends Error {}
/** Placeholders that mean "no locality given" (never geocoded). */
export const NO_PLACE = new Set(['bengaluru', 'bangalore', 'location unknown', 'location not given', 'unknown']);

function save() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* ignore */
  }
}

/** Resolve a locality name ("Ramamurthy Nagar", "Begur (ECity / Begur area)") to an approximate area. */
export function estimateLocality(name: string | null | undefined): Promise<Hit> {
  const q = (name ?? '').split(/[(/,]/)[0].trim();
  // Never turn a missing locality into a guessed city-centre point.
  if (q.length < 3 || NO_PLACE.has(q.toLowerCase())) return Promise.resolve(null);
  const k = q.toLowerCase();
  if (k in cache) return Promise.resolve(cache[k]);
  if (inflight.has(k)) return inflight.get(k)!;
  const p = (async (): Promise<Hit> => {
    const local = searchLocalities(q, 1)[0];
    if (local && local.name.toLowerCase() === k) return { lat: local.lat, lng: local.lng, radiusM: 1500, label: local.name };
    return throttled(async () => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await searchPlaces(`${q}, Bengaluru`, ctrl.signal);
        // The provider was unreachable (fell back to the offline list): not conclusive, don't cache.
        if (res.degraded) throw new LookupFailed(res.degraded);
        const first = res.results[0];
        if (!first) return null; // conclusive: the place could not be found
        const place = await resolvePlace(first);
        return { lat: place.lat, lng: place.lng, radiusM: 2000, label: place.name };
      } catch {
        throw new LookupFailed('lookup failed');
      } finally {
        clearTimeout(t);
      }
    });
  })().then(
    (hit) => {
      // Cache only conclusive answers.
      cache[k] = hit;
      save();
      inflight.delete(k);
      return hit;
    },
    () => {
      inflight.delete(k); // network/rate-limit failure: try again on the next load
      return null;
    },
  );
  inflight.set(k, p);
  return p;
}

const listeners = new Set<() => void>();
/** Called when new area estimates arrive, so lists can re-render with them. */
export function onEstimatesUpdated(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
let notifyTimer: ReturnType<typeof setTimeout> | undefined;
const notify = () => {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => listeners.forEach((l) => l()), 300);
};

/**
 * Fill in an approximate area for a location with precision 'unavailable'. Never blocks: a cached
 * estimate is applied at once; otherwise the lookup runs in the background and lists refresh when it lands.
 */
export async function withEstimate(loc: GeoPoint): Promise<GeoPoint> {
  if (loc.precision !== 'unavailable') return loc;
  const q = (loc.locality ?? '').split(/[(/,]/)[0].trim().toLowerCase();
  if (q.length < 3 || NO_PLACE.has(q)) return loc;
  const local = searchLocalities(q, 1)[0];
  if (local && local.name.toLowerCase() === q)
    return { ...loc, lat: local.lat, lng: local.lng, approximate: true, precision: 'approximate', radiusM: Math.max(loc.radiusM ?? 0, 1500), positionSource: 'locality_estimate' };
  if (!(q in cache)) {
    void estimateLocality(loc.locality).then((hit) => hit && notify());
    return loc;
  }
  const hit = cache[q];
  if (!hit) return loc;
  return { ...loc, lat: hit.lat, lng: hit.lng, approximate: true, precision: 'approximate', radiusM: Math.max(loc.radiusM ?? 0, hit.radiusM), positionSource: 'locality_estimate' };
}
