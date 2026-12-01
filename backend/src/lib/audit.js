import { db } from '../supabase.js';

/**
 * Append an audit record. Never throws: auditing failures are logged, not fatal,
 * except callers that need guaranteed audit can await and check the result.
 */
export async function audit(actor, action, entityType, entityId, details = {}) {
  try {
    const { error } = await db().from('audit_logs').insert({
      actor_id: actor?.userId ?? null,
      actor_role: actor?.role ?? 'anonymous',
      channel: actor?.channel ?? 'api',
      action,
      entity_type: entityType,
      entity_id: entityId ? String(entityId) : null,
      details,
      ip: actor?.ip ?? null,
    });
    if (error) console.error('[audit] insert failed', error.message);
  } catch (e) {
    console.error('[audit] insert threw', e.message);
  }
}
