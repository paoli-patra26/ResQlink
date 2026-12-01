/**
 * OpenRouter client (OpenAI-compatible Chat Completions) — server-only.
 * The key is read from backend/.env (OPENROUTER_API_KEY) and only ever sent in the
 * Authorization header to OpenRouter. It is never logged or returned.
 *
 * Used by:
 *  - vision/assess.js: multimodal assessment with FREE models only (own fallback policy).
 *  - coordinateViaOpenRouter: optional LLM for the MCP coordination step (only when OPENROUTER_MODEL is set).
 */
import { config } from '../config.js';
import { reportForModel } from './assessment.js';
import { agentToolList, guardedToolCall } from './tools.js';

export class OpenRouterError extends Error {
  /** kind: 'rate_limited' | 'unavailable' | 'timeout' | 'network' | 'auth' | 'payment' | 'invalid_request' | 'too_large' | 'unknown' */
  constructor(message, status, kind, retryAfterMs = null) {
    super(message);
    this.status = status;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

export function classifyStatus(status, message = '') {
  if (status === 429) return 'rate_limited';
  if (status === 408) return 'timeout';
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'payment';
  if (status === 413) return 'too_large';
  if (status === 404 || /no endpoints|not a valid model|model.*not (found|available)/i.test(message)) return 'unavailable';
  if (status >= 500) return 'unavailable';
  if (status === 400 || status === 422) return 'invalid_request';
  return 'unknown';
}

const RETRYABLE_KINDS = new Set(['rate_limited', 'unavailable', 'timeout', 'network']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * POST /chat/completions. maxAttempts (default 3) retries only transient errors (5xx/timeout/network
 * and, unless retryRateLimit=false, 429). Errors carry .kind for fallback decisions.
 */
export async function openrouterChat(body, { fetchImpl = globalThis.fetch, maxAttempts = 3, timeoutMs = config.aiTimeoutMs, retryRateLimit = true, backoffMs = 500 } = {}) {
  if (!config.openrouterApiKey) throw new OpenRouterError('OPENROUTER_API_KEY not configured', 0, 'auth');
  const headers = {
    Authorization: `Bearer ${config.openrouterApiKey}`,
    'Content-Type': 'application/json',
    'X-Title': config.openrouterAppTitle,
  };
  if (config.openrouterSiteUrl) headers['HTTP-Referer'] = config.openrouterSiteUrl;
  const payload = JSON.stringify({
    ...body,
    model: body.model ?? config.openrouterModel,
    provider: { require_parameters: true, data_collection: 'deny', ...(body.provider ?? {}) },
  });

  let lastErr;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt) await sleep(backoffMs * 2 ** (attempt - 1));
    let res;
    try {
      res = await fetchImpl(`${config.openrouterBaseUrl}/chat/completions`, {
        method: 'POST', headers, body: payload, signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      lastErr = e.name === 'TimeoutError' || e.name === 'AbortError'
        ? new OpenRouterError('OpenRouter request timed out', 0, 'timeout')
        : new OpenRouterError('Could not reach OpenRouter', 0, 'network');
      continue;
    }
    const json = await res.json().catch(() => null);
    // OpenRouter can return 200 with an error object (e.g. upstream provider failure).
    if (res.ok && json && !json.error) return json;
    const status = Number.isInteger(json?.error?.code) ? json.error.code : res.status;
    const msg = String(json?.error?.message ?? `HTTP ${res.status}`).slice(0, 300);
    const ra = Number(res.headers?.get?.('retry-after'));
    lastErr = new OpenRouterError(msg, status, classifyStatus(status, msg), Number.isFinite(ra) && ra > 0 ? ra * 1000 : null);
    if (!RETRYABLE_KINDS.has(lastErr.kind) || (lastErr.kind === 'rate_limited' && !retryRateLimit)) break;
  }
  throw lastErr;
}

/** Optional LLM coordination via OpenRouter: function-calling loop over the agent's MCP tools. */
export async function coordinateViaOpenRouter(inc, assessment, mcp, log, systemPrompt, opts = {}) {
  const tools = (await agentToolList(mcp)).map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  const messages = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: `<incident>\n${JSON.stringify({ incident_id: inc.id, ...reportForModel(inc), rescue_status: inc.rescue_status }, null, 2)}\n</incident>\n<validated_assessment>\n${JSON.stringify(assessment, null, 2)}\n</validated_assessment>\nCoordinate help for this incident.`,
    },
  ];
  const counter = { calls: 0 };
  for (let turn = 0; turn < config.agentMaxToolCalls + 2; turn++) {
    const res = await openrouterChat({ max_tokens: 4000, messages, tools, tool_choice: 'auto' }, opts);
    const choice = res.choices?.[0];
    if (!choice) return { summary: 'The AI returned no answer. A human coordinator should review this incident.', complete: false };
    if (choice.finish_reason === 'content_filter' || choice.message?.refusal) {
      return { summary: 'The AI declined to coordinate this incident. A human coordinator should review it.', complete: false };
    }
    const msg = choice.message ?? {};
    const calls = msg.tool_calls ?? [];
    messages.push({ role: 'assistant', content: msg.content ?? '', ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) {
      const text = typeof msg.content === 'string' ? msg.content.trim() : '';
      return { summary: text || 'No summary produced.', complete: true };
    }
    for (const call of calls) {
      let input;
      try { input = JSON.parse(call.function?.arguments || '{}'); } catch { input = null; }
      const r = input && typeof input === 'object'
        ? await guardedToolCall(mcp, call.function?.name, input, log, counter)
        : { content: 'Invalid JSON arguments; call the tool again with valid JSON.', isError: true };
      messages.push({ role: 'tool', tool_call_id: call.id, content: r.isError ? `ERROR: ${r.content}` : r.content });
    }
  }
  return { summary: 'Stopped after reaching the tool-call limit.', complete: false };
}
