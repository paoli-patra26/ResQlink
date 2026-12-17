import { scheduleAlertFallback } from './alerts.js';
import { evaluateIncidentFraud } from './fraud.js';

// Lazy: workflow.js imports mcp/server.js, which imports this file (avoid an import cycle).
const queueAssessment = async (...args) => (await import('../agent/workflow.js')).queueAssessment(...args);

/** Post-create side effects shared by REST POST /incidents and the MCP create_incident tool. Never throws. */
export async function afterIncidentCreated(inc, actor) {
  // Queue the AI assessment (a quick DB insert; the model runs in the background).
  let ai = { status: 'not_queued' };
  try { ai = await queueAssessment(inc.id, actor); } catch (e) { console.error('[agent] could not queue assessment:', e.message); }
  // Alert every eligible rescuer even if the AI is slow or fails (no-op if already alerted).
  scheduleAlertFallback(inc.id);
  // Fraud / suspicious-activity check runs in the background; the incident is already saved.
  evaluateIncidentFraud(inc, actor).catch((e) => console.error('[fraud] background check failed', e));
  return ai;
}
