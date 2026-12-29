import { createHash } from 'node:crypto';
import { config } from '../../config.js';
import { db } from '../../supabase.js';
import { PROMPT_VERSION } from './prompt.js';

/**
 * Persistence for ai_assessments (server-only table; service-role client).
 * One row per assessment run = history. A partial unique index allows only one
 * pending/processing row per incident, so concurrent triggers cannot double-call the model.
 */
const COLS = 'id, incident_id, status, provider, model, severity, urgency, urgency_level, medical_attention, urgency_reason, confidence, requires_human_review, recommended_help_types, missing_information, rescuer_summary, assessment_mode, images_analysed, input_hash, attempts, output, error, coordination_status, coordination_summary, tool_calls, requested_by, started_at, completed_at, created_at, updated_at';

/** Hash of everything that affects the assessment: same hash = cached result is still valid. */
export function inputHash(inc, mediaIds = []) {
  const relevant = {
    v: PROMPT_VERSION,
    models: config.visionModels,
    f: [inc.category, inc.incident_subtype, inc.description, inc.species, inc.animal_count, inc.age_group,
      inc.injury_or_condition, inc.medical_attention_required, inc.reported_symptoms, inc.someone_helping,
      inc.area_locality, inc.latitude != null, inc.incident_date, inc.incident_time, inc.additional_information, inc.ai_photo_consent],
    media: [...mediaIds].sort(),
  };
  return createHash('sha256').update(JSON.stringify(relevant)).digest('hex');
}

export function createStore(client = () => db()) {
  return {
    async latest(incidentId) {
      const { data, error } = await client().from('ai_assessments').select(COLS)
        .eq('incident_id', incidentId).order('created_at', { ascending: false }).limit(1);
      if (error) throw new Error('Could not load assessment');
      return data?.[0] ?? null;
    },
    async history(incidentId, limit = 20) {
      const { data, error } = await client().from('ai_assessments').select(COLS)
        .eq('incident_id', incidentId).order('created_at', { ascending: false }).limit(limit);
      if (error) throw new Error('Could not load assessments');
      return data ?? [];
    },
    async mediaIds(incidentId) {
      const { data, error } = await client().from('incident_media').select('id').eq('incident_id', incidentId).limit(50);
      if (error) throw new Error('Could not list incident media');
      return (data ?? []).map((m) => m.id);
    },
    /** Returns { row } or { conflict: true } when an active assessment already exists (unique index). */
    async insertPending(incidentId, { requestedBy = null, hash = null } = {}) {
      const { data, error } = await client().from('ai_assessments')
        .insert({ incident_id: incidentId, status: 'pending', requested_by: requestedBy, input_hash: hash, requires_human_review: true })
        .select(COLS).single();
      if (error?.code === '23505') return { conflict: true };
      if (error) throw new Error(`Could not queue assessment: ${error.code ?? 'db error'}`);
      return { row: data };
    },
    /** pending → processing; returns null if someone else already took it. */
    async claim(id) {
      const { data, error } = await client().from('ai_assessments')
        .update({ status: 'processing', started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', id).eq('status', 'pending').select(COLS).maybeSingle();
      if (error) throw new Error('Could not start assessment');
      return data;
    },
    async update(id, patch) {
      const { data, error } = await client().from('ai_assessments')
        .update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('id, status').maybeSingle();
      if (error) throw new Error(`Could not save assessment: ${error.code ?? 'db error'}`);
      return data;
    },
    // ---- Recovery (see workflow.recoverAssessments) ----
    /** Rows still 'processing' that started before the cutoff (or have no start time and were last touched before it). */
    async findStaleProcessing(cutoffIso) {
      const { data, error } = await client().from('ai_assessments').select('id, incident_id, started_at, updated_at, attempts')
        .eq('status', 'processing')
        .or(`started_at.lt.${cutoffIso},and(started_at.is.null,updated_at.lt.${cutoffIso})`)
        .limit(100);
      if (error) throw new Error('Could not list stale assessments');
      return data ?? [];
    },
    /** processing → failed, only if it is STILL processing (a worker that finished meanwhile wins). */
    async markInterrupted(id, error) {
      const now = new Date().toISOString();
      const { data, error: e } = await client().from('ai_assessments')
        .update({ status: 'failed', error, coordination_status: 'skipped', coordination_summary: 'Coordination not run: the assessment was interrupted.', completed_at: now, updated_at: now })
        .eq('id', id).eq('status', 'processing').select('id, incident_id').maybeSingle();
      if (e) throw new Error('Could not mark assessment interrupted');
      return data;
    },
    /** How many runs for this incident ended as "Interrupted" (bounds automatic retries). */
    async countInterrupted(incidentId) {
      const { count, error } = await client().from('ai_assessments').select('id', { count: 'exact', head: true })
        .eq('incident_id', incidentId).eq('status', 'failed').like('error', 'Interrupted%');
      if (error) throw new Error('Could not count interrupted assessments');
      return count ?? 0;
    },
    /**
     * Reports that used (or may have used) paid Claude calls. A run counts from the moment it is reserved, so interrupted
     * runs and timeouts count too; only runs where the API rejected every request (e.g. 401 wrong key) do not.
     */
    async countClaudeRuns() {
      const { data, error } = await client().from('ai_assessments').select('id, attempts').eq('provider', 'anthropic').limit(1000);
      if (error) throw new Error('Could not count Claude assessments');
      const rejected = (r) => r.attempts?.length > 0 && r.attempts.every((a) => !a.ok && a.status != null);
      return (data ?? []).filter((r) => !rejected(r)).length;
    },
    async pendingRows() {
      const { data, error } = await client().from('ai_assessments').select('id, incident_id').eq('status', 'pending').limit(100);
      if (error) throw new Error('Could not list pending assessments');
      return data ?? [];
    },
    /** Attempt logs of recent runs (for rebuilding model cooldowns after a restart, and usage summaries). */
    async usageRows(sinceIso, limit = 500) {
      const { data, error } = await client().from('ai_assessments')
        .select('id, incident_id, status, provider, model, attempts, started_at, completed_at, created_at, updated_at')
        .gte('created_at', sinceIso).order('created_at', { ascending: false }).limit(limit);
      if (error) throw new Error('Could not load AI usage');
      return data ?? [];
    },
  };
}
