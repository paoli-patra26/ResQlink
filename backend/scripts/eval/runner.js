/**
 * OFFLINE vision-model benchmark runner (used by scripts/vision-eval.js).
 *
 * - Runs the PRODUCTION assessment code (assessWithFreeVisionModels / assessWithOllama) with a ONE-model list,
 *   so there is no fallback to another model or provider: a failure is recorded against the intended model.
 * - Same prompt (buildVisionPrompt), same images, same validation (zod), same repair rule (one repair) and the same
 *   deterministic finalize step as production. Only the JSON enforcement differs, by what each model supports.
 * - READ-ONLY: the database client is wrapped so only SELECT and storage DOWNLOAD exist; images stay in memory.
 * - Sequential. 429 → the production per-model cooldown; the pair is retried once at the end after the cooldown,
 *   and a model that is still rate-limited then is not sent anything more in this run.
 *   A daily free-quota 429, auth or payment error stops the run. A rejected request format stops that model.
 */
import { createHash } from 'node:crypto';
import { assessWithFreeVisionModels } from '../../src/agent/vision/assess.js';
import { assessWithOllama } from '../../src/agent/vision/ollama.js';
import { finalizeAssessment } from '../../src/agent/vision/finalize.js';
import { loadIncidentImages } from '../../src/agent/vision/images.js';
import { cooldownFor } from '../../src/agent/vision/cooldown.js';
import { PROMPT_VERSION } from '../../src/agent/vision/prompt.js';
import { answersOnly } from '../../src/lib/symptoms.js';
import { estimateCost, formatName, responseFormatFor } from './catalog.js';
import { slug } from './registry.js';

const INCIDENT_FIELDS = 'id, external_key, category, incident_subtype, species, animal_count, age_group, description, injury_or_condition, medical_attention_required, reported_symptoms, someone_helping, area_locality, incident_date, incident_time, additional_information, rescue_status, completeness_status, missing_information, ai_photo_consent';

/** Database access limited to SELECT and storage DOWNLOAD. insert/update/upsert/delete/rpc/upload do not exist on it. */
export function readOnlyDb(client) {
  return Object.freeze({
    from: (table) => Object.freeze({ select: (...a) => client.from(table).select(...a) }),
    storage: Object.freeze({ from: (bucket) => Object.freeze({ download: (path) => client.storage.from(bucket).download(path) }) }),
  });
}

/** Load one case read-only: the incident's report fields and its photo(s) through the production image loader. */
export async function loadCase(kase, { dbClient }) {
  const { data: row, error } = await dbClient.from('incidents').select(INCIDENT_FIELDS).eq('id', kase.incident_id).single();
  if (error || !row) return { ok: false, code: 'incident_not_found', reason: `incident ${kase.incident_id} not found` };
  // Same report fields production sends (no reporter identity or contact). Coordinates are not loaded.
  const inc = { ...row, reported_symptoms: answersOnly(row.reported_symptoms), latitude: null, longitude: null };
  // Production loader: reporter AI-photo consent, personal-data flag, type (magic bytes) and size checks.
  const { images, skipped } = await loadIncidentImages(inc, { dbClient });
  const chosen = images.filter((i) => kase.media_ids.includes(i.media_id));
  const missing = kase.media_ids.filter((id) => !chosen.some((i) => i.media_id === id));
  if (missing.length) {
    const why = missing.map((id) => skipped.find((s) => s.media_id === id || s.media_id === null)?.reason ?? 'not returned by the image loader');
    return { ok: false, code: 'image_not_allowed', reason: `photo(s) not usable: ${why.join(', ')}` };
  }
  return { ok: true, inc, images: chosen };
}

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

/** What was actually sent: hash of the instruction text and of each image (proves identical inputs across models). */
export function fingerprint(body) {
  const msg = body?.messages?.[0] ?? {};
  const parts = Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: msg.content ?? '' }];
  const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  const imgs = Array.isArray(msg.content) ? parts.filter((p) => p.type === 'image_url').map((p) => p.image_url.url) : (msg.images ?? []);
  return { prompt_sha256: sha(text), image_sha256: imgs.map((u) => sha(String(u).replace(/^data:[^,]+,/, ''))), image_count: imgs.length };
}

