import { z } from 'zod';
import { config, isPrivateUrl } from '../../config.js';
import { buildRepairPrompt, buildVisionPrompt } from './prompt.js';
import { validate } from './assess.js';
import { ModelAssessmentSchema } from './schema.js';

/**
 * Structured outputs: Ollama constrains decoding to this JSON Schema (generated from the same zod schema the backend
 * validates with), so a small model cannot emit values outside the allowed enums (seen live with qwen3.5:4b:
 * "unclear" for a visual flag, "present" in a comparison, an invalid comparison item, and an identical reply to the
 * repair request). The prompt is unchanged and every reply is still validated server-side. OLLAMA_STRUCTURED_OUTPUT=false
 * falls back to plain JSON mode.
 */
let formatSchema;
export function ollamaFormat() {
  if (!config.ollamaStructuredOutput) return 'json';
  if (!formatSchema) {
    const { $schema, ...schema } = z.toJSONSchema(ModelAssessmentSchema);
    formatSchema = schema;
  }
  return formatSchema;
}

/**
 * Local vision assessment with Ollama (AI_PROVIDER=ollama, OLLAMA_MODEL, OLLAMA_BASE_URL).
 *
 *  - One model only (OLLAMA_MODEL). There is NO fallback to OpenRouter or any other provider.
 *  - Photos are sent as base64 bytes in the request body (downloaded server-side from the private bucket);
 *    no storage URL, signed URL, API key or reporter identity is ever sent.
 *  - Timeout / connection refused / 5xx: one retry (with backoff). 404 (model not pulled) / 400: no retry.
 *  - Invalid JSON or schema failure: ONE repair request, then fail.
 *  - Hard cap of config.visionMaxHttpCalls requests per assessment.
 * Returns the same shape as the OpenRouter path: { ok, output, model, responseModel, attempts } | { ok: false, code, reason, attempts }.
 */
export class OllamaError extends Error {
  /** kind: 'timeout' | 'network' | 'unavailable' | 'model_not_found' | 'invalid_request' | 'unknown' */
  constructor(message, status, kind) {
    super(message);
    this.status = status;
    this.kind = kind;
  }
}

