import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db } from '../supabase.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden, must, notFound } from '../lib/errors.js';
import { requireAdmin, requireUser } from '../lib/actor.js';
import { pageQuery, parse, range, text, uuid } from '../lib/validate.js';

export async function listUsers(actor, query) {
  requireAdmin(actor);
  const q = parse(pageQuery.extend({ role: z.enum(['user', 'rescuer', 'admin']).optional() }), query);
  const [from, to] = range(q);
  let req = db().from('profiles').select('id, display_name, role, is_suspended, created_at', { count: 'exact' }).order('created_at', { ascending: false });
  if (q.role) req = req.eq('role', q.role);
  const { data, error, count } = await req.range(from, to);
  if (error) must({ error }, 'Could not list users');
  return { data, page: q.page, page_size: q.page_size, total: count };
}

/**
 * Role changes. 'rescuer' is normally granted by verifying a rescuer profile;
 * an admin cannot change their own role (prevents lock-out / self-escalation games).
 */
export async function setUserRole(actor, userId, input) {
  requireAdmin(actor);
  parse(uuid, userId);
  const v = parse(z.object({ role: z.enum(['user', 'rescuer', 'admin']).optional(), is_suspended: z.boolean().optional() }), input);
  if (userId === actor.userId) throw forbidden('You cannot change your own role or suspension');
  if (v.role === 'rescuer') {
    const { data: r } = await db().from('rescuers').select('verification_status').eq('user_id', userId).maybeSingle();
    if (r?.verification_status !== 'Verified') throw badRequest('Verify the user\'s rescuer profile first (PATCH /api/admin/rescuers/:id/verification)');
  }
  const patch = {};
  if (v.role) patch.role = v.role;
  if (v.is_suspended !== undefined) patch.is_suspended = v.is_suspended;
  if (!Object.keys(patch).length) throw badRequest('Nothing to change');
  const before = must(await db().from('profiles').select('role, is_suspended').eq('id', userId).maybeSingle(), 'Could not load user');
  if (!before) throw notFound('User not found');
  must(await db().from('profiles').update(patch).eq('id', userId), 'Could not update user');
  await audit(actor, 'admin.user_update', 'profile', userId, { before, after: patch });
  return { id: userId, ...before, ...patch };
}

export async function listAuditLogs(actor, query) {
  requireAdmin(actor);
  const q = parse(pageQuery.extend({
    action: z.string().max(60).optional(), entity_type: z.string().max(40).optional(), entity_id: z.string().max(64).optional(),
    channel: z.enum(['api', 'mcp', 'agent', 'system', 'import']).optional(),
  }), query);
  const [from, to] = range(q);
  let req = db().from('audit_logs').select('*', { count: 'exact' }).order('created_at', { ascending: false });
  if (q.action) req = req.eq('action', q.action);
  if (q.entity_type) req = req.eq('entity_type', q.entity_type);
  if (q.entity_id) req = req.eq('entity_id', q.entity_id);
  if (q.channel) req = req.eq('channel', q.channel);
  const { data, error, count } = await req.range(from, to);
  if (error) must({ error }, 'Could not load audit logs');
  return { data, page: q.page, page_size: q.page_size, total: count };
}

// ---------------------------------------------------------------------------
// MCP API keys: a key acts AS its owner, with the owner's current role.
// Only operators (verified rescuers / admins) may create one.
// ---------------------------------------------------------------------------
export const hashKey = (k) => createHash('sha256').update(k).digest('hex');

import { config } from '../config.js';

export async function createMcpKey(actor, input) {
  requireUser(actor);
  if (actor.role !== 'admin' && !actor.isVerifiedRescuer) throw forbidden('Only verified rescuers and administrators can create MCP keys');
  if (actor.role === 'admin' && config.requireAdminMfa && actor.aal !== 'aal2') {
    throw forbidden('Administrator MCP key creation requires multi-factor authentication (aal2 session)');
  }
  const v = parse(z.object({ label: text(60).pipe(z.string().min(1)) }), input);
  const key = `rql_${randomBytes(24).toString('base64url')}`;
  const row = must(await db().from('mcp_api_keys').insert({
    user_id: actor.userId, label: v.label, key_prefix: key.slice(0, 10), key_hash: hashKey(key),
  }).select('id, label, key_prefix, created_at').single(), 'Could not create key');
  await audit(actor, 'mcp.key_create', 'mcp_api_key', row.id);
  return { ...row, api_key: key, warning: 'Store this key now; it is not shown again.' };
}

export async function revokeMcpKey(actor, id) {
  requireUser(actor);
  parse(uuid, id);
  const row = must(await db().from('mcp_api_keys').update({ revoked_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', actor.userId).is('revoked_at', null).select('id').maybeSingle(), 'Could not revoke key');
  if (!row) throw notFound('Key not found');
  await audit(actor, 'mcp.key_revoke', 'mcp_api_key', id);
  return { id, revoked: true };
}

export async function resolveMcpKey(key) {
  if (typeof key !== 'string' || !key.startsWith('rql_') || key.length > 100) return null;
  const { data } = await db().from('mcp_api_keys').select('id, user_id, revoked_at').eq('key_hash', hashKey(key)).maybeSingle();
  if (!data || data.revoked_at) return null;
  await db().from('mcp_api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', data.id);
  return data;
}