/** fetch wrapper that records each exchange (status, timing, usage, raw reply) without changing it. */
export function recordingFetch(fetchImpl, now) {
  const calls = [];
  const wrapped = async (url, init = {}) => {
    const started = now();
    let body = null;
    try { body = JSON.parse(init.body ?? 'null'); } catch { /* not JSON */ }
    const rec = { n: calls.length + 1, model_requested: body?.model ?? null, response_format: body?.response_format?.type ?? (body?.format ? (typeof body.format === 'object' ? 'json_schema' : body.format) : 'none'), require_parameters: body?.provider?.require_parameters ?? null, ...fingerprint(body) };
    calls.push(rec);
    let res;
    try { res = await fetchImpl(url, init); } catch (e) { Object.assign(rec, { status: 0, error_message: String(e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timeout' : 'network error'), ms: now() - started }); throw e; }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* recorded as non-JSON */ }
    const choice = json?.choices?.[0] ?? {};
    const content = choice.message?.content ?? json?.message?.content ?? null;
    const u = json?.usage ?? null;
    const h = (k) => res.headers?.get?.(k) ?? null;
    Object.assign(rec, {
      status: Number.isInteger(json?.error?.code) ? json.error.code : res.status, ms: now() - started,
      error_message: json?.error ? String(json.error.message ?? '').slice(0, 240) : null,
      retry_after: h('retry-after'), ratelimit_remaining: h('x-ratelimit-remaining'), ratelimit_reset: h('x-ratelimit-reset'),
      response_model: json?.model ?? null, upstream_provider: json?.provider ?? null, finish_reason: choice.finish_reason ?? json?.done_reason ?? null,
      usage: u ? { prompt_tokens: u.prompt_tokens ?? null, completion_tokens: u.completion_tokens ?? null, reasoning_tokens: u.completion_tokens_details?.reasoning_tokens ?? null, cost: u.cost ?? null }
        : json?.prompt_eval_count != null ? { prompt_tokens: json.prompt_eval_count, completion_tokens: json.eval_count ?? null, reasoning_tokens: null, cost: 0 } : null,
      reasoning_chars: String(choice.message?.reasoning ?? json?.message?.thinking ?? '').length,
      raw: Array.isArray(content) ? content.map((p) => p.text ?? '').join('') : content,
    });
    return { ok: res.ok, status: res.status, headers: res.headers, json: async () => { if (json === null) throw new Error('not JSON'); return json; }, text: async () => text };
  };
  return { fetch: wrapped, calls };
}

const isDailyLimit = (call) => call?.status === 429 && /per[- ]?day|daily/i.test(call.error_message ?? '');

/** One model on one case. Returns { row, raw, final }. Never throws for provider errors. */
export async function runPair({ provider, model, capability, kase, loaded, fetchImpl, now }) {
  const rec = recordingFetch(fetchImpl, now);
  const rf = provider === 'openrouter' ? responseFormatFor(capability) : null;
  const started = now();
  const r = provider === 'ollama'
    ? await assessWithOllama(loaded.inc, loaded.images, { fetchImpl: rec.fetch, model: model.id, now })
    : await assessWithFreeVisionModels(loaded.inc, loaded.images, { models: [model.id], fetchImpl: rec.fetch, now, responseFormatFor: () => rf });
  const wallMs = now() - started;
  const usage = rec.calls.reduce((t, c) => ({
    prompt_tokens: t.prompt_tokens + (c.usage?.prompt_tokens ?? 0), completion_tokens: t.completion_tokens + (c.usage?.completion_tokens ?? 0),
    reasoning_tokens: t.reasoning_tokens + (c.usage?.reasoning_tokens ?? 0), reported_cost: c.usage?.cost != null ? (t.reported_cost ?? 0) + c.usage.cost : t.reported_cost,
  }), { prompt_tokens: 0, completion_tokens: 0, reasoning_tokens: 0, reported_cost: null });
  const final = r.ok ? finalizeAssessment(structuredClone(r.output), loaded.inc, { images: loaded.images, modelId: r.model, responseModel: r.responseModel }) : null;
  const row = {
    provider, model: model.id, model_label: model.label, role: model.role, case: kase.key, incident_id: kase.incident_id, media_ids: kase.media_ids,
    at: new Date(started).toISOString(), prompt_version: PROMPT_VERSION, request_format: provider === 'ollama' ? (rec.calls[0]?.response_format ?? 'json') : formatName(rf),
    ok: r.ok, code: r.code ?? null, reason: r.reason ?? null, requests: rec.calls.length, wall_ms: wallMs,
    http: rec.calls.map(({ raw, ...c }) => c),
    first_request_ms: rec.calls[0]?.ms ?? null,
    usage, estimated_cost_usd: provider === 'ollama' ? 0 : estimateCost(usage, capability?.pricing),
    json_valid: r.ok, json_valid_first_reply: r.ok && rec.calls.filter((c) => c.status === 200).length === 1, repaired: r.ok && rec.calls.filter((c) => c.status === 200).length > 1,
    reporter_answers: loaded.inc.reported_symptoms,
    model_output: r.ok ? r.output : null,
    final: final && {
      severity: final.severity, urgency_level: final.urgency_level, model_proposed_severity: final.model_proposed_severity, model_proposed_urgency: final.model_proposed_urgency ?? null,
      requires_human_review: final.requires_human_review, review_queue: final.review_queue, medical_emergency: final.medical_emergency,
      image_quality: final.image_quality, confidence_score: final.confidence_score, visual_red_flags: final.visual_red_flags,
      evidence_parameters: Object.fromEntries(Object.entries(final.evidence_parameters ?? {}).map(([k, v]) => [k, v.status])),
      severity_basis: final.severity_basis, safety_adjustments: final.safety_adjustments,
      ai_insight: final.ai_insight && { text: final.ai_insight.text, severity: final.ai_insight.severity, model_calls: final.ai_insight.model_calls },
    },
  };
  const raw = provider === 'ollama' ? (r.raw ?? []) : rec.calls.map((c) => c.raw ?? `(HTTP ${c.status}${c.error_message ? `: ${c.error_message}` : ''})`);
  return { row, raw, final };
}

/**
 * Run models × cases sequentially (case-major, so a stop affects every model equally).
 * deps: { dbClient (read-only), fetchImpl, now, sleep, log, save(row, raw, final), onProgress(rows) }
 * opts: { provider, maxRequests, delayMs, maxCooldownWaitMs }
 */
export async function runBenchmark({ models, cases, capabilities = {}, deps, opts }) {
  const { provider = 'openrouter', maxRequests = 30, delayMs = 4000, maxCooldownWaitMs = 660_000 } = opts ?? {};
  const { dbClient, fetchImpl, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}, save = async () => {}, onProgress = async () => {} } = deps;
  const rows = [];
  const blocked = new Map(); // model → reason (request format rejected / model gone)
  let stopAll = null;
  let sent = 0;
  const loadedCases = new Map();
  const deferred = [];

  const notRun = (model, kase, reason) => rows.push({ provider, model: model.id, model_label: model.label, role: model.role, case: kase.key, incident_id: kase.incident_id, ok: false, code: 'not_run', reason, requests: 0, http: [] });

  const attempt = async (model, kase, { finalPass = false } = {}) => {
    if (stopAll) return notRun(model, kase, stopAll);
    if (blocked.has(model.id)) return notRun(model, kase, blocked.get(model.id));
    const cap = capabilities[model.id];
    if (provider === 'openrouter' && !cap?.ok) return notRun(model, kase, `pre-flight failed: ${cap?.reason ?? 'not checked'}`);
    if (sent + 2 > maxRequests) { stopAll = `request budget reached (${sent}/${maxRequests} requests sent)`; return notRun(model, kase, stopAll); }
    if (provider === 'openrouter') {
      const cd = cooldownFor(model.id, now());
      if (cd) {
        if (!finalPass) { deferred.push([model, kase]); log(`  ${model.id} × ${kase.key}: model cooling down after a 429; deferred to the end`); return; }
        const wait = cd.until - now();
        if (wait > maxCooldownWaitMs) return notRun(model, kase, `model still cooling down after a 429 (until ${new Date(cd.until).toISOString()})`);
        log(`  waiting ${Math.ceil(wait / 1000)} s for ${model.id} cooldown`);
        await sleep(wait + 1000);
      }
    }
    let loaded = loadedCases.get(kase.key);
    if (!loaded) { loaded = await loadCase(kase, { dbClient }); loadedCases.set(kase.key, loaded); }
    if (!loaded.ok) return notRun(model, kase, `case not loadable: ${loaded.reason}`);

    log(`  ${model.id} × ${kase.key} …`);
    const { row, raw, final } = await runPair({ provider, model, capability: cap, kase, loaded, fetchImpl, now });
    sent += row.requests;
    rows.push(row);
    await save(row, raw, final);
    log(`  → ${row.ok ? `${row.final.model_proposed_severity} → ${row.final.severity.toUpperCase()}` : `FAILED ${row.code}`} · ${row.requests} request(s) · ${(row.wall_ms / 1000).toFixed(1)} s`);

    const last = row.http.at(-1);
    if (isDailyLimit(last)) stopAll = 'daily free-model request limit reached (429); remaining pairs not sent';
    else if (['auth', 'payment'].includes(row.code)) stopAll = `stopped after ${row.code} error (${last?.status ?? '-'})`;
    else if (['invalid_request', 'too_large'].includes(row.code) || (row.code === 'unavailable' && (last?.status === 404 || /no endpoints/i.test(last?.error_message ?? '')))) {
      blocked.set(model.id, `not sent: an earlier request for this model was rejected (${row.code} ${last?.status ?? ''}); invalid configurations are not retried`);
    } else if (row.code === 'rate_limited') {
      // First 429: retry this pair once at the end, after the cooldown. Still 429 after the cooldown: stop this model.
      if (!finalPass) deferred.push([model, kase]);
      else blocked.set(model.id, 'not sent: still rate-limited (429) after waiting out the cooldown; run this model again later');
    }
    await onProgress(rows);
    if (row.requests && delayMs) await sleep(delayMs);
  };

  for (const kase of cases) for (const model of models) await attempt(model, kase);
  for (const [model, kase] of deferred.splice(0)) await attempt(model, kase, { finalPass: true });
  for (const l of loadedCases.values()) if (l.images) for (const img of l.images) img.dataUrl = null; // drop photos from memory
  return { rows, sent, stopped: stopAll };
}

export const pairFile = (kase, model, ext) => `${kase}__${slug(model)}.${ext}`;
