import { config, isFreeModel } from '../../config.js';
import { openrouterChat, OpenRouterError } from '../openrouter.js';
import { jsonSchemaResponseFormat, ModelAssessmentSchema } from './schema.js';
import { buildRepairPrompt, buildVisionPrompt } from './prompt.js';
import { cooldownFor, markRateLimited } from './cooldown.js';

/**
 * Multimodal assessment with OpenRouter FREE models.
 *
 * Fallback policy:
 *  - Models are tried in order; the next one is used ONLY when the current one is unavailable
 *    (404 / no endpoints / 5xx), rate-limited (429) or timed out / unreachable.
 *  - 5xx / network: one retry on the same model (with backoff) before moving on. 429 / timeout: straight to the next model.
 *  - Auth (401/403), payment (402), invalid request (400/422) and payload too large (413) STOP the chain:
 *    other models would fail the same way and it would waste the free quota.
 *  - Invalid JSON / schema failure: ONE repair request to the same model, then fail (no fallback).
 *  - Hard cap of config.visionMaxHttpCalls requests per assessment. Non-":free" ids are never called.
 *  - A 429 puts that model in cooldown (cooldown.js); while cooling down it is skipped without any request.
 *    If every model is cooling down, no request is made and code 'all_models_cooling_down' is returned.
 *  - responseFormatFor(model) → response_format object or null. Default: strict json_schema for
 *    OPENROUTER_STRUCTURED_OUTPUT_MODELS (Nemotron 3.5 Super VL), json_object for OPENROUTER_JSON_MODE_MODELS, none otherwise.
 *    The offline benchmark passes its own (from the OpenRouter catalogue); the json_schema object is the same shared one.
 *
 * Returns { ok: true, output, model, responseModel, attempts } | { ok: false, code, reason, attempts }.
 */
const defaultResponseFormat = (model) => (config.visionStructuredOutputModels.includes(model) ? jsonSchemaResponseFormat()
  : config.visionJsonModeModels.includes(model) ? { type: 'json_object' } : null);

