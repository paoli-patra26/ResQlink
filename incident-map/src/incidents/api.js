/**
 * ResQLink incident API client (docs/API_CONTRACT.md §3).
 * Uses only the public REST API, never Supabase tables or any secret key.
 * Pass getAccessToken (e.g. () => session?.access_token) for signed-in users;
 * reporters and verified rescuers then also get photos and history.
 */
const BASE = (import.meta.env?.VITE_API_URL || '/api').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function get(path, { getAccessToken, signal } = {}) {
  const headers = { Accept: 'application/json' };
  const token = getAccessToken ? await getAccessToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { headers, signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError('Could not reach the ResQLink server. Check your connection and try again.', 0, 'NETWORK');
  }
  const body = await res.json().catch(() => null);
  if ([502, 503, 504].includes(res.status) && !body?.error) {
    throw new ApiError('The ResQLink server is not responding. Please try again shortly.', res.status, 'UNAVAILABLE');
  }
  if (!res.ok) {
    throw new ApiError(body?.error?.message || body?.message || `Request failed (${res.status})`, res.status, body?.error?.code || body?.code);
  }
  return body;
}

const MAX_PAGES = 20; // 20 × 100 = 2000 incidents

/** All incidents for a scope ('active' hides Rescued/Closed; 'all' includes them), following pagination. */
export async function fetchAllIncidents({ scope = 'active', ...opts } = {}) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const r = await get(`/incidents?scope=${scope}&page=${page}&page_size=100`, opts);
    out.push(...r.data);
    if (out.length >= r.total || r.data.length === 0) return { data: out, total: r.total, truncated: false };
  }
  return { data: out, total: out.length, truncated: true };
}

export const fetchIncident = (id, opts) => get(`/incidents/${encodeURIComponent(id)}`, opts);
export const fetchMeta = (opts) => get('/meta', opts);

/** Synthetic demo records (only when the backend has DEMO_DATA_ENABLED=true). */
export const fetchDemoIncidents = (opts) => get('/demo/incidents', opts);
