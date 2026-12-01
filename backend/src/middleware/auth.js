import { db } from '../supabase.js';
import { config } from '../config.js';
import { ANONYMOUS, loadActor } from '../lib/actor.js';
import { audit } from '../lib/audit.js';
import { forbidden, unauthorized } from '../lib/errors.js';

function decodePayload(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

/**
 * Resolves req.actor from a Supabase access token (Authorization: Bearer <jwt>).
 * The token is verified by Supabase Auth (getUser) — never trusted blindly.
 * Missing token => anonymous actor. Invalid token => 401.
 */
export async function authenticate(req, _res, next) {
  try {
    const header = req.get('authorization') ?? '';
    const m = header.match(/^Bearer\s+(.+)$/i);
    if (!m) {
      req.actor = { ...ANONYMOUS, ip: req.ip };
      return next();
    }
    const token = m[1];
    const { data, error } = await db().auth.getUser(token);
    if (error || !data?.user) {
      await audit({ ...ANONYMOUS, ip: req.ip }, 'auth.invalid_token', 'session', null, { path: req.originalUrl });
      throw unauthorized('Invalid or expired session');
    }
    // Safe to read claims now: getUser has verified the token with Supabase Auth.
    const { aal } = decodePayload(token);
    req.actor = await loadActor(data.user.id, { channel: 'api', aal, ip: req.ip, email: data.user.email });
    req.accessToken = token;
    next();
  } catch (e) {
    next(e);
  }
}

export function requireAuth(req, _res, next) {
  if (!req.actor?.userId) {
    audit(req.actor ?? { ...ANONYMOUS, ip: req.ip }, 'auth.unauthenticated', 'route', req.originalUrl).catch(() => {});
    return next(unauthorized());
  }
  next();
}

/** Admin routes: role from DB + MFA (aal2) unless explicitly disabled for local dev. */
export function requireAdminRoute(req, _res, next) {
  if (!req.actor?.userId) return next(unauthorized());
  if (req.actor.role !== 'admin') {
    audit(req.actor, 'auth.forbidden_admin', 'route', req.originalUrl).catch(() => {});
    return next(forbidden('Administrator role required'));
  }
  if (config.requireAdminMfa && req.actor.aal !== 'aal2') {
    audit(req.actor, 'auth.mfa_required', 'route', req.originalUrl).catch(() => {});
    return next(forbidden('Administrator actions require multi-factor authentication (aal2 session)'));
  }
  next();
}
