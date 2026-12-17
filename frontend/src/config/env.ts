/** Typed, validated access to VITE_* variables. Never put secrets in VITE_ variables. */

export const MOCK_DOMAINS = [
  'incidents',
  'assessment',
  'duplicates',
  'matching',
  'vet',
  'community',
  'lostFound',
  'adoptions',
  'facilities',
  'rescuers',
  'notifications',
  'stats',
  'activity',
  'donations',
] as const;
export type Domain = (typeof MOCK_DOMAINS)[number];

const raw = import.meta.env;

function parseMocks(value: string | undefined): Set<Domain> {
  const v = (value ?? 'all').trim();
  if (v === '' || v === 'all') return new Set(MOCK_DOMAINS);
  if (v === 'none') return new Set();
  return new Set(
    v
      .split(',')
      .map((s) => s.trim())
      .filter((s): s is Domain => (MOCK_DOMAINS as readonly string[]).includes(s)),
  );
}

function parseCenter(value: string | undefined): [number, number] {
  const [lat, lng] = (value ?? '').split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : [12.9716, 77.5946];
}

function parsePrefill(value: string | undefined): Record<string, string> | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as Record<string, string>;
  } catch {
    console.warn('VITE_ADOPTION_FORM_PREFILL is not valid JSON; ignoring.');
    return null;
  }
}

const apiBase = (raw.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
/** hybrid: real records + retained demo records without a real equivalent · live: real only · demo: demo only */
const defaultDataMode = raw.PROD ? 'live' : 'hybrid';
const dataMode = (['hybrid', 'live', 'demo'].includes(raw.VITE_DATA_MODE) ? raw.VITE_DATA_MODE : defaultDataMode) as 'hybrid' | 'live' | 'demo';
const mocks = parseMocks(raw.VITE_USE_MOCKS ?? (raw.PROD ? 'donations' : 'all'));

export const env = {
  apiBaseUrl: apiBase,
  supabaseUrl: raw.VITE_SUPABASE_URL ?? '',
  supabaseAnonKey: raw.VITE_SUPABASE_ANON_KEY ?? '',
  /** A domain is mocked if listed in VITE_USE_MOCKS, or if no API base URL is configured. */
  isMocked: (d: Domain) => mocks.has(d) || !apiBase || dataMode === 'demo',
  /** Keep demo records alongside real ones (only when the domain is live). */
  keepDemo: dataMode === 'hybrid',
  dataMode,
  anyMocked: dataMode === 'demo' || (!raw.PROD && (mocks.size > 0 || !apiBase || dataMode !== 'live')),
  mapTileUrl: raw.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  mapCenter: parseCenter(raw.VITE_MAP_CENTER),
  adoptionFormUrl: raw.VITE_ADOPTION_FORM_URL || 'https://forms.gle/7ccnLe7uiRXcmzhTA',
  adoptionFormPrefill: parsePrefill(raw.VITE_ADOPTION_FORM_PREFILL),
  livePollMs: Number(raw.VITE_LIVE_POLL_MS) || 20000,
  get authIsLive() {
    return Boolean(this.supabaseUrl && this.supabaseAnonKey);
  },
};
