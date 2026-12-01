import { db } from '../supabase.js';
import { forbidden, unauthorized } from './errors.js';

/**
 * An "actor" is the server-resolved identity used for every permission check,
 * by both the REST API and the MCP server. Role is always read from the database,
 * never from the request.
 *
 * { userId, role: 'anonymous'|'user'|'rescuer'|'admin'|'system', channel, aal,
 *   rescuer: { id, verification_status, is_active } | null, isVerifiedRescuer, ip }
 */
export const ANONYMOUS = Object.freeze({
  userId: null, role: 'anonymous', channel: 'api', rescuer: null, isVerifiedRescuer: false,
});

/** The AI agent's own identity: can search and send capped notifications, nothing privileged. */
export const AGENT_ACTOR = Object.freeze({
  userId: null, role: 'system', channel: 'agent', rescuer: null, isVerifiedRescuer: false,
});

export async function loadActor(userId, { channel = 'api', aal = null, ip = null, email = null } = {}) {
  const [{ data: profile }, { data: rescuer }] = await Promise.all([
    db().from('profiles').select('id, role, is_suspended, display_name').eq('id', userId).maybeSingle(),
    db().from('rescuers').select('id, verification_status, is_active').eq('user_id', userId).maybeSingle(),
  ]);
  if (!profile) throw unauthorized('Profile not found for this account');
  if (profile.is_suspended) throw forbidden('This account is suspended');
  const role = profile.role;
  return {
    userId,
    email,
    displayName: profile.display_name,
    role,
    channel,
    aal,
    ip,
    rescuer: rescuer ?? null,
    isVerifiedRescuer:
      role === 'rescuer' && !!rescuer && rescuer.verification_status === 'Verified' && rescuer.is_active,
  };
}

export const isAdmin = (a) => a?.role === 'admin';
export const isOperator = (a) => isAdmin(a) || a?.isVerifiedRescuer;
export const isAgent = (a) => a?.role === 'system' && a?.channel === 'agent';

export function requireUser(a) {
  if (!a?.userId) throw unauthorized();
}
export function requireAdmin(a) {
  requireUser(a);
  if (!isAdmin(a)) throw forbidden('Administrator role required');
}
export function requireOperator(a) {
  requireUser(a);
  if (!isOperator(a)) throw forbidden('Verified rescuer or administrator required');
}
