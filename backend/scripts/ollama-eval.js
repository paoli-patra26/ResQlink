#!/usr/bin/env node
/**
 * MANUAL evaluation of the local Ollama vision model. Nothing is ever WRITTEN to the database; no OpenRouter call.
 *
 *   node scripts/ollama-eval.js <image> [more images…] [--answers answers.json] [--description "text"]
 *        [--species Dog] [--label case-name] [--out <folder>]
 *   node scripts/ollama-eval.js --media <incident_media id> [--media <id>…] [--label case-name]
 *        READ-ONLY: loads the photo(s) from the private bucket into memory (never saved to disk) and uses that
 *        incident's own report text and answers, exactly like production. Photos flagged as containing personal
 *        data are refused.
 *
 * Writes three files per run into --out (default: <OS temp>/resqlink-ollama-eval):
 *   <label>.raw.txt      the model's raw reply(ies), exactly as returned
 *   <label>.final.json   the backend's final assessment (after the deterministic rules), incl. AI INSIGHT
 *   <label>.meta.json    request settings actually sent (think, num_ctx…), timings, token counts, memory (Ollama /api/ps)
 */
import 'dotenv/config';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { config } from '../src/config.js';
import { assessWithOllama, ollamaRequest } from '../src/agent/vision/ollama.js';
import { finalizeAssessment } from '../src/agent/vision/finalize.js';
import { ReportedSymptomsSchema } from '../src/lib/symptoms.js';

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const mediaIds = [];
for (let i = args.indexOf('--media'); i >= 0; i = args.indexOf('--media')) mediaIds.push(args.splice(i, 2)[1]);
const answersFile = opt('--answers');
const descriptionArg = opt('--description');
const species = opt('--species') ?? null;
const outDir = opt('--out') ?? join(tmpdir(), 'resqlink-ollama-eval');
const files = args.filter((f) => MIME[extname(f).toLowerCase()]);
const labelArg = opt('--label');

