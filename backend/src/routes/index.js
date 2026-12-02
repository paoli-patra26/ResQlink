import { Router } from 'express';
import { snapshot as metricsSnapshot } from '../lib/metrics.js';
import multer from 'multer';
import { config } from '../config.js';
import { requireAdminRoute, requireAuth } from '../middleware/auth.js';
import { agentLimiter, notifyLimiter, reportLimiter, uploadLimiter, writeLimiter } from '../middleware/rateLimit.js';
import * as incidents from '../services/incidents.js';
import * as rescuers from '../services/rescuers.js';
import * as facilities from '../services/facilities.js';
import * as assignments from '../services/assignments.js';
import * as community from '../services/community.js';
import * as adoptions from '../services/adoptions.js';
import * as notifications from '../services/notifications.js';
import * as admin from '../services/admin.js';
import * as fraud from '../services/fraud.js';
import { uploadImage } from '../services/uploads.js';
import { transcribeAndAssessVoiceReport } from '../services/voice.js';
import { getAiUsage, queueAssessment, requestAgentRun } from '../agent/workflow.js';
import * as triage from '../services/triage.js';
import { scheduleAlertFallback } from '../services/alerts.js';
import * as reporterQuestions from '../services/reporterQuestions.js';
import { ANSWER_OPTIONS, MEDICAL_QUESTIONS, OTHER_SYMPTOMS_QUESTION, SITUATION_QUESTION, SYMPTOM_KEYS, SYMPTOM_LABELS, WELFARE_STATUSES } from '../lib/symptoms.js';

export const AI_PHOTO_DISCLOSURE = 'To help rescuers prioritise, your photos and description (without your name or contact details) are sent to an external AI service (OpenRouter, using free AI models) for an automated, provisional assessment. Free AI providers may store or use this data to improve their models. Do not include people, faces, number plates or addresses in photos. You can choose not to share photos with the AI; your report will still be saved and seen by rescuers.';
import { mapLayers } from '../services/map.js';
import { badRequest, notFound } from '../lib/errors.js';
import * as localities from '../services/localities.js';
import { demoIncidents } from '../demo/demoIncidents.js';

const wrap = (status) => (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.status(status).json(out);
  } catch (e) {
    next(e);
  }
};
const h = wrap(200); // read / update / action
const c = wrap(201); // creates a resource

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });
const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxAudioBytes, files: 1 } });

