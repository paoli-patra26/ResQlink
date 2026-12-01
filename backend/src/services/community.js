import { z } from 'zod';
import { db } from '../supabase.js';
import { audit } from '../lib/audit.js';
import { conflict, forbidden, must, notFound } from '../lib/errors.js';
import { isAdmin, isOperator, requireUser } from '../lib/actor.js';
import { coordsRefinement, lat, lng, optText, pageQuery, parse, range, text, uuid } from '../lib/validate.js';

// Stored values (kept compatible with imported data) -> brief's display labels.
export const POST_TYPES = {
  'Blood Donor': 'Blood donor request',
  Transport: 'Transport assistance',
  Feeder: 'Feeding assistance',
  'Advice / Assistance': 'Guidance / advice',
  Volunteer: 'Volunteer assistance',
  Supplies: 'Supplies / resources',
  Other: 'Other',
};
export const POST_STATUSES = ['Open', 'Partially fulfilled', 'Fulfilled', 'Closed', 'Expired'];

const COLS = 'id, post_type, direction, title, description, species, urgency, location_text, area_locality, city, latitude, longitude, location_precision, needed_by, reported_at, status, verification_status, related_incident_id, creator_id, image_reference, public_contact_note, source_name, created_at, updated_at';

export function toPublicPost(p, viewer) {
  return {
    id: p.id,
    post_type: p.post_type,
    post_type_label: POST_TYPES[p.post_type] ?? p.post_type,
    direction: p.direction,
    title: p.title,
    description: p.description,
    animal_type: p.species,
    urgency: p.urgency,
    location_text: p.location_text,
    area_locality: p.area_locality,
    city: p.city,
    latitude: p.latitude,
    longitude: p.longitude,
    location_precision: p.location_precision,
    needed_by: p.needed_by,
    status: p.status,
    verification_status: p.verification_status,
    related_incident_id: p.related_incident_id,
    public_contact_note: p.public_contact_note,
    is_own_post: !!viewer?.userId && p.creator_id === viewer.userId,
    created_at: p.reported_at ?? p.created_at,
    updated_at: p.updated_at,
    reply_count: p.reply_count,
  };
}

export const listPostQuery = pageQuery.extend({
  post_type: z.enum(Object.keys(POST_TYPES)).optional(),
  status: z.enum([...POST_STATUSES, 'In Progress', 'Unknown']).optional(),
  urgency: z.enum(['Critical', 'High', 'Normal', 'Low', 'Unknown']).optional(),
  open_only: z.coerce.boolean().optional(),
  mine: z.coerce.boolean().optional(),
  locality: z.string().max(80).optional(),
});

export async function listPosts(actor, query) {
  const q = parse(listPostQuery, query);
  if (q.mine) requireUser(actor);
  const [from, to] = range(q);
  let req = db().from('community_posts').select(`${COLS}, help_replies(count)`, { count: 'exact' })
    .order('created_at', { ascending: false });
  if (q.post_type) req = req.eq('post_type', q.post_type);
  if (q.status) req = req.eq('status', q.status);
  if (q.open_only) req = req.in('status', ['Open', 'Partially fulfilled']);
  if (q.urgency) req = req.eq('urgency', q.urgency);
  if (q.mine) req = req.eq('creator_id', actor.userId);
  if (q.locality) req = req.ilike('area_locality', `%${q.locality.replace(/[%_,()]/g, '')}%`);
  const { data, error, count } = await req.range(from, to);
  if (error) must({ error }, 'Could not list posts');
  return {
    data: data.map(({ help_replies, ...p }) => toPublicPost({ ...p, reply_count: help_replies?.[0]?.count ?? 0 }, actor)),
    page: q.page, page_size: q.page_size, total: count,
  };
}

async function postRow(id) {
  parse(uuid, id);
  const p = must(await db().from('community_posts').select(COLS).eq('id', id).maybeSingle(), 'Could not load post');
  if (!p) throw notFound('Post not found');
  return p;
}

export async function getPost(actor, id) {
  const p = await postRow(id);
  let req = db().from('help_replies').select('id, reply_text, reply_type, status, sender_id, replied_at, created_at, rescuer_id, rescuers(name, verification_status)')
    .eq('community_post_id', id).order('created_at');
  if (!isAdmin(actor)) req = req.eq('status', 'Active');
  const replies = must(await req, 'Could not load replies');
  const senders = [...new Set(replies.map((r) => r.sender_id).filter(Boolean))];
  const names = new Map();
  if (senders.length) {
    const { data } = await db().from('profiles').select('id, display_name').in('id', senders);
    (data ?? []).forEach((d) => names.set(d.id, d.display_name));
  }
  return {
    ...toPublicPost(p, actor),
    replies: replies.map((r) => ({
      id: r.id, reply_text: r.reply_text, reply_type: r.reply_type, status: r.status,
      sender_name: r.rescuers?.name ?? names.get(r.sender_id) ?? 'Community member',
      sender_is_verified_rescuer: r.rescuers?.verification_status === 'Verified',
      is_own_reply: !!actor?.userId && r.sender_id === actor.userId,
      created_at: r.replied_at ?? r.created_at,
    })),
  };
}

export const createPostSchema = z
  .object({
    post_type: z.enum(Object.keys(POST_TYPES)),
    direction: z.enum(['Request', 'Offer']).default('Request'),
    title: text(140).pipe(z.string().min(3)),
    description: text(4000).pipe(z.string().min(5)),
    animal_type: optText(60),
    urgency: z.enum(['Critical', 'High', 'Normal', 'Low', 'Unknown']).default('Normal'),
    location_text: optText(300),
    area_locality: optText(120),
    latitude: lat.optional().nullable(),
    longitude: lng.optional().nullable(),
    needed_by: z.iso.datetime({ offset: true }).optional().nullable(),
    related_incident_id: uuid.optional().nullable(),
    public_contact_note: optText(300),
    media_id: uuid.optional().nullable(),
  })
  .superRefine(coordsRefinement);

