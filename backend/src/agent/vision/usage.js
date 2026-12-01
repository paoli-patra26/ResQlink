/**
 * OpenRouter usage accounting, derived ONLY from what this backend recorded in ai_assessments.attempts.
 * "calls" = HTTP requests this backend actually sent (cooldown skips and refused paid models are not requests).
 * Whether a given request (e.g. one answered with 429) counts against OpenRouter's free allowance is NOT known
 * here and is never assumed. No keys, prompts or image data are included.
 */
const NOT_A_REQUEST = new Set(['skipped_cooldown', 'refused_paid_model']);
export const USAGE_NOTE = 'Counts are HTTP requests sent by this backend. Whether each request (including rate-limited ones) counts against the OpenRouter free allowance is not confirmed by the provider.';

export function usageFromAttempts(attempts = [], { startedAt = null, completedAt = null } = {}) {
  const sent = attempts.filter((a) => !NOT_A_REQUEST.has(a.kind));
  const perModel = {};
  for (const a of sent) {
    const m = (perModel[a.model] ??= { calls: 0, successful: 0, failed: 0, rate_limited_429: 0, repairs: 0 });
    m.calls += 1;
    if (a.ok) m.successful += 1; else m.failed += 1;
    if (a.status === 429) m.rate_limited_429 += 1;
    if (a.repair) m.repairs += 1;
  }
  const start = Date.parse(startedAt ?? '');
  const end = Date.parse(completedAt ?? '');
  return {
    total_calls: sent.length,
    calls_per_model: perModel,
    rate_limited_429: sent.filter((a) => a.status === 429).length,
    repair_requests: sent.filter((a) => a.repair).length,
    successful_calls: sent.filter((a) => a.ok).length,
    failed_calls: sent.filter((a) => !a.ok).length,
    skipped_for_cooldown: attempts.filter((a) => a.kind === 'skipped_cooldown').map((a) => a.model),
    duration_ms: Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null,
  };
}

/** Attempt list for operators: model, outcome, status, timing. No message bodies beyond the short provider error. */
export function attemptsForOperators(attempts = []) {
  return attempts.map((a) => ({
    model: a.model, at: a.at ?? null, ok: !!a.ok, kind: a.kind ?? (a.ok ? 'response' : null), status: a.status ?? null,
    repair: !!a.repair, ms: a.ms ?? null, finish_reason: a.finish_reason ?? null, cooldown_until: a.cooldown_until ?? null,
  }));
}

/** Totals across assessments (for the admin usage endpoint and logs). */
export function summariseUsage(rows = []) {
  const byStatus = (s) => rows.filter((r) => (r.status === 'succeeded' ? 'completed' : r.status) === s).length;
  const totals = { total_calls: 0, rate_limited_429: 0, repair_requests: 0, calls_per_model: {} };
  const perAssessment = [];
  for (const r of rows) {
    const u = usageFromAttempts(r.attempts ?? [], { startedAt: r.started_at, completedAt: r.completed_at });
    totals.total_calls += u.total_calls;
    totals.rate_limited_429 += u.rate_limited_429;
    totals.repair_requests += u.repair_requests;
    for (const [model, m] of Object.entries(u.calls_per_model)) {
      const t = (totals.calls_per_model[model] ??= { calls: 0, successful: 0, failed: 0, rate_limited_429: 0, repairs: 0 });
      for (const k of Object.keys(t)) t[k] += m[k];
    }
    perAssessment.push({
      assessment_id: r.id, incident_id: r.incident_id, status: r.status === 'succeeded' ? 'completed' : r.status,
      model_used: r.status === 'completed' || r.status === 'succeeded' ? r.model : null,
      total_calls: u.total_calls, rate_limited_429: u.rate_limited_429, repair_requests: u.repair_requests,
      duration_ms: u.duration_ms, created_at: r.created_at,
    });
  }
  const completed = byStatus('completed');
  return {
    assessments: rows.length,
    completed,
    failed: byStatus('failed'),
    skipped: byStatus('skipped'),
    in_progress: byStatus('pending') + byStatus('processing'),
    ...totals,
    average_calls_per_completed: completed ? Number((perAssessment.filter((p) => p.status === 'completed').reduce((s, p) => s + p.total_calls, 0) / completed).toFixed(2)) : null,
    per_assessment: perAssessment,
    note: USAGE_NOTE,
  };
}

/** One log line per finished assessment (no keys, prompts or image data). */
export function usageLogLine({ incidentId, assessmentId, status, model, usage }) {
  const perModel = Object.entries(usage.calls_per_model).map(([m, v]) => `${m}:${v.calls}${v.rate_limited_429 ? `(429x${v.rate_limited_429})` : ''}`).join(',');
  return `[ai-usage] incident=${incidentId} assessment=${assessmentId} result=${status} model=${model ?? '-'} calls=${usage.total_calls} per_model=${perModel || '-'} 429=${usage.rate_limited_429} repairs=${usage.repair_requests} skipped_cooldown=${usage.skipped_for_cooldown.length} duration_ms=${usage.duration_ms ?? '-'}`;
}