export async function assessWithFreeVisionModels(inc, images, { fetchImpl, models = config.visionModels, backoffMs = 1500, now = () => Date.now(), responseFormatFor = defaultResponseFormat } = {}) {
  const attempts = [];
  let calls = 0;
  const prompt = buildVisionPrompt(inc, images.length);
  // Text first, then the photo(s), in ONE user message.
  const content = [{ type: 'text', text: prompt }, ...images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } }))];
  let lastFailure = { code: 'unavailable', reason: 'No free model available' };

  for (const model of models) {
    if (!isFreeModel(model)) {
      attempts.push({ model, ok: false, kind: 'refused_paid_model', at: new Date(now()).toISOString() });
      continue;
    }
    const cd = cooldownFor(model, now());
    if (cd) {
      // No request: this model was rate-limited recently.
      attempts.push({ model, ok: false, kind: 'skipped_cooldown', at: new Date(now()).toISOString(), cooldown_until: new Date(cd.until).toISOString() });
      continue;
    }
    const responseFormat = responseFormatFor(model) ?? null;
    const jsonMode = !!responseFormat;
    const request = (messages) => ({
      model,
      messages,
      // Reasoning models spend part of max_tokens on hidden reasoning (seen live: 2,360 of 3,000), so leave room for the JSON.
      max_tokens: config.visionMaxTokens,
      temperature: 0.2,
      ...(jsonMode ? { response_format: responseFormat } : {}),
      provider: { require_parameters: jsonMode, data_collection: config.visionDataCollection, allow_fallbacks: true },
      usage: { include: true },
    });

    // --- call (with one same-model retry for transient server errors) ---
    let res;
    for (let attempt = 0; attempt < 2 && !res; attempt++) {
      if (calls >= config.visionMaxHttpCalls) return { ok: false, code: 'call_cap', reason: 'Per-assessment request cap reached', attempts };
      calls += 1;
      const started = now();
      try {
        res = await openrouterChat(request([{ role: 'user', content }]), { fetchImpl, maxAttempts: 1, timeoutMs: config.visionTimeoutMs });
        attempts.push({ model, ok: true, at: new Date(started).toISOString(), ms: now() - started, response_model: res.model ?? null, cost: res.usage?.cost ?? null, finish_reason: res.choices?.[0]?.finish_reason ?? null });
      } catch (e) {
        const err = e instanceof OpenRouterError ? e : new OpenRouterError('Unexpected error', 0, 'unknown');
        attempts.push({ model, ok: false, at: new Date(started).toISOString(), status: err.status || null, kind: err.kind, ms: now() - started, message: err.message.slice(0, 160), ...(err.retryAfterMs ? { retry_after_ms: err.retryAfterMs } : {}) });
        if (err.kind === 'rate_limited') markRateLimited(model, { retryAfterMs: err.retryAfterMs, now: now(), status: err.status || 429 });
        lastFailure = { code: err.kind, reason: `${model}: ${err.kind}${err.status ? ` (${err.status})` : ''}` };
        if (['auth', 'payment', 'invalid_request', 'too_large', 'unknown'].includes(err.kind)) {
          return { ok: false, code: err.kind, reason: `Request rejected (${err.kind}${err.status ? ` ${err.status}` : ''}); no fallback for this error`, attempts };
        }
        const retrySame = attempt === 0 && ['unavailable', 'network'].includes(err.kind) && err.status !== 404 && !/no endpoints/i.test(err.message);
        if (!retrySame) break; // 429 / timeout / model gone → next model
        await new Promise((r) => setTimeout(r, backoffMs));
      }
    }
    if (!res) continue; // fall back to the next model

    // --- parse + validate (one repair attempt) ---
    const first = extractContent(res);
    if (first.filtered) return { ok: false, code: 'declined', reason: 'Model declined to assess this report', attempts };
    let parsed = validate(first.text);
    if (!parsed.ok && calls < config.visionMaxHttpCalls) {
      calls += 1;
      const started = now();
      try {
        // Repair keeps the full context (same text + images, the previous reply), so a cut-off answer can be completed.
        const issues = first.truncated ? ['the reply was cut off before the JSON was complete; return the complete JSON, more concisely', ...parsed.issues] : parsed.issues;
        const repair = await openrouterChat(request([
          { role: 'user', content },
          { role: 'assistant', content: first.text.slice(0, 8000) || '(empty reply)' },
          { role: 'user', content: buildRepairPrompt(first.text, issues) },
        ]), { fetchImpl, maxAttempts: 1, timeoutMs: config.visionTimeoutMs });
        attempts.push({ model, ok: true, repair: true, at: new Date(started).toISOString(), ms: now() - started, response_model: repair.model ?? null, finish_reason: repair.choices?.[0]?.finish_reason ?? null });
        parsed = validate(extractContent(repair).text);
        if (parsed.ok) res = repair;
      } catch (e) {
        attempts.push({ model, ok: false, repair: true, at: new Date(started).toISOString(), kind: e.kind ?? 'unknown', status: e.status ?? null });
      }
    }
    if (!parsed.ok) {
      return { ok: false, code: 'invalid_output', reason: `Model output failed validation: ${parsed.issues.slice(0, 3).join('; ')}`, attempts };
    }
    return { ok: true, output: parsed.data, model, responseModel: res.model ?? null, attempts };
  }
  if (calls === 0 && attempts.some((a) => a.kind === 'skipped_cooldown')) {
    const retryAt = attempts.filter((a) => a.cooldown_until).map((a) => a.cooldown_until).sort()[0];
    return { ok: false, code: 'all_models_cooling_down', reason: `All free models are cooling down after rate limits; earliest retry ${retryAt}`, retry_at: retryAt, attempts };
  }
  return { ok: false, ...lastFailure, attempts };
}

function extractContent(res) {
  const choice = res.choices?.[0] ?? {};
  const c = choice.message?.content;
  const text = Array.isArray(c) ? c.map((p) => p.text ?? '').join('') : String(c ?? '');
  return { text, filtered: choice.finish_reason === 'content_filter', truncated: choice.finish_reason === 'length' };
}

/** Parse the first JSON object in the reply (tolerates code fences / leading text) and validate with zod. */
export function validate(text) {
  const t = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, issues: ['reply contains no JSON object'] };
  let obj;
  try { obj = JSON.parse(t.slice(start, end + 1)); } catch { return { ok: false, issues: ['reply is not valid JSON'] }; }
  const r = ModelAssessmentSchema.safeParse(obj);
  if (!r.success) return { ok: false, issues: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
  return { ok: true, data: r.data };
}
