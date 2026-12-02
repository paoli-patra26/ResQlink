/**
 * Place search (autocomplete) + resolving a picked place to coordinates.
 *
 * WHY THE OLD SEARCH FAILED: it only matched a hardcoded list of 30 Bangalore locality names, so
 * roads, landmarks, addresses and any other neighbourhood returned nothing.
 *
 * Providers, in order:
 *  1. Google Places Autocomplete (New) + Place Details, when VITE_GOOGLE_MAPS_API_KEY is set.
 *     The key is a browser key: restrict it by HTTP referrer and to "Places API (New)" +
 *     "Maps JavaScript API" in Google Cloud. It is never committed (see .env.example).
 *  2. Photon (OpenStreetMap data, komoot's public instance or VITE_PHOTON_URL), no key needed.
 *     Fair-use public service; for production run your own instance or use Google.
 *  3. The built-in locality list, ONLY when the network providers fail (labelled "offline list").
 *
 * Searchable places are not rescue cases: picking a place moves the map / pin, nothing more.
 */
import { env } from '@/config/env';
import { nearestLocality, searchLocalities } from '@/data/localities';

export type GeocoderSource = 'google' | 'photon' | 'offline';

export interface PlaceSuggestion {
  id: string;
  /** Main line, e.g. "Sony World Junction" */
  name: string;
  /** Second line, e.g. "Koramangala, Bengaluru" */
  secondary?: string;
  /** Present for Photon/offline; Google needs resolvePlace() first. */
  lat?: number;
  lng?: number;
  /** Best locality name to store on a report. */
  locality?: string;
  source: GeocoderSource;
  /** Google: the place prediction to resolve. */
  ref?: unknown;
}

export interface ResolvedPlace {
  name: string;
  lat: number;
  lng: number;
  locality: string;
  address?: string;
}

const KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';
const PHOTON = ((import.meta.env.VITE_PHOTON_URL as string | undefined)?.trim() || 'https://photon.komoot.io').replace(/\/$/, '');
const MODE = ((import.meta.env.VITE_GEOCODER as string | undefined)?.trim() || (KEY ? 'google' : 'photon')) as 'google' | 'photon' | 'offline';
const [CLat, CLng] = env.mapCenter;
/** Greater Bangalore, lon/lat */
const BBOX = [77.3, 12.7, 77.95, 13.3] as const;

export const geocoder = {
  provider: (MODE === 'google' && KEY ? 'google' : MODE === 'offline' ? 'offline' : 'photon') as GeocoderSource,
  configuredGoogle: Boolean(KEY),
};

/* ---------------- Google Places (New) via the Maps JavaScript API ---------------- */

interface GPrediction {
  placeId: string;
  text: { text: string };
  mainText?: { text: string };
  secondaryText?: { text: string };
  toPlace: () => GPlace;
}
interface GPlace {
  fetchFields: (o: { fields: string[] }) => Promise<unknown>;
  displayName?: string;
  formattedAddress?: string;
  location?: { lat: () => number; lng: () => number };
  addressComponents?: { longText: string; types: string[] }[];
}
interface GPlacesLib {
  AutocompleteSessionToken: new () => unknown;
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions: (req: Record<string, unknown>) => Promise<{ suggestions: { placePrediction?: GPrediction }[] }>;
  };
}
type GWin = Window & { google?: { maps?: { importLibrary?: (n: string) => Promise<unknown> } }; __rqGmapsReady?: () => void };

let gLib: Promise<GPlacesLib> | null = null;
let gToken: unknown = null;

