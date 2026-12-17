/**
 * Broadcast incident alerts (in-app notifications via the existing `notifications` table + Supabase Realtime).
 *
 *  - Recipients: rescuers who are verified, active, opted in (incident_alerts_opt_in) and have a linked,
 *    non-suspended rescuer/admin account (never the reporter), narrowed by location:
 *      · incident has coordinates → only those who are available, have free capacity and whose own
 *        service_radius_km covers the incident (find_eligible_rescuers);
 *      · no coordinates → nobody can be judged "nearby", so every such rescuer is alerted rather than no one;
 *      · coordinates but no opted-in rescuer covers them → wider fallback to every such rescuer (recorded as
 *        delivery=wider_fallback, never as a nearby match). A FAILED nearby search never falls back: it throws.
 *  - An alert is information only: it never creates a rescue_assignment and never means the rescuer accepted the case.
 *    Proximity-based offers (services/assignments.js → notify_eligible_rescuers) are unchanged.
 *  - One alert per rescuer per incident (and one escalation): enforced by notifications.dedupe_key (unique).
 *  - Content: incident id, category, locality only (never the street address), the reporter's description with
 *    phone numbers / emails removed, AI provisional severity/urgency + visible warning signs when available,
 *    and the provisional-AI notice. No reporter identity or contact details.
 * No SMS, email or push is sent: only in-app notifications exist.
 */
import { config } from '../config.js';
import { db } from '../supabase.js';
import { audit } from '../lib/audit.js';
import { AGENT_ACTOR } from '../lib/actor.js';
import { categoryLabel, subtypeLabel } from '../lib/categories.js';

export const AI_PROVISIONAL_NOTE = 'AI assessment is provisional and requires human verification.';
export const ALERT_TYPES = { new: 'incident_alert', escalation: 'incident_escalation' };

// Visual warning-sign labels (kept local to avoid importing the AI module graph here).
const SIGN_LABELS = {
  heavy_bleeding: 'heavy bleeding', visible_bleeding: 'visible bleeding', open_wound: 'open wound',
  exposed_bone_or_open_fracture: 'exposed bone / open fracture', abnormal_limb_position: 'abnormal limb position',
  entrapment: 'entrapment', unresponsive_appearance: 'unresponsive appearance', unable_to_stand: 'unable to stand',
  immediate_environmental_hazard: 'immediate environmental hazard',
};

const PHONE_RE = /\+?\d[\d\s().-]{6,}\d/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** Remove phone numbers and email addresses from free text before it goes into a notification. */
export const redactContacts = (s) => String(s ?? '').replace(EMAIL_RE, '[email removed]').replace(PHONE_RE, '[number removed]');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function createAlertRepo(client = () => db()) {
  /** Keep rescuers whose linked account is a non-suspended rescuer/admin profile. */
  async function withAlertableAccount(rs) {
    const linked = rs.filter((r) => r.user_id);
    if (!linked.length) return [];
    const { data: ps } = await client().from('profiles').select('id, role, is_suspended').in('id', linked.map((r) => r.user_id));
    const ok = new Set((ps ?? []).filter((p) => !p.is_suspended && ['rescuer', 'admin'].includes(p.role)).map((p) => p.id));
    return linked.filter((r) => ok.has(r.user_id));
  }
  return {
    async loadIncident(id) {
      const { data, error } = await client().from('incidents')
        .select('id, category, incident_subtype, species, description, area_locality, city, latitude, longitude, reporter_id, rescue_status, operational_priority, needs_urgent_review, created_at')
        .eq('id', id).maybeSingle();
      if (error) throw new Error(`Could not load incident for alert: ${error.code ?? 'db error'}`);
      return data;
    },
    async latestAssessment(id) {
      const { data } = await client().from('ai_assessments').select('id, status, severity, urgency, error, output')
        .eq('incident_id', id).order('created_at', { ascending: false }).limit(1);
      return data?.[0] ?? null;
    },
    /** Opted-in, verified, available rescuers with free capacity whose service_radius_km covers the incident. */
    async nearbyRecipients(inc) {
      if (inc?.latitude == null || inc?.longitude == null) {
        return { recipients: [], excludedCount: 0, reason: 'no_incident_coordinates' };
      }
      const { data: rs, error } = await client().rpc('find_eligible_rescuers', {
        p_lat: inc.latitude,
        p_lng: inc.longitude,
        p_radius_km: 100,
        p_skills: [],
        p_roles: [],
        p_require_available: true,
        p_limit: 50,
      });
      if (error) throw new Error(`Could not list nearby alert recipients: ${error.code ?? 'db error'}`);
      if (!rs?.length) return { recipients: [], excludedCount: 0, reason: 'none_in_range' };
      // find_eligible_rescuers knows nothing about the alert opt-in (it also serves dispatch), so apply it here.
      const { data: opted, error: optError } = await client().from('rescuers').select('id')
        .in('id', rs.map((r) => r.rescuer_id)).eq('incident_alerts_opt_in', true);
      if (optError) throw new Error(`Could not check alert opt-in: ${optError.code ?? 'db error'}`);
      const optedIn = new Set((opted ?? []).map((r) => r.id));
      const willing = rs.filter((r) => optedIn.has(r.rescuer_id));
      const recipients = (await withAlertableAccount(willing)).filter((r) => r.user_id !== inc.reporter_id);
      const reason = recipients.length ? 'ok' : willing.length ? 'none_eligible_profile' : 'none_opted_in';
      return { recipients, excludedCount: rs.length - recipients.length, reason };
    },
    /** Verified + active + opted-in rescuers with a linked, non-suspended rescuer/admin account. */
    async eligibleRecipients() {
      const { data: rs, error } = await client().from('rescuers').select('id, user_id')
        .eq('verification_status', 'Verified').eq('is_active', true).eq('incident_alerts_opt_in', true).not('user_id', 'is', null);
      if (error) throw new Error(`Could not list alert recipients: ${error.code ?? 'db error'}`);
      return withAlertableAccount(rs ?? []);
    },
    /** Insert, silently skipping rows whose dedupe_key already exists. Returns how many were new. */
    async insertAlerts(rows) {
      if (!rows.length) return 0;
      const { data, error } = await client().from('notifications')
        .upsert(rows, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id');
      if (error) throw new Error(`Could not store alerts: ${error.code ?? 'db error'}`);
      return data?.length ?? 0;
    },
    async recentIncidentIds(sinceIso) {
      const { data } = await client().from('incidents').select('id').gte('created_at', sinceIso).limit(200);
      return (data ?? []).map((r) => r.id);
    },
  };
}

let deps = { repo: createAlertRepo(), audit, log: (l) => console.log(l), schedule: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; } };
export function setAlertDepsForTests(patch) { deps = { ...deps, ...patch }; }