export async function ollamaChat(body, { fetchImpl = globalThis.fetch, timeoutMs = config.ollamaTimeoutMs, baseUrl = config.ollamaBaseUrl } = {}) {
  // Defence in depth (startup also checks): never send photos to a public endpoint unless explicitly allowed.
  if (!config.ollamaAllowRemote && !isPrivateUrl(baseUrl)) throw new OllamaError('OLLAMA_BASE_URL is not a local/private address', 0, 'invalid_request');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${baseUrl}/api/chat`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal,
    });
  } catch (e) {
    throw e?.name === 'AbortError' ? new OllamaError(`Ollama did not answer within ${timeoutMs} ms`, 0, 'timeout')
      : new OllamaError('Ollama is not reachable (is `ollama serve` running?)', 0, 'network');
  } finally {
    clearTimeout(timer);
  }
  let json = null;
  const text = await res.text().catch(() => '');
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const msg = String(json?.error ?? text ?? '').slice(0, 200);
    if (res.status === 404 || /not found|pull/i.test(msg)) throw new OllamaError(`Model not available in Ollama: ${msg}`, res.status, 'model_not_found');
    if (res.status >= 500) throw new OllamaError(`Ollama error ${res.status}: ${msg}`, res.status, 'unavailable');
    throw new OllamaError(`Ollama rejected the request (${res.status}): ${msg}`, res.status, 'invalid_request');
  }
  if (!json?.message) throw new OllamaError('Ollama returned an unexpected response', res.status, 'unknown');
  return json;
}

const base64Of = (img) => String(img.dataUrl ?? '').replace(/^data:[^,]*;base64,/, '');

/** The exact request body sent to Ollama (exported so the manual evaluation can show what was sent). */
export function ollamaRequest(model, messages) {
  return {
    model, messages, stream: false, format: ollamaFormat(),
    // num_ctx: Ollama's default context (4096) is smaller than prompt + JSON reply (seen live: 2,620 + 1,476 = 4,096 → cut off).
    options: { temperature: 0.2, num_ctx: config.ollamaNumCtx, num_predict: Math.min(config.visionMaxTokens, config.ollamaNumCtx) },
    ...(config.ollamaThink === null ? {} : { think: config.ollamaThink }),
  };
}

export async function assessWithOllama(inc, images, { fetchImpl, model = config.ollamaModel, backoffMs = 1500, now = () => Date.now() } = {}) {
  const attempts = [];
  if (!model) return { ok: false, code: 'not_configured', reason: 'OLLAMA_MODEL is not set', attempts };
  let calls = 0;
  const user = { role: 'user', content: buildVisionPrompt(inc, images.length), ...(images.length ? { images: images.map(base64Of) } : {}) };
  const request = (messages) => ollamaRequest(model, messages);
  const record = (started, extra) => attempts.push({ model, provider: 'ollama', at: new Date(started).toISOString(), ms: now() - started, ...extra });
  const timing = (r) => ({
    finish_reason: r.done_reason ?? null, prompt_tokens: r.prompt_eval_count ?? null, output_tokens: r.eval_count ?? null,
    load_ms: r.load_duration ? Math.round(r.load_duration / 1e6) : null,
    prompt_eval_ms: r.prompt_eval_duration ? Math.round(r.prompt_eval_duration / 1e6) : null,
    eval_ms: r.eval_duration ? Math.round(r.eval_duration / 1e6) : null,
    thinking_chars: r.message?.thinking ? r.message.thinking.length : 0,
  });

  let res;
  for (let attempt = 0; attempt < 2 && !res; attempt++) {
    if (calls >= config.visionMaxHttpCalls) return { ok: false, code: 'call_cap', reason: 'Per-assessment request cap reached', attempts };
    calls += 1;
    const started = now();
    try {
      res = await ollamaChat(request([user]), { fetchImpl });
      record(started, { ok: true, ...timing(res) });
    } catch (e) {
      const err = e instanceof OllamaError ? e : new OllamaError('Unexpected error', 0, 'unknown');
      record(started, { ok: false, status: err.status || null, kind: err.kind, message: err.message.slice(0, 160) });
      if (attempt === 0 && ['timeout', 'network', 'unavailable'].includes(err.kind)) { await new Promise((r) => setTimeout(r, backoffMs)); continue; }
      return { ok: false, code: err.kind, reason: `Ollama (${model}): ${err.message}`, attempts };
    }
  }
  if (!res) return { ok: false, code: 'unavailable', reason: `Ollama (${model}) unavailable`, attempts };

  const first = String(res.message?.content ?? '');
  let parsed = validate(first);
  const raw = [first];
  if (!parsed.ok && calls < config.visionMaxHttpCalls) {
    calls += 1;
    const started = now();
    try {
      const issues = res.done_reason === 'length' ? ['the reply was cut off before the JSON was complete; return the complete JSON, more concisely', ...parsed.issues] : parsed.issues;
      const repair = await ollamaChat(request([user, { role: 'assistant', content: first.slice(0, 8000) || '(empty reply)' }, { role: 'user', content: buildRepairPrompt(first, issues) }]), { fetchImpl });
      record(started, { ok: true, repair: true, ...timing(repair) });
      raw.push(String(repair.message?.content ?? ''));
      parsed = validate(raw.at(-1));
      if (parsed.ok) res = repair;
    } catch (e) {
      record(started, { ok: false, repair: true, kind: e.kind ?? 'unknown', status: e.status ?? null });
    }
  }
  if (!parsed.ok) return { ok: false, code: 'invalid_output', reason: `Model output failed validation: ${parsed.issues.slice(0, 3).join('; ')}`, attempts, raw };
  return { ok: true, output: parsed.data, model, responseModel: res.model ?? model, attempts, raw };
}
