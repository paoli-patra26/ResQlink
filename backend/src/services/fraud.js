import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { config, isFreeModel } from '../config.js';
import { db } from '../supabase.js';
import { requireAdmin } from '../lib/actor.js';
import { audit } from '../lib/audit.js';
import { badRequest, must, notFound } from '../lib/errors.js';
import { boolParam, optText, pageQuery, parse, range, uuid } from '../lib/validate.js';

function resolveProvider() {
  // 'ollama': fraud checks stay rule-based (no silent use of a cloud provider).
  if (config.aiProviderSetting === 'none' || config.aiProviderSetting === 'ollama') return null;
  if (config.aiProviderSetting === 'openrouter') return config.openrouterApiKey ? 'openrouter' : null;
  if (config.aiProviderSetting === 'anthropic') return config.anthropicApiKey ? 'anthropic' : null;
  if (config.openrouterApiKey) return 'openrouter';
  if (config.anthropicApiKey) return 'anthropic';
  return null;
}

export const REVIEW_STATUSES = ['None', 'Pending Review', 'Under Investigation', 'Verified', 'Rejected'];
export const RISK_LEVELS = ['low', 'medium', 'high'];

const MAX_IP_KEYS = 10_000;
const MAX_RECENT_GLOBAL = 100;

/** Bounded in-memory rolling window stores (per-IP and recent global descriptions). */
export function createFraudStore() {
  return {
    byIp: new Map(),
    recentGlobal: [],
  };
}

const defaultStore = createFraudStore();

/** Hash client IP with server-side HMAC secret so raw IPs are never stored or exposed. */
export function hashIp(ip) {
  if (!ip) return null;
  const normalized = String(ip).trim();
  if (!normalized) return null;
  return createHmac('sha256', config.fraudIpHashSecret || 'resqlink-dev-ip-salt')
    .update(normalized)
    .digest('hex');
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

/** Normalized Jaccard token similarity (0..1). */
export function computeTextSimilarity(a, b) {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (!ta.size || !tb.size) return 0;
  let intersection = 0;
  for (const t of ta) {
    if (tb.has(t)) intersection += 1;
  }
  const union = ta.size + tb.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(3));
}

function pruneStore(store, nowMs, windowMs) {
  if (store.byIp.size >= MAX_IP_KEYS) {
    for (const [k, entries] of store.byIp) {
      const fresh = entries.filter((e) => nowMs - e.ts <= windowMs);
      if (fresh.length) store.byIp.set(k, fresh);
      else store.byIp.delete(k);
    }
    if (store.byIp.size >= MAX_IP_KEYS) store.byIp.clear();
  }
  store.recentGlobal = store.recentGlobal.filter((e) => nowMs - e.ts <= windowMs).slice(-MAX_RECENT_GLOBAL);
}

/**
 * Analyze IP submission frequency, short-interval bursts, text similarity,
 * and coordinated same-category/locality patterns within a rolling window.
 */
