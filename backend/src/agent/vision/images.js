import { fileTypeFromBuffer } from 'file-type';
import { config } from '../../config.js';
import { db } from '../../supabase.js';

const VISION_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Whether the reporter's choice allows sending photos to the external AI provider. */
export function photoConsentAllows(inc, mode = config.aiPhotoConsentMode) {
  if (inc.ai_photo_consent === false) return false;
  if (mode === 'opt_in') return inc.ai_photo_consent === true;
  return true;
}

/**
 * Load incident photos for the model from the PRIVATE bucket, server-side, as base64 data URLs.
 * Nothing is made public. Skips: photos flagged as containing personal data, non-images,
 * unsupported or mismatched types (checked by magic bytes), and oversize files.
 * Returns { images: [{ media_id, mime, bytes, dataUrl }], skipped: [{ media_id, reason }] }.
 */
export async function loadIncidentImages(inc, { dbClient = db(), max = config.visionMaxImages, maxBytes = config.visionMaxImageBytes } = {}) {
  const skipped = [];
  if (!photoConsentAllows(inc)) return { images: [], skipped: [{ media_id: null, reason: 'reporter_did_not_consent' }] };
  const { data, error } = await dbClient.from('incident_media')
    .select('id, storage_bucket, storage_path, media_type, mime_type, contains_pii, file_size_bytes, created_at')
    .eq('incident_id', inc.id).order('created_at', { ascending: true }).limit(20);
  if (error) throw new Error('Could not list incident media');

  const images = [];
  for (const m of data ?? []) {
    if (images.length >= max) { skipped.push({ media_id: m.id, reason: 'over_image_limit' }); continue; }
    if (m.media_type !== 'image') { skipped.push({ media_id: m.id, reason: `not_an_image (${m.media_type})` }); continue; }
    if (m.contains_pii) { skipped.push({ media_id: m.id, reason: 'flagged_personal_data' }); continue; }
    if (!VISION_MIME.has(m.mime_type)) { skipped.push({ media_id: m.id, reason: `unsupported_type (${m.mime_type})` }); continue; }
    if (m.file_size_bytes && m.file_size_bytes > maxBytes) { skipped.push({ media_id: m.id, reason: 'too_large' }); continue; }
    const { data: blob, error: dlErr } = await dbClient.storage.from(m.storage_bucket).download(m.storage_path);
    if (dlErr || !blob) { skipped.push({ media_id: m.id, reason: 'download_failed' }); continue; }
    const buf = Buffer.from(await blob.arrayBuffer());
    if (buf.length > maxBytes) { skipped.push({ media_id: m.id, reason: 'too_large' }); continue; }
    const detected = await fileTypeFromBuffer(buf);
    if (!detected || !VISION_MIME.has(detected.mime)) { skipped.push({ media_id: m.id, reason: 'content_not_a_supported_image' }); continue; }
    images.push({ media_id: m.id, mime: detected.mime, bytes: buf.length, dataUrl: `data:${detected.mime};base64,${buf.toString('base64')}` });
  }
  return { images, skipped };
}