export function aiStatusOf(row) {
  if (!row) return 'pending';
  if (['pending', 'processing'].includes(row.status)) return 'pending';
  if (['completed', 'succeeded'].includes(row.status)) {
    if (!row.severity || row.severity === 'unclear') return 'unavailable';
    return 'available';
  }
  return 'unavailable';
}

/** Title + body for one alert. Pure (no I/O) so it can be checked for leaks in tests. */
export function buildAlertContent(inc, assessment, kind = 'new') {
  const cat = `${categoryLabel(inc.category)}${inc.incident_subtype ? ` (${subtypeLabel(inc.incident_subtype)})` : ''}`;
  const animal = inc.species ? String(inc.species) : 'Animal';
  const status = aiStatusOf(assessment);
  const sev = status === 'available' ? assessment.severity : null;
  const urg = status === 'available' ? assessment.urgency : null;
  const signs = status === 'available'
    ? Object.entries(assessment.output?.visual_red_flags ?? {}).filter(([, v]) => v === 'present').map(([k]) => SIGN_LABELS[k] ?? k)
    : [];
  const title = kind === 'escalation'
    ? `ESCALATED to CRITICAL: ${cat}`
    : status === 'available'
      ? `New incident: ${cat} · AI provisional ${sev.toUpperCase()}`
      : status === 'pending'
        ? `New incident: ${cat}`
        : `New incident: ${cat} · Severity assessment unavailable`;
  const insight = status === 'available' ? assessment.output?.ai_insight?.text : null;
  // ai_insight.text embeds the raw reporter description, so redact it too.
  const summaryText = redactContacts(insight || inc.description || '').replace(/\s+/g, ' ').trim() || 'no description';
  const lines = [
    `Incident ${inc.id}`,
    `Animal: ${animal} · Category: ${cat}`,
    `Area: ${inc.area_locality || 'locality not given'}${inc.city ? `, ${inc.city}` : ''}`,
    inc.created_at ? `Reported: ${inc.created_at}` : null,
    `Report: ${clip(summaryText, 280)}`,
    status === 'available'
      ? `AI provisional severity: ${sev?.toUpperCase() ?? 'n/a'} · urgency: ${urg ?? 'n/a'}`
      : status === 'pending'
        ? 'AI assessment: pending'
        : `AI assessment: unavailable — Severity assessment unavailable — manual assessment required${assessment?.error ? ` (${clip(String(assessment.error), 120)})` : ''}`,
    signs.length ? `Visible warning signs (AI-observed): ${signs.join(', ')}` : null,
    inc.operational_priority ? `Current priority: ${inc.operational_priority.toUpperCase()}` : null,
    inc.needs_urgent_review ? 'Needs urgent human review.' : null,
    AI_PROVISIONAL_NOTE,
    'This alert is not an assignment; accepting a rescue is a separate step.',
    `Review: /incidents/${inc.id}/review`,
  ].filter(Boolean);
  return { title: clip(title, 140), body: lines.join('\n'), ai_status: status };
}

/** Every opted-in, verified, active rescuer with an alertable account, minus the reporter. */
async function citywideRecipients(inc) {
  const all = await deps.repo.eligibleRecipients();
  const recipients = all.filter((r) => r.user_id !== inc.reporter_id);
  return { recipients, excludedCount: all.length - recipients.length };
}

