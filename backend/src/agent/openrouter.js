/**
 * OpenRouter provider for the ResQLink agent (OpenAI-compatible Chat Completions API).
 * Server-only: the key is read from backend/.env (OPENROUTER_API_KEY) and is never
 * logged, returned or sent anywhere except the Authorization header to OpenRouter.
 *
 * - Assessment: structured output (json_schema, strict) → validated with zod.
 * - Coordination: function calling over the same MCP tools and guards as the Anthropic path.
 * Requests ask OpenRouter to route only to providers that support every parameter
 * we send (tools / response_format) and that do not collect data for training.
 */
import { z } from 'zod';
import { config } from '../config.js';
import { ASSESSMENT_SYSTEM, AssessmentSchema, reportForModel } from './assessment.js';
import { agentToolList, guardedToolCall } from './tools.js';

export class OpenRouterError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** POST /chat/completions with timeout and up to 2 retries on transient errors. */
export async function openrouterChat(body, { fetchImpl = globalThis.fetch } = {}) {
  if (!config.openrouterApiKey) throw new OpenRouterError('OPENROUTER_API_KEY not configured', 0);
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
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(500 * 2 ** (attempt - 1));
    let res;
    try {
      res = await fetchImpl(`${config.openrouterBaseUrl}/chat/completions`, {
        method: 'POST', headers, body: payload, signal: AbortSignal.timeout(config.aiTimeoutMs),
      });
    } catch (e) {
      lastErr = new OpenRouterError(e.name === 'TimeoutError' ? 'OpenRouter request timed out' : 'Could not reach OpenRouter', 0);
      continue;
    }
    const json = await res.json().catch(() => null);
    if (res.ok && json && !json.error) return json;
    const status = json?.error?.code && Number.isInteger(json.error.code) ? json.error.code : res.status;
    // Message from OpenRouter only (it never echoes the key); trimmed for logs.
    lastErr = new OpenRouterError(String(json?.error?.message ?? `HTTP ${res.status}`).slice(0, 300), status);
    if (!RETRYABLE.has(status)) break;
  }
  throw lastErr;
}

/** JSON Schema for strict structured output: drop keywords some providers reject; zod re-validates. */
export function strictJsonSchema(schema) {
  const json = z.toJSONSchema(schema);
  const strip = (o) => {
    if (Array.isArray(o)) return o.map(strip);
    if (!o || typeof o !== 'object') return o;
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      if (['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'pattern', 'format'].includes(k)) continue;
      out[k] = strip(v);
    }
    return out;
  };
  return strip(json);
}

function parseJsonContent(content) {
  const text = Array.isArray(content) ? content.map((p) => p.text ?? '').join('') : String(content ?? '');
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(cleaned);
}

/** Step 1 via OpenRouter. Same contract as the Anthropic path: { ok, assessment, model } | { ok:false, reason }. */
export async function assessViaOpenRouter(inc, imageBase64, opts = {}) {
  const userContent = [{ type: 'text', text: `<report>\n${JSON.stringify(reportForModel(inc), null, 2)}\n</report>\nAssess this report.` }];
  if (imageBase64) userContent.push({ type: 'image_url', image_url: { url: `data:${imageBase64.mime};base64,${imageBase64.data}` } });
  try {
    const res = await openrouterChat({
      max_tokens: 8000,
      messages: [{ role: 'system', content: ASSESSMENT_SYSTEM }, { role: 'user', content: userContent }],
      response_format: { type: 'json_schema', json_schema: { name: 'incident_assessment', strict: true, schema: strictJsonSchema(AssessmentSchema) } },
    }, opts);
    const choice = res.choices?.[0];
    if (!choice) return { ok: false, reason: 'AI provider returned no answer' };
    if (choice.finish_reason === 'content_filter' || choice.message?.refusal) return { ok: false, reason: 'Model declined to assess this report' };
    let parsed;
    try { parsed = parseJsonContent(choice.message?.content); } catch { return { ok: false, reason: `No valid structured output (finish_reason: ${choice.finish_reason ?? 'unknown'})` }; }
    const check = AssessmentSchema.safeParse(parsed);
    if (!check.success) return { ok: false, reason: 'Model output failed validation' };
    return { ok: true, assessment: check.data, model: res.model ?? config.openrouterModel };
  } catch (e) {
    console.error('[agent] OpenRouter assessment failed:', e.status ?? '', e.message);
    return { ok: false, reason: e instanceof OpenRouterError ? `AI provider error (${e.status || 'network'})` : 'AI provider unavailable' };
  }
}

/** Step 2 via OpenRouter: function-calling loop over the agent's MCP tools. */
export async function coordinateViaOpenRouter(inc, assessment, mcp, log, systemPrompt, opts = {}) {
  const tools = (await agentToolList(mcp)).map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  const messages = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: `<incident>\n${JSON.stringify({ incident_id: inc.id, ...reportForModel(inc), rescue_status: inc.rescue_status }, null, 2)}\n</incident>\n<assessment>\n${JSON.stringify(assessment, null, 2)}\n</assessment>\nCoordinate help for this incident.`,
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