export async function createPost(actor, input) {
  requireUser(actor);
  const v = parse(createPostSchema, input);
  const hasCoords = v.latitude != null;
  let image_reference = null;
  if (v.media_id) {
    const { data: m } = await db().from('incident_media').select('id, storage_path')
      .eq('id', v.media_id).eq('uploaded_by', actor.userId).is('incident_id', null).is('community_post_id', null).maybeSingle();
    if (m) image_reference = m.storage_path;
  }
  const row = must(await db().from('community_posts').insert({
    post_type: v.post_type, direction: v.direction, title: v.title, description: v.description,
    species: v.animal_type ?? null, urgency: v.urgency, location_text: v.location_text ?? null,
    area_locality: v.area_locality ?? null, latitude: hasCoords ? v.latitude : null, longitude: hasCoords ? v.longitude : null,
    location_precision: hasCoords ? 'Exact' : v.location_text || v.area_locality ? 'Approximate' : 'Unknown',
    needed_by: v.needed_by ?? null, related_incident_id: v.related_incident_id ?? null,
    public_contact_note: v.public_contact_note ?? null, image_reference,
    creator_id: actor.userId, status: 'Open', reported_at: new Date().toISOString(),
    completeness_status: 'Sufficient', source_name: 'ResQLink app',
  }).select(COLS).single(), 'Could not create post');
  if (v.media_id && image_reference) await db().from('incident_media').update({ community_post_id: row.id }).eq('id', v.media_id);
  await audit(actor, 'community.post_create', 'community_post', row.id, { post_type: v.post_type });
  return toPublicPost(row, actor);
}

export const postStatusSchema = z.object({ status: z.enum(POST_STATUSES), note: optText(500) });

/** Only the creator or an admin (moderator) can change status. Never set automatically by AI. */
export async function updatePostStatus(actor, id, input) {
  requireUser(actor);
  const v = parse(postStatusSchema, input);
  const p = await postRow(id);
  if (p.creator_id !== actor.userId && !isAdmin(actor)) throw forbidden('Only the post creator or a moderator can change its status');
  const row = must(await db().from('community_posts').update({ status: v.status }).eq('id', id).select(COLS).single(), 'Could not update post');
  await audit(actor, 'community.post_status', 'community_post', id, { from: p.status, to: v.status });
  return toPublicPost(row, actor);
}

export const replySchema = z.object({
  reply_text: text(2000).pipe(z.string().min(1)),
  reply_type: z.enum(['Comment', 'Offer to help']).default('Comment'),
});

export async function createReply(actor, postId, input) {
  requireUser(actor);
  const v = parse(replySchema, input);
  const p = await postRow(postId);
  if (['Closed', 'Expired'].includes(p.status)) throw conflict(`This post is ${p.status} and no longer accepts replies`);
  const row = must(await db().from('help_replies').insert({
    community_post_id: postId, reply_text: v.reply_text, reply_type: v.reply_type, status: 'Active',
    sender_id: actor.userId, rescuer_id: actor.isVerifiedRescuer ? actor.rescuer.id : null,
    replied_at: new Date().toISOString(), source_name: 'ResQLink app',
  }).select('id, reply_text, reply_type, status, created_at').single(), 'Could not post reply');
  if (p.creator_id && p.creator_id !== actor.userId) {
    await db().from('notifications').insert({
      recipient_id: p.creator_id, type: 'system', title: v.reply_type === 'Offer to help' ? 'Someone offered to help' : 'New reply on your post',
      body: `New ${v.reply_type.toLowerCase()} on "${p.title}".`,
    });
  }
  await audit(actor, 'community.reply_create', 'help_reply', row.id, { post_id: postId });
  return row;
}

export const moderateReplySchema = z.object({ status: z.enum(['Active', 'Hidden', 'Removed']) });

export async function moderateReply(actor, postId, replyId, input) {
  requireUser(actor);
  parse(uuid, replyId);
  const v = parse(moderateReplySchema, input);
  const r = must(await db().from('help_replies').select('id, sender_id, community_post_id').eq('id', replyId).eq('community_post_id', postId).maybeSingle(), 'Could not load reply');
  if (!r) throw notFound('Reply not found');
  const ownRemoval = r.sender_id === actor.userId && v.status === 'Removed';
  if (!isAdmin(actor) && !ownRemoval) throw forbidden('Only moderators can hide or restore replies');
  must(await db().from('help_replies').update({ status: v.status, moderated_by: actor.userId }).eq('id', replyId), 'Could not moderate reply');
  await audit(actor, 'community.reply_moderate', 'help_reply', replyId, { status: v.status });
  return { id: replyId, status: v.status };
}

/** Used by the agent / MCP: open community help near a locality or of given types. */
export async function findCommunitySupport(actor, input) {
  const v = parse(z.object({
    post_types: z.array(z.enum(Object.keys(POST_TYPES))).default([]),
    locality: z.string().max(80).optional(),
    limit: z.number().int().min(1).max(50).default(10),
  }), input);
  let req = db().from('community_posts').select(COLS).in('status', ['Open', 'Partially fulfilled'])
    .order('created_at', { ascending: false }).limit(v.limit);
  if (v.post_types.length) req = req.in('post_type', v.post_types);
  if (v.locality) req = req.ilike('area_locality', `%${v.locality.replace(/[%_,()]/g, '')}%`);
  return { results: must(await req, 'Community search failed').map((p) => toPublicPost(p, actor)) };
}

export function canSeeOperationalPosts(actor) {
  return isOperator(actor);
}
