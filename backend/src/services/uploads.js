import { randomUUID } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import { db } from '../supabase.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { badRequest, must } from '../lib/errors.js';
import { requireUser } from '../lib/actor.js';

export const ALLOWED_IMAGE_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

/**
 * Stores an image in the PRIVATE bucket. The declared MIME type is ignored:
 * the real type is detected from the file's magic bytes.
 */
const ALLOWED_PURPOSES = new Set(['incident', 'community', 'listing']);

export async function uploadImage(actor, file, { purpose = 'incident' } = {}) {
  requireUser(actor);
  if (!ALLOWED_PURPOSES.has(purpose)) throw badRequest('Invalid upload purpose');
  if (!file?.buffer?.length) throw badRequest('No file uploaded (field name must be "file")');
  if (file.buffer.length > config.maxUploadBytes) throw badRequest(`File too large (max ${config.maxUploadBytes} bytes)`);
  const detected = await fileTypeFromBuffer(file.buffer);
  if (!detected || !ALLOWED_IMAGE_TYPES.has(detected.mime)) {
    throw badRequest('Only JPEG, PNG or WebP images are accepted');
  }
  const ext = ALLOWED_IMAGE_TYPES.get(detected.mime);
  const folder = purpose === 'community' ? 'community' : purpose === 'listing' ? 'listings' : 'incidents';
  const path = `${folder}/${actor.userId}/${randomUUID()}.${ext}`;

  const { error: upErr } = await db().storage.from(config.storageBucket).upload(path, file.buffer, {
    contentType: detected.mime,
    upsert: false,
  });
  if (upErr) {
    console.error('[upload] storage error', upErr.message);
    throw badRequest('Upload failed');
  }
  const media = must(
    await db().from('incident_media').insert({
      storage_bucket: config.storageBucket,
      storage_path: path,
      original_filename: 'upload.' + ext, // never store the user-supplied filename
      media_type: 'image',
      mime_type: detected.mime,
      file_size_bytes: file.buffer.length,
      uploaded_by: actor.userId,
      source_name: 'ResQLink app',
      matching_confidence: 'High',
      contains_pii: false,
    }).select('id, storage_path, mime_type, file_size_bytes, created_at').single(),
    'Could not record upload',
  );
  await audit(actor, 'media.upload', 'incident_media', media.id, { size: file.buffer.length, mime: detected.mime, purpose });
  const [signed] = await signedUrlsForMedia([{ ...media, storage_bucket: config.storageBucket }]);
  return { ...media, url: signed?.url ?? null, expires_in: config.signedUrlSeconds };
}

export async function signedUrlsForMedia(rows) {
  if (!rows.length) return [];
  const byBucket = new Map();
  for (const r of rows) {
    const b = r.storage_bucket ?? config.storageBucket;
    if (!byBucket.has(b)) byBucket.set(b, []);
    byBucket.get(b).push(r);
  }
  const out = [];
  for (const [bucket, items] of byBucket) {
    const { data, error } = await db().storage.from(bucket).createSignedUrls(items.map((i) => i.storage_path), config.signedUrlSeconds);
    if (error) console.error('[storage] signed url error', error.message);
    items.forEach((i, idx) => out.push({
      id: i.id, media_type: i.media_type, mime_type: i.mime_type,
      url: data?.[idx]?.signedUrl ?? null, expires_in: config.signedUrlSeconds,
    }));
  }
  return out;
}