/**
 * Who receives the alert, and how they were chosen (`delivery`):
 *  - nearby:                  opted-in rescuers whose service radius covers the incident's coordinates;
 *  - wider_fallback:          the incident has coordinates but no opted-in rescuer covers it, so every opted-in
 *                             rescuer is alerted instead of nobody (they are NOT claimed to be nearby);
 *  - no_coordinates_citywide: nobody can be judged "nearby" without coordinates (locality centres are never used
 *                             for dispatch decisions), so every opted-in rescuer is alerted;
 *  - none:                    no eligible opted-in rescuer exists at all.
 * A failed nearby search throws (no fallback): a database error is not the same as "nobody nearby".
 */
async function selectRecipients(inc) {
  if (inc.latitude != null && inc.longitude != null) {
    const near = await deps.repo.nearbyRecipients(inc);
    if (near.recipients?.length) return { ...near, delivery: 'nearby' };
    const wide = await citywideRecipients(inc);
    return wide.recipients.length
      ? { ...wide, reason: 'wider_fallback', delivery: 'wider_fallback', nearbyReason: near.reason }
      : { ...wide, reason: 'no_eligible_recipients', delivery: 'none', nearbyReason: near.reason };
  }
  const wide = await citywideRecipients(inc);
  return wide.recipients.length
    ? { ...wide, reason: 'no_coordinates_citywide', delivery: 'no_coordinates_citywide' }
    : { ...wide, reason: 'no_eligible_recipients', delivery: 'none' };
}

const DELIVERY_NOTE = {
  wider_fallback: 'Sent to all opted-in rescuers: no opted-in rescuer\'s service area covers this location.',
  no_coordinates_citywide: 'Sent to all opted-in rescuers: this report has no map coordinates.',
};

/**
 * Send (or re-send safely) the alert for one incident to every eligible rescuer (nearby when located).
 * Idempotent: already-alerted rescuers are skipped by the dedupe key.
 */
export async function broadcastIncidentAlert(incidentId, { kind = 'new' } = {}) {
  const type = ALERT_TYPES[kind];
  if (!type) throw new Error(`Unknown alert kind ${kind}`);
  const inc = await deps.repo.loadIncident(incidentId);
  if (!inc) return { recipients: 0, created: 0, reason: 'incident_not_found' };
  const assessment = await deps.repo.latestAssessment(incidentId);
  const content = buildAlertContent(inc, assessment, kind);

  const selection = await selectRecipients(inc);
  const { excludedCount = 0, reason: selectionReason = 'ok', delivery, nearbyReason = null } = selection;
  // One row per account, even if a user were linked to more than one rescuer record.
  const recipients = [...new Map((selection.recipients ?? []).map((r) => [r.user_id, r])).values()];
  const body = DELIVERY_NOTE[delivery] ? `${content.body}\n${DELIVERY_NOTE[delivery]}` : content.body;

  const rows = recipients.map((r) => ({
    recipient_id: r.user_id,
    type,
    title: content.title,
    body,
    incident_id: inc.id,
    channel: 'in_app',
    dedupe_key: `${type}:${inc.id}:${r.user_id}`,
  }));
  const created = await deps.repo.insertAlerts(rows);
  deps.log(`[alerts] incident=${inc.id} release=${kind} ai=${content.ai_status} delivery=${delivery} eligible=${recipients.length} excluded=${excludedCount} created=${created} reason=${selectionReason}${nearbyReason ? ` nearby_reason=${nearbyReason}` : ''}`);
  await deps.audit(AGENT_ACTOR, 'alert.broadcast', 'incident', inc.id, {
    kind,
    ai_status: content.ai_status,
    delivery,
    eligible_count: recipients.length,
    excluded_count: excludedCount,
    created_count: created,
    reason: selectionReason,
    ...(nearbyReason ? { nearby_reason: nearbyReason } : {}),
  }).catch(() => {});
  return { recipients: recipients.length, excluded: excludedCount, created, ai_status: content.ai_status, reason: selectionReason, delivery, nearby_reason: nearbyReason };
}

/** Never let alert problems break the caller (incident creation, assessment). */
export const safeBroadcast = (incidentId, opts) =>
  broadcastIncidentAlert(incidentId, opts).catch((e) => { console.error('[alerts] broadcast failed:', e.message); return { error: e.message }; });

/** If the AI is slow, alert anyway after AI_ALERT_MAX_WAIT_MS (dedupe makes a later alert a no-op). */
export function scheduleAlertFallback(incidentId) {
  return deps.schedule(() => safeBroadcast(incidentId, { kind: 'new' }), config.alertMaxWaitMs);
}

/** After a restart: make sure recent incidents were alerted (timers are in memory). Idempotent. */
export async function alertRecentIncidents(hours = config.alertStartupSweepHours) {
  const ids = await deps.repo.recentIncidentIds(new Date(Date.now() - hours * 3_600_000).toISOString());
  for (const id of ids) await safeBroadcast(id, { kind: 'new' });
  return ids.length;
}