export function analyzeIpPattern({ ip, incident, nowMs = Date.now(), store = defaultStore, thresholds = config }) {
  const windowMs = (thresholds.fraudWindowMinutes ?? 15) * 60_000;
  const maxReports = thresholds.fraudMaxReportsPerWindow ?? 4;
  const shortIntervalMs = (thresholds.fraudShortIntervalSeconds ?? 45) * 1000;
  const simThreshold = thresholds.fraudSimilarityThreshold ?? 0.72;

  pruneStore(store, nowMs, windowMs);

  const ipHash = hashIp(ip);
  const desc = incident.description || '';
  const reasons = [];
  let score = 0;
  let shortIntervalFlag = false;
  let maxSimilarity = 0;
  const similarIds = new Set();

  // Check global similarity (catches coordinated identical spam across rotating IPs too)
  for (const prev of store.recentGlobal) {
    if (prev.id === incident.id) continue;
    const sim = computeTextSimilarity(desc, prev.description);
    if (sim > maxSimilarity) maxSimilarity = sim;
    if (sim >= simThreshold) {
      similarIds.add(prev.id);
    }
  }

  let countInWindow = 0;
  if (ipHash) {
    const existing = (store.byIp.get(ipHash) ?? []).filter((e) => nowMs - e.ts <= windowMs);
    countInWindow = existing.length + 1;

    if (countInWindow > maxReports) {
      score += 30;
      reasons.push(`High submission frequency from same IP (${countInWindow} reports within ${thresholds.fraudWindowMinutes ?? 15} min)`);
    }

    const lastEntry = existing[existing.length - 1];
    if (lastEntry && nowMs - lastEntry.ts <= shortIntervalMs) {
      shortIntervalFlag = true;
      score += 25;
      reasons.push(`Rapid consecutive submission (${Math.round((nowMs - lastEntry.ts) / 1000)}s after previous report from same IP)`);
    }

    const coordinated = existing.filter(
      (e) => e.category === incident.category && e.area_locality && e.area_locality === incident.area_locality,
    );
    if (coordinated.length >= 2) {
      score += 15;
      reasons.push(`Coordinated pattern from same IP (${coordinated.length + 1} reports for ${incident.category} in ${incident.area_locality})`);
    }

    existing.push({
      id: incident.id,
      ts: nowMs,
      description: desc,
      category: incident.category,
      area_locality: incident.area_locality ?? null,
    });
    store.byIp.set(ipHash, existing);
  }

  if (similarIds.size > 0) {
    score += 30;
    reasons.push(`Highly similar description detected (max similarity ${Math.round(maxSimilarity * 100)}% across ${similarIds.size} recent report(s))`);
  }

  if (incident.id) {
    store.recentGlobal.push({ id: incident.id, ts: nowMs, description: desc });
  }

  return {
    ip_hash: ipHash,
    ip_report_count_window: countInWindow,
    short_interval_flag: shortIntervalFlag,
    similarity_score: maxSimilarity || null,
    similar_incident_ids: [...similarIds],
    ip_risk_score: Math.min(100, score),
    reasons,
    has_similarity_signal: similarIds.size > 0,
  };
}

export const SuspiciousContentSchema = z.object({
  risk_score: z.number().int().min(0).max(100),
  risk_category: z.enum(['low', 'medium', 'high']),
  reasons: z.array(z.string()).max(10),
  similar_report_refs: z.array(z.string()).max(10),
});

/**
 * AI-based suspicious content analysis using existing configured provider (OpenRouter/Anthropic).
 * Gracefully degrades to { ai_status: 'skipped' | 'failed' } if unavailable or timed out.
 */