if (!config.ollamaModel) { console.error('Set OLLAMA_MODEL (e.g. qwen3.5:4b) in backend/.env'); process.exit(1); }
const answers = answersFile ? ReportedSymptomsSchema.parse(JSON.parse(readFileSync(answersFile, 'utf8'))) : {};
let images = files.slice(0, config.visionMaxImages).map((f, i) => {
  const buf = readFileSync(f);
  if (buf.length > config.visionMaxImageBytes) throw new Error(`${f} is ${buf.length} bytes, over AI_MAX_IMAGE_BYTES (${config.visionMaxImageBytes})`);
  const mime = MIME[extname(f).toLowerCase()];
  return { media_id: `local-${i + 1}`, mime, bytes: buf.length, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
});
let inc = { id: 'manual-eval', category: 'medical_attention', species, animal_count: 1, description: descriptionArg ?? 'Animal reported by a community member (manual evaluation).', medical_attention_required: 'Unsure', reported_symptoms: answers, area_locality: null, latitude: null, longitude: null, rescue_status: 'Reported' };
let defaultLabel = files[0] ? basename(files[0], extname(files[0])) : 'text-only';

if (mediaIds.length) {
  // READ-ONLY bucket access: select + download into memory. No insert/update/delete anywhere.
  const { db } = await import('../src/supabase.js');
  const { fileTypeFromBuffer } = await import('file-type');
  const { answersOnly } = await import('../src/lib/symptoms.js');
  const { data: media, error } = await db().from('incident_media')
    .select('id, incident_id, storage_bucket, storage_path, media_type, mime_type, contains_pii').in('id', mediaIds);
  if (error || !media?.length) { console.error('Media not found'); process.exit(1); }
  if (new Set(media.map((m) => m.incident_id)).size > 1) { console.error('All --media must belong to the same incident'); process.exit(1); }
  images = [];
  for (const m of media.slice(0, config.visionMaxImages)) {
    if (m.media_type !== 'image' || m.contains_pii) { console.error(`Refusing media ${m.id}: ${m.contains_pii ? 'flagged as containing personal data' : 'not an image'}`); process.exit(1); }
    const { data: blob, error: dlErr } = await db().storage.from(m.storage_bucket).download(m.storage_path);
    if (dlErr || !blob) { console.error(`Could not read media ${m.id}`); process.exit(1); }
    const buf = Buffer.from(await blob.arrayBuffer());
    const type = await fileTypeFromBuffer(buf);
    if (!type || !Object.values(MIME).includes(type.mime)) { console.error(`Media ${m.id} is not a supported image`); process.exit(1); }
    if (buf.length > config.visionMaxImageBytes) { console.error(`Media ${m.id} is over AI_MAX_IMAGE_BYTES`); process.exit(1); }
    images.push({ media_id: m.id, mime: type.mime, bytes: buf.length, dataUrl: `data:${type.mime};base64,${buf.toString('base64')}` });
  }
  const { data: row } = await db().from('incidents')
    .select('id, external_key, category, incident_subtype, species, animal_count, age_group, description, injury_or_condition, medical_attention_required, reported_symptoms, someone_helping, area_locality, incident_date, incident_time, additional_information, rescue_status, completeness_status, missing_information')
    .eq('id', media[0].incident_id).single();
  // Same fields production sends; no reporter identity or contact. Coordinates are withheld (not needed here).
  inc = { ...row, reported_symptoms: { ...answersOnly(row.reported_symptoms), ...answers }, latitude: null, longitude: null, ...(descriptionArg ? { description: descriptionArg } : {}) };
  defaultLabel = row.external_key ?? `media-${media[0].id.slice(0, 8)}`;
}
const label = (labelArg ?? defaultLabel).replace(/[^\w.-]+/g, '_');

const sent = ollamaRequest(config.ollamaModel, []);
console.error(`Ollama ${config.ollamaBaseUrl} · model ${config.ollamaModel} · ${images.length} image(s) (${images.map((i) => `${Math.round(i.bytes / 1024)} KB`).join(', ') || '-'}) · ${Object.keys(answers).length} answer(s)`);
console.error(`Request settings: format=${typeof sent.format === 'object' ? 'json-schema (structured output)' : sent.format} · think=${'think' in sent ? sent.think : '(model default)'} · num_ctx=${sent.options.num_ctx} · num_predict=${sent.options.num_predict} · timeout=${config.ollamaTimeoutMs} ms`);

const memory = async () => {
  try {
    const r = await fetch(`${config.ollamaBaseUrl}/api/ps`);
    const j = await r.json();
    return (j.models ?? []).map((m) => ({ name: m.name, size_mb: Math.round(m.size / 1048576), vram_mb: Math.round((m.size_vram ?? 0) / 1048576), context_length: m.context_length ?? null }));
  } catch { return null; }
};

const started = Date.now();
const r = await assessWithOllama(inc, images);
const wallMs = Date.now() - started;
mkdirSync(outDir, { recursive: true });
const meta = { label, model: config.ollamaModel, request_settings: { format: typeof sent.format === 'object' ? 'json_schema' : sent.format, think: sent.think ?? null, ...sent.options }, images: images.map((i) => ({ mime: i.mime, bytes: i.bytes })), answers, wall_ms: wallMs, ok: r.ok, code: r.code ?? null, reason: r.reason ?? null, attempts: r.attempts, ollama_memory_after: await memory(), node_rss_mb: Math.round(process.memoryUsage().rss / 1048576) };
writeFileSync(join(outDir, `${label}.raw.txt`), (r.raw ?? []).map((t, i) => `===== reply ${i + 1} =====\n${t}`).join('\n\n'));
writeFileSync(join(outDir, `${label}.meta.json`), JSON.stringify(meta, null, 2));
console.log(`\nWall time: ${(wallMs / 1000).toFixed(1)} s · requests: ${r.attempts.length}`);
for (const a of r.attempts) console.log(`  ${a.repair ? 'repair ' : 'request'} ${a.ok ? 'ok ' : 'ERR'} ${(a.ms / 1000).toFixed(1)} s · load ${a.load_ms ?? '-'} ms · prompt ${a.prompt_tokens ?? '-'} tok in ${a.prompt_eval_ms ?? '-'} ms · output ${a.output_tokens ?? '-'} tok in ${a.eval_ms ?? '-'} ms · finish ${a.finish_reason ?? a.kind ?? '-'} · thinking ${a.thinking_chars ?? 0} chars`);
console.log(`Ollama memory: ${JSON.stringify(meta.ollama_memory_after)}`);
console.log(`Saved: ${join(outDir, `${label}.raw.txt`)} and ${label}.meta.json`);
if (!r.ok) { console.error(`\nFAILED (${r.code}): ${r.reason}`); process.exit(2); }

const final = finalizeAssessment(r.output, inc, { images, modelId: r.model, responseModel: r.responseModel });
writeFileSync(join(outDir, `${label}.final.json`), JSON.stringify(final, null, 2));
console.log(`Saved: ${label}.final.json`);
console.log(`\nModel proposed: ${final.model_proposed_severity} → FINAL: ${final.severity.toUpperCase()} / ${final.urgency_level} · review: ${final.review_queue} · emergency: ${final.medical_emergency}`);
console.log(`Image quality: ${final.image_quality} · confidence ${final.confidence_score}`);
console.log(`Warning signs present: ${Object.entries(final.visual_red_flags).filter(([, v]) => v === 'present').map(([k]) => k).join(', ') || 'none'} · cannot determine: ${Object.entries(final.visual_red_flags).filter(([, v]) => v === 'cannot_determine').map(([k]) => k).join(', ') || 'none'}`);
console.log('Observations:'); for (const o of final.image_observations) console.log(`  - [${o.basis}] ${o.observation}`);
console.log('\n12 parameters:');
for (const [k, v] of Object.entries(final.evidence_parameters)) console.log(`  ${k.padEnd(26)} ${v.status.padEnd(24)} ${v.visual ? `visual=${v.visual} reporter=${v.reporter}` : `value=${v.value ?? v.count}`}`);
if (final.safety_adjustments.length) { console.log('\nSafety adjustments:'); for (const s of final.safety_adjustments) console.log(`  - ${s}`); }
console.log(`\n${final.ai_insight.label}\n${final.ai_insight.text}\n`);
