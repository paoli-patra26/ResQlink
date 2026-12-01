/**
 * Pre-flight for the offline benchmark: confirm each OpenRouter model id from the PUBLIC catalogue
 * (GET /models and /models/{id}/endpoints; no API key, no model request, nothing counted against quota).
 * No id is ever substituted: a missing or unsuitable model is reported and skipped.
 */
import { config, isFreeModel } from '../../src/config.js';
import { assessmentJsonSchema, jsonSchemaResponseFormat } from '../../src/agent/vision/schema.js';

export { assessmentJsonSchema };

/**
 * JSON enforcement per model, from what the catalogue says the model's endpoints support:
 *   structured_outputs → json_schema (strict) · response_format only → json_object · neither → prompt-only JSON.
 * The request then sets provider.require_parameters so OpenRouter routes only to endpoints that support it.
 */
export function responseFormatFor(capability) {
  if (capability?.structured_outputs) return jsonSchemaResponseFormat();
  if (capability?.response_format) return { type: 'json_object' };
  return null;
}
export const formatName = (rf) => (rf ? rf.type : 'prompt_only');

/** Capability record for one model id, or { ok: false, reason } (never throws on a missing model). */
export async function checkModel(id, { fetchImpl = globalThis.fetch, catalogue = null } = {}) {
  if (!isFreeModel(id)) return { id, ok: false, reason: 'not a ":free" model; paid models are never called without approval' };
  const list = catalogue ?? (await (await fetchImpl(`${config.openrouterBaseUrl}/models`)).json()).data ?? [];
  const m = list.find((x) => x.id === id);
  if (!m) {
    // Some ids (e.g. a ":free" variant) have their own record but are left out of the list when nothing serves them.
    let rec = null;
    try { rec = (await (await fetchImpl(`${config.openrouterBaseUrl}/models/${id}/endpoints`)).json())?.data ?? null; } catch { /* treated as not found */ }
    if (rec?.id === id) {
      const n = (rec.endpoints ?? []).length;
      return { id, ok: false, image_input: (rec.architecture?.input_modalities ?? []).includes('image'), endpoints: [], reason: n ? 'model not in the catalogue list' : 'model id exists but no provider currently serves it (0 endpoints); not sent' };
    }
    return { id, ok: false, reason: 'model id not found in the OpenRouter catalogue' };
  }
  const inputs = m.architecture?.input_modalities ?? [];
  const params = m.supported_parameters ?? [];
  const pricing = { prompt: Number(m.pricing?.prompt ?? NaN), completion: Number(m.pricing?.completion ?? NaN), image: Number(m.pricing?.image ?? 0), request: Number(m.pricing?.request ?? 0) };
  let endpoints = [];
  try {
    const ep = await (await fetchImpl(`${config.openrouterBaseUrl}/models/${id}/endpoints`)).json();
    endpoints = (ep.data?.endpoints ?? []).map((e) => ({ provider: e.provider_name, status: e.status ?? null, context_length: e.context_length ?? null, max_completion_tokens: e.max_completion_tokens ?? null, supported_parameters: e.supported_parameters ?? [] }));
  } catch { /* endpoint list is informational */ }
  const cap = {
    id, ok: true, name: m.name, context_length: m.context_length ?? null, input_modalities: inputs,
    image_input: inputs.includes('image'), free: pricing.prompt === 0 && pricing.completion === 0,
    structured_outputs: params.includes('structured_outputs'), response_format: params.includes('response_format'),
    reasoning: params.includes('reasoning'), supported_parameters: params, pricing, endpoints,
  };
  if (!cap.image_input) return { ...cap, ok: false, reason: 'model does not accept image input' };
  if (!cap.free) return { ...cap, ok: false, reason: 'model is not priced at $0; not called without approval' };
  if (!endpoints.length) return { ...cap, ok: false, reason: 'no endpoints currently listed for this model' };
  const fmt = responseFormatFor(cap);
  if (fmt && !endpoints.some((e) => e.supported_parameters.includes(fmt.type === 'json_schema' ? 'structured_outputs' : 'response_format'))) {
    return { ...cap, ok: false, reason: `no endpoint supports the ${fmt.type} request format` };
  }
  return cap;
}

/** Estimated cost in USD from the usage OpenRouter returned and the catalogue price (free models → 0). */
export function estimateCost(usage, pricing) {
  if (!usage || !pricing) return null;
  const v = (usage.prompt_tokens ?? 0) * (pricing.prompt || 0) + (usage.completion_tokens ?? 0) * (pricing.completion || 0) + (pricing.request || 0);
  return Number.isFinite(v) ? Number(v.toFixed(6)) : null;
}