export async function analyzeSuspiciousContent(incident, recentSnippets = [], fetchImpl = fetch) {
  const activeProvider = resolveProvider();
  if (!activeProvider) {
    return { ai_status: 'skipped', ai_risk_score: null, ai_risk_category: null, ai_reasons: [], similar_report_refs: [] };
  }

  const promptPayload = {
    description: incident.description,
    category: incident.category,
    area_locality: incident.area_locality ?? null,
    medical_attention_required: incident.medical_attention_required,
    recent_reports: recentSnippets.slice(0, 5).map((r) => ({ id: r.id, description: String(r.description || '').slice(0, 200) })),
  };

  const systemPrompt =
    'You are a fraud-triage assistant for ResQLink animal rescue reports. ' +
    'Analyze the report for repetitive/spam text, contradictory details, potentially fabricated claims, or suspicious similarity to recent_reports. ' +
    'Never treat a genuine emergency as fake just because it is brief. Return ONLY JSON: ' +
    '{"risk_score": 0-100, "risk_category": "low|medium|high", "reasons": ["..."], "similar_report_refs": ["id"]}';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(config.aiTimeoutMs ?? 15_000, 15_000));
  try {
    let rawText = '';
    // Free models only: never send OPENROUTER_MODEL if it is empty or a paid id (empty = OpenRouter account default, possibly paid).
    if (activeProvider === 'openrouter' && config.openrouterApiKey && isFreeModel(config.openrouterModel)) {
      const res = await fetchImpl(`${config.openrouterBaseUrl}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${config.openrouterApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: config.openrouterModel,
          temperature: 0.1,
          provider: { require_parameters: true, data_collection: 'deny' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: `<report>\n${JSON.stringify(promptPayload)}\n</report>` },
          ],
        }),
      });
      if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status}`);
      const json = await res.json();
      rawText = json?.choices?.[0]?.message?.content ?? '';
    } else if (activeProvider === 'anthropic' && config.anthropicApiKey) {
      const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'x-api-key': config.anthropicApiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: config.anthropicModel,
          max_tokens: 512,
          system: systemPrompt,
          messages: [{ role: 'user', content: `<report>\n${JSON.stringify(promptPayload)}\n</report>` }],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
      const json = await res.json();
      rawText = json?.content?.[0]?.text ?? '';
    } else {
      return { ai_status: 'skipped', ai_risk_score: null, ai_risk_category: null, ai_reasons: [], similar_report_refs: [] };
    }

    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = SuspiciousContentSchema.safeParse(JSON.parse(cleaned));
    if (!parsed.success) throw new Error('Invalid AI fraud schema');
    return {
      ai_status: 'succeeded',
      ai_risk_score: parsed.data.risk_score,
      ai_risk_category: parsed.data.risk_category,
      ai_reasons: parsed.data.reasons,
      similar_report_refs: parsed.data.similar_report_refs,
    };
  } catch (e) {
    console.warn('[fraud] AI content analysis failed, continuing with IP/similarity signals:', e.message);
    return { ai_status: 'failed', ai_risk_score: null, ai_risk_category: null, ai_reasons: [], similar_report_refs: [] };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Combine IP pattern and AI content signals without double-counting similarity.
 */
export function combineRiskAssessment(ipResult, aiResult, thresholds = config) {
  const mediumThresh = thresholds.fraudMediumRiskThreshold ?? 35;
  const highThresh = thresholds.fraudHighRiskThreshold ?? 70;

  const ipScore = ipResult.ip_risk_score ?? 0;
  const aiScore = aiResult.ai_status === 'succeeded' && aiResult.ai_risk_score != null ? aiResult.ai_risk_score : 0;

  // Avoid double-counting if both IP similarity and AI similarity flagged the same report
  const aiMentionsSimilarity = (aiResult.ai_reasons ?? []).some((r) => /similar|duplicate|identical|repetitive/i.test(r));
  let combined;
  if (ipResult.has_similarity_signal && aiMentionsSimilarity) {
    const ipWithoutSim = Math.max(0, ipScore - 30);
    combined = Math.min(100, Math.round(ipWithoutSim + Math.max(30, aiScore * 0.7)));
  } else if (aiResult.ai_status === 'succeeded') {
    combined = Math.min(100, Math.round(ipScore * 0.6 + aiScore * 0.6));
  } else {
    combined = Math.min(100, ipScore);
  }

  const hasIpSignal = ipScore > 0;
  const hasAiSignal = aiResult.ai_status === 'succeeded' && aiScore >= mediumThresh;
  const detectionSource = hasIpSignal && hasAiSignal ? 'both' : hasIpSignal ? 'ip_pattern' : hasAiSignal ? 'ai_analysis' : 'none';

  const riskLevel = combined >= highThresh ? 'high' : combined >= mediumThresh ? 'medium' : 'low';
  const reviewStatus = combined >= mediumThresh ? 'Pending Review' : 'None';
  const detectionReasons = [...new Set([...(ipResult.reasons ?? []), ...(aiResult.ai_reasons ?? [])])];

  return {
    combined_risk_score: combined,
    risk_level: riskLevel,
    detection_source: detectionSource,
    detection_reasons: detectionReasons,
    review_status: reviewStatus,
  };
}

/**
 * Full pipeline triggered asynchronously on incident creation.
 * Never throws or blocks normal incident submission.
 */
export async function evaluateIncidentFraud(incident, actor, { store = defaultStore, fetchImpl = fetch } = {}) {
  try {
    const ipResult = analyzeIpPattern({ ip: actor?.ip, incident, store });
    const aiResult = await analyzeSuspiciousContent(incident, store.recentGlobal, fetchImpl);
    const combined = combineRiskAssessment(ipResult, aiResult);

    const record = {
      incident_id: incident.id,
      ip_hash: ipResult.ip_hash,
      ip_report_count_window: ipResult.ip_report_count_window,
      short_interval_flag: ipResult.short_interval_flag,
      similarity_score: ipResult.similarity_score,
      similar_incident_ids: ipResult.similar_incident_ids,
      ip_risk_score: ipResult.ip_risk_score,
      ai_risk_score: aiResult.ai_risk_score,
      ai_risk_category: aiResult.ai_risk_category,
      ai_reasons: aiResult.ai_reasons,
      ai_status: aiResult.ai_status,
      combined_risk_score: combined.combined_risk_score,
      risk_level: combined.risk_level,
      detection_source: combined.detection_source,
      detection_reasons: combined.detection_reasons,
      review_status: combined.review_status,
      detected_at: new Date().toISOString(),
    };

    const { data, error } = await db()
      .from('incident_fraud_assessments')
      .upsert(record, { onConflict: 'incident_id' })
      .select('*')
      .single();

    if (error) {
      console.error('[fraud] failed to store assessment:', error.message);
      return null;
    }

    if (combined.review_status === 'Pending Review') {
      await db().from('incidents').update({ flag_for_review: true }).eq('id', incident.id);
      await audit(actor ?? { userId: null, role: 'system', channel: 'system' }, 'fraud.flagged', 'incident', incident.id, {
        risk_score: combined.combined_risk_score,
        risk_level: combined.risk_level,
        detection_source: combined.detection_source,
      });
    }
    return data;
  } catch (e) {
    console.error('[fraud] evaluation failed:', e.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Admin Suspicious Activity Dashboard & Review Workflow
// ---------------------------------------------------------------------------
export const listFraudQuery = pageQuery.extend({
  review_status: z.enum(REVIEW_STATUSES).optional(),
  risk_level: z.enum(RISK_LEVELS).optional(),
  detection_source: z.enum(['ip_pattern', 'ai_analysis', 'both']).optional(),
  flagged_only: boolParam.optional(),
});

export async function listFlaggedIncidents(actor, query = {}) {
  requireAdmin(actor);
  const q = parse(listFraudQuery, query);
  const [from, to] = range(q);

  let req = db()
    .from('incident_fraud_assessments')
    .select(
      'id, incident_id, ip_hash, ip_report_count_window, short_interval_flag, similarity_score, similar_incident_ids, ip_risk_score, ai_risk_score, ai_risk_category, ai_reasons, ai_status, combined_risk_score, risk_level, detection_source, detection_reasons, review_status, reviewed_by, reviewed_at, admin_notes, detected_at, incidents(id, title, category, description, area_locality, rescue_status, verification_status, reported_at, created_at)',
      { count: 'exact' },
    )
    .order('combined_risk_score', { ascending: false })
    .order('detected_at', { ascending: false });

  if (q.review_status) req = req.eq('review_status', q.review_status);
  else if (q.flagged_only !== false) req = req.neq('review_status', 'None');
  if (q.risk_level) req = req.eq('risk_level', q.risk_level);
  if (q.detection_source) req = req.eq('detection_source', q.detection_source);

  const { data, error, count } = await req.range(from, to);
  if (error) must({ error }, 'Could not load suspicious activity');

  return { data: data ?? [], page: q.page, page_size: q.page_size, total: count ?? 0 };
}

export async function getFraudDetail(actor, incidentId) {
  requireAdmin(actor);
  parse(uuid, incidentId);
  const row = must(
    await db()
      .from('incident_fraud_assessments')
      .select('*, incidents(id, title, category, description, area_locality, location_text, rescue_status, verification_status, reported_at)')
      .eq('incident_id', incidentId)
      .maybeSingle(),
    'Could not load fraud assessment',
  );
  if (!row) throw notFound('Suspicious activity record not found');

  let relatedByIp = [];
  if (row.ip_hash) {
    const { data } = await db()
      .from('incident_fraud_assessments')
      .select('incident_id, combined_risk_score, risk_level, review_status, detected_at, incidents(title, area_locality)')
      .eq('ip_hash', row.ip_hash)
      .neq('incident_id', incidentId)
      .order('detected_at', { ascending: false })
      .limit(10);
    relatedByIp = data ?? [];
  }

  return { ...row, related_same_ip: relatedByIp };
}

export const reviewFraudSchema = z.object({
  action: z.enum(['mark_legitimate', 'mark_fraudulent', 'investigate', 'request_verification']),
  admin_notes: optText(1000),
});

const ACTION_MAP = {
  mark_legitimate: { review_status: 'Verified', verification_status: 'Verified', flag_for_review: false },
  mark_fraudulent: { review_status: 'Rejected', verification_status: 'Rejected', rescue_status: 'Closed', flag_for_review: false },
  investigate: { review_status: 'Under Investigation', verification_status: 'Flagged', flag_for_review: true },
  request_verification: { review_status: 'Pending Review', verification_status: 'Unverified', flag_for_review: true },
};

export async function reviewFlaggedIncident(actor, incidentId, input) {
  requireAdmin(actor);
  parse(uuid, incidentId);
  const v = parse(reviewFraudSchema, input);
  const target = ACTION_MAP[v.action];
  if (!target) throw badRequest('Invalid review action');

  const existing = must(
    await db().from('incident_fraud_assessments').select('id, review_status').eq('incident_id', incidentId).maybeSingle(),
    'Could not load fraud record',
  );
  if (!existing) throw notFound('Suspicious activity record not found');

  const inc = must(
    await db().from('incidents').select('verification_status, rescue_status').eq('id', incidentId).maybeSingle(),
    'Could not load incident',
  );
  if (!inc) throw notFound('Incident not found');

  const nowIso = new Date().toISOString();
  const updatedFraud = must(
    await db()
      .from('incident_fraud_assessments')
      .update({
        review_status: target.review_status,
        reviewed_by: actor.userId,
        reviewed_at: nowIso,
        admin_notes: v.admin_notes ?? null,
      })
      .eq('incident_id', incidentId)
      .select('*')
      .single(),
    'Could not update review status',
  );

  const incidentPatch = {
    verification_status: target.verification_status,
    flag_for_review: target.flag_for_review,
    // Same rule as verifyIncident: only a Verified decision records the verifier.
    ...(target.verification_status === 'Verified' ? { verified_by: actor.userId, verified_at: nowIso } : {}),
    ...(target.rescue_status ? { rescue_status: target.rescue_status } : {}),
  };
  await db().from('incidents').update(incidentPatch).eq('id', incidentId);

  if (target.rescue_status === 'Closed' && inc.rescue_status !== 'Closed') {
    await db().from('incident_status_history').insert({
      incident_id: incidentId, field: 'rescue_status', from_value: inc.rescue_status, to_value: 'Closed',
      note: `Fraud review: ${v.action}`, actor_id: actor.userId, channel: actor.channel,
    });
    await db().from('rescue_assignments').update({ status: 'Completed' }).eq('incident_id', incidentId).eq('status', 'Accepted');
    await db().from('rescue_assignments').update({ status: 'Cancelled' }).eq('incident_id', incidentId).eq('status', 'Offered');
  }

  await db().from('incident_status_history').insert({
    incident_id: incidentId,
    field: 'verification_status',
    from_value: inc.verification_status,
    to_value: target.verification_status,
    note: v.admin_notes ? `Fraud review (${v.action}): ${v.admin_notes}` : `Fraud review: ${v.action}`,
    actor_id: actor.userId,
    channel: actor.channel,
  });

  await audit(actor, 'fraud.review', 'incident', incidentId, {
    action: v.action,
    previous_review_status: existing.review_status,
    new_review_status: target.review_status,
    admin_notes: v.admin_notes ?? null,
  });

  return updatedFraud;
}
