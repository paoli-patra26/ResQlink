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
    /** After a restart: processing rows are interrupted (failed); pending rows are returned to be re-queued. */
    async recover(staleMinutes = 15) {
      const cutoff = new Date(Date.now() - staleMinutes * 60_000).toISOString();
      await client().from('ai_assessments')
        .update({ status: 'failed', error: 'Interrupted (server restarted during assessment)', coordination_status: 'skipped', updated_at: new Date().toISOString() })
        .eq('status', 'processing').lt('started_at', cutoff);
      const { data } = await client().from('ai_assessments').select('id, incident_id').eq('status', 'pending').limit(100);
      return data ?? [];
    },
  };
}