export function apiRouter() {
  const r = Router();

  // ---- health / meta ----
  // `commit` (set by Render on every deploy) shows which backend build is live.
  r.get('/health', h(async () => ({ status: 'ok', time: new Date().toISOString(), commit: (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || null })));
  r.get('/meta', h(async () => ({
    incident_categories: incidents.CATEGORIES,
    incident_category_labels: incidents.CATEGORY_LABELS,
    incident_subtypes: incidents.SUBTYPES,
    incident_subtype_labels: incidents.SUBTYPE_LABELS,
    active_rescue_statuses: incidents.ACTIVE_STATUSES,
    demo_data_enabled: config.demoDataEnabled,
    reported_symptom_keys: SYMPTOM_KEYS,
    reported_symptom_labels: SYMPTOM_LABELS,
    reported_symptom_values: ['yes', 'no', 'unsure'],
    // Two-stage reporter assessment (see API_CONTRACT §3c)
    welfare_statuses: WELFARE_STATUSES,
    situation_question: SITUATION_QUESTION,
    medical_questions: MEDICAL_QUESTIONS.map(({ key, text, polarity }) => ({ key, text, polarity, options: ANSWER_OPTIONS })),
    other_symptoms_question: OTHER_SYMPTOMS_QUESTION,
    ai_photo_consent_mode: config.aiPhotoConsentMode,
    ai_photo_disclosure: AI_PHOTO_DISCLOSURE,
    reporter_safety_note: 'Please do not approach, touch or move an injured animal to answer these questions. "Unsure" is always fine.',
    rescue_statuses: incidents.RESCUE_STATUSES,
    verification_statuses: incidents.VERIFICATION_STATUSES,
    rescuer_types: rescuers.RESCUER_TYPES,
    skills: rescuers.SKILLS,
    facility_types: facilities.FACILITY_TYPES,
    community_post_types: community.POST_TYPES,
    community_post_statuses: community.POST_STATUSES,
    listing_types: adoptions.LISTING_TYPES,
    listing_statuses: adoptions.LISTING_STATUSES,
    help_types: assignments.HELP_TYPES,
    adoption_form_configured: !!config.adoptionFormUrl,
    search_radii_km: config.searchRadiiKm,
  })));

  // ---- me ----
  r.get('/me', requireAuth, h(async (req) => ({
    id: req.actor.userId, email: req.actor.email, display_name: req.actor.displayName, role: req.actor.role,
    is_verified_rescuer: req.actor.isVerifiedRescuer, mfa_level: req.actor.aal,
    rescuer_profile: await rescuers.getOwnRescuer(req.actor),
  })));
  r.get('/me/notifications', requireAuth, h((req) => notifications.listNotifications(req.actor, req.query)));
  r.post('/me/notifications/read', requireAuth, h((req) => notifications.markRead(req.actor, req.body)));
  r.post('/me/mcp-keys', requireAuth, writeLimiter, c((req) => admin.createMcpKey(req.actor, req.body)));
  r.delete('/me/mcp-keys/:id', requireAuth, h((req) => admin.revokeMcpKey(req.actor, req.params.id)));

  // ---- map ----
  r.get('/map/layers', h((req) => mapLayers(req.actor, req.query)));

  // ---- DEMO DATA (synthetic, read-only, never stored or dispatched) ----
  r.get('/demo/incidents', h(async () => {
    if (!config.demoDataEnabled) throw notFound('Demo data is disabled');
    return { is_demo: true, label: 'DEMO DATA — synthetic records with invented locations. Not real incidents.', data: demoIncidents() };
  }));

  // ---- incidents ----
  r.get('/incidents', h((req) => incidents.listIncidents(req.actor, req.query)));
  r.get('/incidents/map', h((req) => incidents.incidentsGeoJSON(req.actor, req.query)));
  r.post('/incidents', requireAuth, reportLimiter, c(async (req) => {
    // 1. Save the incident first. 2. Queue the AI assessment (a quick DB insert; the model runs in the background).
    const inc = await incidents.createIncident(req.actor, req.body);
    let ai = { status: 'not_queued' };
    try { ai = await queueAssessment(inc.id, req.actor); } catch (e) { console.error('[agent] could not queue assessment:', e.message); }
    // Alert every eligible rescuer even if the AI is slow or fails (no-op if already alerted).
    scheduleAlertFallback(inc.id);
    // Fraud / suspicious-activity check runs in the background; the incident is already saved.
    fraud.evaluateIncidentFraud(inc, req.actor).catch((e) => console.error('[fraud] background check failed', e));
    return { ...incidents.toPublicIncident(inc, req.actor), ai_assessment_status: ai.status, ai_assessment_id: ai.assessment_id ?? null };
  }));
  r.get('/incidents/:id', h((req) => incidents.getIncident(req.actor, req.params.id)));
  r.post('/incidents/:id/information', requireAuth, writeLimiter, h((req) => incidents.appendIncidentInfo(req.actor, req.params.id, req.body)));
  r.patch('/incidents/:id/status', requireAuth, writeLimiter, h((req) => incidents.updateIncidentStatus(req.actor, req.params.id, req.body)));
  r.patch('/incidents/:id/verification', requireAuth, writeLimiter, h((req) => incidents.verifyIncident(req.actor, req.params.id, req.body)));
  // Admin-only re-run (failed/skipped or changed inputs); cached otherwise. GET never triggers a model call.
  r.post('/incidents/:id/assessment', requireAuth, agentLimiter, h((req) => requestAgentRun(req.actor, req.params.id)));
  r.get('/incidents/:id/assessments', requireAuth, h((req) => incidents.listAssessments(req.actor, req.params.id)));
  // Human-in-the-loop: rescuer second opinions + operational priority (verified rescuers / admins).
  r.post('/incidents/:id/reviews', requireAuth, writeLimiter, c((req) => triage.submitReview(req.actor, req.params.id, req.body)));
  r.get('/incidents/:id/reviews', requireAuth, h((req) => triage.listReviews(req.actor, req.params.id)));
  // Two-stage reporter assessment: next questions + submit answers (re-evaluates rules without a new AI call).
  r.get('/incidents/:id/questions', requireAuth, h((req) => reporterQuestions.getNextQuestions(req.actor, req.params.id)));
  r.post('/incidents/:id/answers', requireAuth, writeLimiter, h((req) => reporterQuestions.submitAnswers(req.actor, req.params.id, req.body)));
  r.get('/incidents/:id/priority', requireAuth, h((req) => triage.getPriority(req.actor, req.params.id)));
  r.post('/incidents/:id/notify-rescuers', requireAuth, notifyLimiter, h((req) =>
    assignments.notifyEligibleRescuers(req.actor, { ...req.body, incident_id: req.params.id })));
  r.post('/incidents/:id/accept', requireAuth, writeLimiter, h((req) => assignments.acceptIncident(req.actor, req.params.id)));
  r.get('/incidents/:id/nearby', requireAuth, h(async (req) => {
    const inc = await incidents.getIncidentRow(req.params.id);
    if (inc.latitude == null) return { reason: 'NO_COORDINATES', rescuers: [], facilities: [] };
    const skills = req.query.skills ? String(req.query.skills).split(',') : [];
    const [resc, fac] = await Promise.all([
      rescuers.findEligibleRescuers(req.actor, { latitude: inc.latitude, longitude: inc.longitude, skills }),
      facilities.findNearbyFacilities(req.actor, { latitude: inc.latitude, longitude: inc.longitude }),
    ]);
    return { rescuers: resc, facilities: fac };
  }));

  // ---- rescue assignments ----
  r.get('/rescue-assignments', requireAuth, h((req) => assignments.listAssignments(req.actor, req.query)));
  r.post('/rescue-assignments', requireAuth, writeLimiter, c((req) => assignments.offerToRescuer(req.actor, req.body)));
  r.post('/rescue-assignments/:id/accept', requireAuth, writeLimiter, h((req) => assignments.acceptAssignment(req.actor, req.params.id)));
  r.post('/rescue-assignments/:id/decline', requireAuth, writeLimiter, h((req) => assignments.declineAssignment(req.actor, req.params.id, req.body)));

  // ---- rescuers ----
  r.get('/rescuers', h((req) => rescuers.listRescuers(req.actor, req.query)));
  r.post('/rescuers/apply', requireAuth, writeLimiter, c((req) => rescuers.applyAsRescuer(req.actor, req.body)));
  r.get('/rescuers/me', requireAuth, h(async (req) => ({ rescuer: await rescuers.getOwnRescuer(req.actor) })));
  r.patch('/rescuers/me', requireAuth, writeLimiter, h((req) => rescuers.updateOwnRescuer(req.actor, req.body)));
  r.patch('/rescuers/me/alerts', requireAuth, writeLimiter, h((req) => triage.setAlertOptIn(req.actor, req.body)));
  r.post('/rescuers/search', requireAuth, h((req) => rescuers.findEligibleRescuers(req.actor, req.body)));
  r.get('/rescuers/:id', h((req) => rescuers.getRescuer(req.actor, req.params.id)));

  // ---- facilities ----
  r.get('/facilities', h((req) => facilities.listFacilities(req.actor, req.query)));
  r.post('/facilities/search', h((req) => facilities.findNearbyFacilities(req.actor, req.body)));
  r.get('/facilities/:id', h((req) => facilities.getFacility(req.actor, req.params.id)));

  // ---- community help board ----
  r.get('/community/posts', h((req) => community.listPosts(req.actor, req.query)));
  r.post('/community/posts', requireAuth, writeLimiter, c((req) => community.createPost(req.actor, req.body)));
  r.get('/community/posts/:id', h((req) => community.getPost(req.actor, req.params.id)));
  r.patch('/community/posts/:id/status', requireAuth, writeLimiter, h((req) => community.updatePostStatus(req.actor, req.params.id, req.body)));
  r.get('/community/posts/:id/replies', h(async (req) => ({ data: (await community.getPost(req.actor, req.params.id)).replies })));
  r.post('/community/posts/:id/replies', requireAuth, writeLimiter, c((req) => community.createReply(req.actor, req.params.id, req.body)));
  r.patch('/community/posts/:id/replies/:replyId', requireAuth, writeLimiter, h((req) => community.moderateReply(req.actor, req.params.id, req.params.replyId, req.body)));

  // ---- adoptions (discovery only) ----
  r.get('/adoptions', h((req) => adoptions.listListings(req.actor, req.query)));
  r.get('/adoptions/:id', h((req) => adoptions.getListing(req.actor, req.params.id)));

  // ---- uploads ----
  r.post('/uploads', requireAuth, uploadLimiter, upload.single('file'), c(async (req) => {
    const purpose = ['incident', 'community', 'listing'].includes(req.body?.purpose) ? req.body.purpose : 'incident';
    if (purpose === 'listing' && req.actor.role !== 'admin') throw badRequest('Only admins upload listing photos');
    return uploadImage(req.actor, req.file, { purpose });
  }));

  // ---- voice-to-text incident reporting ----
  r.post('/voice/transcribe', requireAuth, uploadLimiter, audioUpload.single('file'), h((req, res) => {
    res.setTimeout(65_000, () => {
      if (!res.headersSent) {
        res.status(504).json({ error: { code: 'REQUEST_TIMEOUT', message: 'Voice transcription timed out' } });
      }
    });
    return transcribeAndAssessVoiceReport(req.actor, req.file);
  }));

  // ---- admin (role from DB + MFA) ----
  const a = Router();
  a.use(requireAdminRoute);
  a.get('/metrics', h(async () => metricsSnapshot()));
  a.get('/users', h((req) => admin.listUsers(req.actor, req.query)));
  a.patch('/users/:id', h((req) => admin.setUserRole(req.actor, req.params.id, req.body)));
  a.get('/rescuers', h((req) => rescuers.listRescuers(req.actor, req.query)));
  a.patch('/rescuers/:id/verification', h((req) => rescuers.verifyRescuer(req.actor, req.params.id, req.body)));
  a.get('/localities', h((req) => localities.listLocalities(req.actor, req.query)));
  a.post('/localities', c((req) => localities.createLocality(req.actor, req.body)));
  a.patch('/localities/:id', h((req) => localities.reviewLocality(req.actor, req.params.id, req.body)));
  // OpenRouter usage from recorded attempts (no keys, prompts or images) + current model cooldowns.
  a.get('/ai-usage', h((req) => getAiUsage(req.actor, req.query)));
  // Admin-confirmed priority (any direction, with a reason; recorded in the priority history).
  a.post('/incidents/:id/priority', h((req) => triage.adminSetPriority(req.actor, req.params.id, req.body)));
  a.get('/audit-logs', h((req) => admin.listAuditLogs(req.actor, req.query)));
  a.get('/suspicious-activity', h((req) => fraud.listFlaggedIncidents(req.actor, req.query)));
  a.get('/suspicious-activity/:incidentId', h((req) => fraud.getFraudDetail(req.actor, req.params.incidentId)));
  a.patch('/suspicious-activity/:incidentId', h((req) => fraud.reviewFlaggedIncident(req.actor, req.params.incidentId, req.body)));
  a.post('/facilities', c((req) => facilities.createFacility(req.actor, req.body)));
  a.patch('/facilities/:id', h((req) => facilities.updateFacility(req.actor, req.params.id, req.body)));
  a.post('/adoptions', c((req) => adoptions.createListing(req.actor, req.body)));
  a.patch('/adoptions/:id', h((req) => adoptions.updateListing(req.actor, req.params.id, req.body)));
  r.use('/admin', a);

  return r;
}
