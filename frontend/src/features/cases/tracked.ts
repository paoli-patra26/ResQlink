/**
 * Reports this browser is allowed to follow (case ID -> tracking code).
 * The code is a bearer secret: it lives in this browser only and is never put in a URL.
 * Live mode must re-verify it with the API (POST /incidents/:caseId/track, ASSUMED).
 */
const KEY = 'resqlink.tracked';

export function trackedCodes(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export function rememberTracking(caseId: string, code: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...trackedCodes(), [caseId]: code }));
  } catch {
    /* private mode: tracking just won't be remembered */
  }
}

export const normaliseCaseId = (v: string) => v.trim().toUpperCase().replace(/\s+/g, '');
