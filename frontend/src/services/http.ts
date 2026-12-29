import { env } from '@/config/env';

export class ApiError extends Error {
  status: number;
  code?: string;
  fieldErrors?: Record<string, string>;
  constructor(message: string, status: number, code?: string, fieldErrors?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

type TokenGetter = () => Promise<string | null>;
let getToken: TokenGetter = async () => null;
export function setTokenGetter(fn: TokenGetter) {
  getToken = fn;
}

export const isAuthRejection = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 403);

export const queryAuthRejected = (s: { error: unknown; data?: unknown }) => isAuthRejection(s.error) || Boolean((s.data as { authRejected?: boolean } | undefined)?.authRejected);

let automatic = false;
export function asAutomatic<T>(on: boolean, fn: () => T): T {
  const prev = automatic;
  automatic = on;
  try {
    return fn();
  } finally {
    automatic = prev;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

type ErrorBody = { message?: string; code?: string; details?: unknown };

export async function http<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const auto = automatic;
  if (!env.apiBaseUrl) throw new ApiError('The ResQLink API is not configured (VITE_API_BASE_URL).', 0, 'not_configured');

  // Relative bases ('/api') go through the Vite dev proxy; absolute ones are used as-is.
  const url = new URL(env.apiBaseUrl + path, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  if (auto) url.searchParams.set('_trigger', 'auto');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  opts.signal?.addEventListener('abort', () => controller.abort());

  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = await getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  try {
    const res = await fetch(url, { method: opts.method ?? 'GET', headers, body, signal: controller.signal });
    const text = await res.text();
    let data: (ErrorBody & { error?: ErrorBody | string }) | null = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        if (!res.ok) throw new ApiError(`Server returned ${res.status} (non-JSON response).`, res.status, 'bad_gateway');
        throw new ApiError(
          'Received a non-JSON response from the API. Check that VITE_API_BASE_URL points to your Render backend (/api).',
          res.status,
          'invalid_response',
        );
      }
    }
    if (!res.ok) {
      // Contract: { error: { code, message, details: [{ field, message }] } }
      const err = data?.error && typeof data.error === 'object' ? data.error : data;
      const details = Array.isArray(err?.details) ? (err.details as { field?: string; message: string }[]) : [];
      const fieldErrors = Object.fromEntries(details.filter((d) => d.field).map((d) => [d.field!, d.message]));
      const message = [err?.message ?? (typeof data?.error === 'string' ? data.error : null) ?? `Request failed (${res.status})`, ...details.map((d) => (d.field ? `${d.field}: ${d.message}` : d.message))].join(' ');
      if (res.status === 404 && err?.message === 'Route not found')
        throw new ApiError('This action is not available on the server you are connected to. Restart the backend so it runs the latest version, then try again.', 404, 'ROUTE_NOT_FOUND');
      throw new ApiError(message, res.status, err?.code, fieldErrors);
    }
    return data as unknown as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if ((e as Error).name === 'AbortError') throw new ApiError('The server took too long to respond.', 0, 'timeout');
    throw new ApiError('Could not reach ResQLink. Check your connection.', 0, 'network');
  } finally {
    clearTimeout(timer);
  }
}