function loadGoogle(): Promise<GPlacesLib> {
  gLib ??= new Promise<void>((resolve, reject) => {
    const w = window as GWin;
    if (w.google?.maps?.importLibrary) return resolve();
    w.__rqGmapsReady = () => resolve();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly&loading=async&callback=__rqGmapsReady`;
    s.async = true;
    s.onerror = () => reject(new Error('Google Maps could not be loaded'));
    document.head.appendChild(s);
  }).then(() => (window as GWin).google!.maps!.importLibrary!('places') as Promise<GPlacesLib>);
  gLib.catch(() => (gLib = null));
  return gLib;
}

async function googleSearch(q: string): Promise<PlaceSuggestion[]> {
  const lib = await loadGoogle();
  gToken ??= new lib.AutocompleteSessionToken();
  const { suggestions } = await lib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
    input: q,
    sessionToken: gToken,
    includedRegionCodes: ['in'],
    locationBias: { center: { lat: CLat, lng: CLng }, radius: 40000 },
  });
  return suggestions
    .map((s) => s.placePrediction)
    .filter((p): p is GPrediction => Boolean(p))
    .slice(0, 6)
    .map((p) => ({ id: p.placeId, name: p.mainText?.text ?? p.text.text, secondary: p.secondaryText?.text, source: 'google' as const, ref: p }));
}

async function googleResolve(s: PlaceSuggestion): Promise<ResolvedPlace> {
  const place = (s.ref as GPrediction).toPlace();
  await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location', 'addressComponents'] });
  gToken = null; // a session ends when a place is picked
  if (!place.location) throw new Error('That place has no map location.');
  const loc = place.addressComponents?.find((c) => c.types.includes('sublocality_level_1') || c.types.includes('sublocality') || c.types.includes('neighborhood'))?.longText;
  const lat = place.location.lat();
  const lng = place.location.lng();
  return { name: place.displayName ?? s.name, lat, lng, locality: loc ?? nearestLocality(lat, lng).name, address: place.formattedAddress };
}

/* ---------------- Photon (OpenStreetMap) ---------------- */

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: { osm_id: number; osm_type: string; name?: string; street?: string; housenumber?: string; district?: string; locality?: string; city?: string; county?: string; state?: string; type?: string };
}

/** fetch that gives up after `ms` (a hanging provider falls back instead of spinning forever). */
async function fetchWithTimeout(url: string, outer: AbortSignal | undefined, ms: number) {
  const ctrl = new AbortController();
  let timedOut = false;
  const t = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, ms);
  const onAbort = () => ctrl.abort();
  outer?.addEventListener('abort', onAbort);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } catch (e) {
    // Our own timeout is a provider failure (→ fallback), not a user cancellation.
    if (timedOut) throw new Error('Place search timed out');
    throw e;
  } finally {
    clearTimeout(t);
    outer?.removeEventListener('abort', onAbort);
  }
}

async function photonSearch(q: string, signal: AbortSignal): Promise<PlaceSuggestion[]> {
  const url = `${PHOTON}/api/?q=${encodeURIComponent(q)}&lat=${CLat}&lon=${CLng}&limit=8&lang=en&bbox=${BBOX.join(',')}`;
  const res = await fetchWithTimeout(url, signal, 5000);
  if (!res.ok) throw new Error(`Place search failed (${res.status})`);
  const data = (await res.json()) as { features: PhotonFeature[] };
  const seen = new Set<string>();
  return data.features
    .map((f) => {
      const p = f.properties;
      const [lng, lat] = f.geometry.coordinates;
      const name = p.name ?? [p.housenumber, p.street].filter(Boolean).join(' ');
      const area = p.district ?? p.locality;
      const secondary = [p.name && p.street ? p.street : null, area, p.city ?? p.county].filter(Boolean).join(', ');
      return { id: `${p.osm_type}${p.osm_id}`, name, secondary, lat, lng, locality: area ?? nearestLocality(lat, lng).name, source: 'photon' as const };
    })
    .filter((s) => {
      const k = `${s.name}|${s.secondary}`;
      if (!s.name || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 6);
}

function offlineSearch(q: string): PlaceSuggestion[] {
  return searchLocalities(q, 6).map((l) => ({ id: `loc-${l.name}`, name: l.name, secondary: 'Bengaluru (offline list)', lat: l.lat, lng: l.lng, locality: l.name, source: 'offline' as const }));
}

/* ---------------- Public API ---------------- */

export interface SearchResult {
  source: GeocoderSource;
  results: PlaceSuggestion[];
  /** Set when the preferred provider failed and we fell back. */
  degraded?: string;
}

export async function searchPlaces(q: string, signal: AbortSignal): Promise<SearchResult> {
  const query = q.trim();
  if (query.length < 2) return { source: geocoder.provider, results: [] };
  if (geocoder.provider === 'offline') return { source: 'offline', results: offlineSearch(query) };
  try {
    const results = geocoder.provider === 'google' ? await googleSearch(query) : await photonSearch(query, signal);
    return { source: geocoder.provider, results };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    const offline = offlineSearch(query);
    return {
      source: 'offline',
      results: offline,
      degraded: navigator.onLine === false ? 'You appear to be offline.' : `${geocoder.provider === 'google' ? 'Google' : 'OpenStreetMap'} place search is unavailable right now.`,
    };
  }
}

export async function resolvePlace(s: PlaceSuggestion): Promise<ResolvedPlace> {
  if (s.source === 'google') return googleResolve(s);
  return { name: s.name, lat: s.lat!, lng: s.lng!, locality: s.locality ?? nearestLocality(s.lat!, s.lng!).name, address: s.secondary };
}

/** Best-effort name for a dropped pin. Falls back to the nearest known locality. */
export async function reverseLocality(lat: number, lng: number): Promise<string> {
  if (geocoder.provider === 'photon') {
    try {
      const res = await fetchWithTimeout(`${PHOTON}/reverse?lat=${lat}&lon=${lng}&lang=en`, undefined, 5000);
      if (res.ok) {
        const f = ((await res.json()) as { features: PhotonFeature[] }).features[0];
        const p = f?.properties;
        const name = p?.district ?? p?.locality ?? p?.name;
        if (name) return name;
      }
    } catch {
      /* fall through */
    }
  }
  return nearestLocality(lat, lng).name;
}
