import { z } from 'zod';
import { db } from '../supabase.js';
import { must } from '../lib/errors.js';
import { requireUser } from '../lib/actor.js';
import { boolParam, parse, uuid } from '../lib/validate.js';

export async function listNotifications(actor, query) {
  requireUser(actor);
  const q = parse(z.object({ unread_only: boolParam.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }), query);
  let req = db().from('notifications').select('id, type, title, body, incident_id, assignment_id, channel, read_at, created_at')
    .eq('recipient_id', actor.userId).order('created_at', { ascending: false }).limit(q.limit);
  if (q.unread_only) req = req.is('read_at', null);
  const data = must(await req, 'Could not load notifications');
  const { count } = await db().from('notifications').select('id', { count: 'exact', head: true }).eq('recipient_id', actor.userId).is('read_at', null);
  return { data, unread_count: count ?? 0 };
}

export async function markRead(actor, input) {
  requireUser(actor);
  const v = parse(z.object({ ids: z.array(uuid).max(100).optional(), all: z.boolean().optional() }), input);
  let req = db().from('notifications').update({ read_at: new Date().toISOString() }).eq('recipient_id', actor.userId).is('read_at', null);
  if (!v.all) req = req.in('id', v.ids ?? []);
  must(await req, 'Could not update notifications');
  return { ok: true };
}
