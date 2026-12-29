/**
 * Live data: every call to the ResQLink backend API lives here (one place, typed, adapted).
 * Components never call this directly; they use services/*.ts → React Query hooks in queries.ts.
 */
import { http, ApiError } from '@/services/http';
import { INCIDENT_CATEGORY } from '@/config/status';
import type {
  AdoptionListing,
  Assessment,
  AppNotification,
  CommunityPost,
  CurrentUser,
  Facility,
  Incident,
  IncidentDraft,
  IncidentStatus,
  LostFoundListing,
  Rescuer,
  RescuerApplication,
  TimelineEvent,
  VolunteerMatch,
} from '@/types/domain';
import type { ApiAdoption, ApiCommunityPost, ApiFacility, ApiIncident, ApiMe, ApiNotification, ApiQuestionsResponse, ApiRescuer, ApiSubmitAnswersResponse, Page } from './types';
import {
  adoptionFrom,
  animalTo,
  applicationFrom,
  categoryTo,
  facilityFrom,
  incidentFrom,
  lostFoundFrom,
  notificationFrom,
  POST_TO,
  postFrom,
  rescuerFrom,
  severityFrom,
  skillCodes,
  STATUS_TO,
  timelineFrom,
  triTo,
} from './adapters';
import { withEstimate } from './locate';
import { demoActor } from '@/mocks/actor';

const viewer = () => demoActor()?.id;
const viewerRescuer = () => demoActor()?.rescuerId;
const PAGE = { page_size: 100 };
const detailInflight = new Map<string, Promise<{ incident: Incident; raw: ApiIncident }>>();
const estimate = async <T extends { location: Incident['location'] }>(t: T): Promise<T> => ({ ...t, location: await withEstimate(t.location) });

/* ---------------- me ---------------- */

export interface VoiceTranscribeResult {
  transcript: string;
  language?: string | null;
  extracted: {
    incident_category: string;
    animal_type: string;
    animal_count: number | null;
    medical_attention_required: 'yes' | 'no' | 'unsure';
    observed_conditions: { condition: string; evidence: 'reporter_stated' | 'image_visible' | 'ai_inference' }[];
    location_mentioned?: string | null;
    missing_information: string[];
  };
  severity_preview: {
    urgency_level: 'critical' | 'high' | 'medium' | 'low' | 'uncertain';
    urgency_reason: string;
    confidence: number | null;
    requires_human_review: boolean;
    recommended_help_types: string[];
  };
}

function inferAudioFilename(blob: Blob): string {
  if (blob instanceof File && blob.name) return blob.name;
  const mime = (blob.type || '').split(';')[0].trim().toLowerCase();
  const extMap: Record<string, string> = {
    'audio/webm': 'webm',
    'video/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/opus': 'ogg',
    'audio/mp4': 'm4a',
    'video/mp4': 'm4a',
    'audio/m4a': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/flac': 'flac',
    'audio/aac': 'aac',
  };
  return `voice-report.${extMap[mime] ?? 'webm'}`;
}

export async function transcribeVoiceReport(audioBlob: Blob, opts?: { signal?: AbortSignal }): Promise<VoiceTranscribeResult> {
  const fd = new FormData();
  fd.append('file', audioBlob, inferAudioFilename(audioBlob));
  return http<VoiceTranscribeResult>('/voice/transcribe', {
    method: 'POST',
    body: fd,
    timeoutMs: 65_000,
    signal: opts?.signal,
  });
}

export async function me(): Promise<Partial<CurrentUser> & { mfaLevel: string; isVerifiedRescuer: boolean }> {
  const m = await http<ApiMe>('/me');
  const v = m.rescuer_profile?.verification_status;
  return {
    id: m.id,
    email: m.email,
    name: m.display_name || m.email,
    role: m.role,
    isVerifiedRescuer: m.is_verified_rescuer,
    verification: m.is_verified_rescuer ? 'verified' : v === 'Rejected' || v === 'Suspended' ? 'rejected' : v ? 'pending' : undefined,
    rescuerId: m.rescuer_profile?.id,
    mfaLevel: m.mfa_level,
  };
}

/* ---------------- incidents ---------------- */

export const liveIncidents = {
  async list(f: { status?: 'active' | 'history' | 'all'; q?: string } = {}): Promise<Incident[]> {
    const r = await http<Page<ApiIncident>>('/incidents', { query: { ...PAGE, scope: f.status ?? 'active' } });
    return Promise.all(r.data.map((a) => estimate(incidentFrom(a, viewer(), viewerRescuer()))));
  },
  async mine(): Promise<Incident[]> {
    const r = await http<Page<ApiIncident>>('/incidents', { query: { ...PAGE, scope: 'all', mine: true } });
    return Promise.all(r.data.map((a) => estimate(incidentFrom(a, viewer(), viewerRescuer()))));
  },
  detail(id: string) {
    const hit = detailInflight.get(id);
    if (hit) return hit;
    const p = http<ApiIncident>(`/incidents/${encodeURIComponent(id)}`)
      .then(async (a) => ({ incident: await estimate(incidentFrom(a, viewer(), viewerRescuer())), raw: a }))
      .finally(() => detailInflight.delete(id));
    detailInflight.set(id, p);
    return p;
  },
  async get(id: string): Promise<Incident> {
    return (await liveIncidents.detail(id)).incident;
  },
  async timeline(id: string): Promise<TimelineEvent[]> {
    return timelineFrom((await liveIncidents.detail(id)).raw);
  },
  /** Admin: queue a new AI assessment (after a failure, or when the report was never assessed). */
  runAssessment: (id: string) => http<{ status: string }>(`/incidents/${encodeURIComponent(id)}/assessment`, { method: 'POST' }),
  async assessment(id: string): Promise<Assessment | null> {
    const { raw } = await liveIncidents.detail(id);
    const a = raw.ai_assessment;
    if (!a) return null;
    const rawStatus = (a.assessment_status ?? a.status ?? 'pending').toLowerCase();
    const status: Assessment['status'] =
      rawStatus === 'completed' || rawStatus === 'succeeded'
        ? 'completed'
        : rawStatus === 'processing'
          ? 'processing'
          : rawStatus === 'failed'
            ? 'failed'
            : rawStatus === 'skipped'
              ? 'skipped'
              : 'pending';
    // Severity only (urgency is a different scale). Missing or unknown → 'unclear', never a silent 'moderate'.
    const suggested: Assessment['suggested'] = severityFrom(a.severity_category ?? a.severity) ?? 'unclear';
    const missingInformation = a.missing_information ?? a.ai_conclusions?.missing_information ?? [];
    const observedConditions = (a.observed_conditions ?? a.ai_image_observations ?? []).map((o) => ({
      observation: o.observation,
      basis: o.basis,
      imageIndex: o.image_index ?? null,
    }));
    const rec = a.recommended_attention;
    const assistance = rec?.recommended_assistance ?? a.ai_conclusions?.recommended_assistance ?? a.recommended_help_types ?? [];
    const urgencyReason = rec?.urgency_reason ?? a.ai_conclusions?.urgency_reason ?? a.urgency_reason ?? null;
    const insightText = status === 'completed' ? (a.ai_insight?.text?.trim() || null) : null;
    // An admin decision is the working priority with source 'admin'. Reviewers only (others get 403 → still pending).
    const pr = status === 'completed'
      ? await http<{ operational_priority: string | null; source: string | null; updated_at?: string | null }>(`/incidents/${encodeURIComponent(id)}/priority`).catch(() => null)
      : null;
    const adminSeverity = pr?.source === 'admin' ? severityFrom(pr.operational_priority) : undefined;
    const reasons = [
      ...(a.ai_insight?.severity_reasons ?? []),
      ...(urgencyReason ? [urgencyReason] : []),
      ...(a.rescuer_summary && a.rescuer_summary !== urgencyReason ? [a.rescuer_summary] : []),
      ...missingInformation.map((m) => `Missing: ${m}`),
    ].filter(Boolean);

    return {
      caseId: id,
      status,
      suggested,
      severityCategory: a.severity_category ?? a.severity ?? null,
      reasons,
      model: a.model_used ?? a.model ?? undefined,
      aiInsight: insightText
        ? {
            text: insightText,
            visibleFindings: a.ai_insight?.visible_findings ?? [],
            reporterInformation: a.ai_insight?.reporter_information ?? [],
            uncertainty: a.ai_insight?.uncertainty ?? [],
            note: a.ai_insight?.note,
          }
        : null,
      observedConditions,
      descriptionEvidence: {
        description: a.description_evidence?.description ?? a.reporter_provided?.description ?? null,
        claims: a.description_evidence?.reported_text_claims ?? [],
        reporterInformation: a.description_evidence?.reporter_information ?? a.ai_insight?.reporter_information ?? [],
      },
      missingInformation,
      recommendedAttention: {
        urgency: rec?.urgency ?? a.urgency ?? null,
        medicalAttention: rec?.medical_attention ?? a.medical_attention ?? null,
        assistance,
        reason: urgencyReason,
      },
      evidenceProvenance: {
        assessmentMode: a.evidence_provenance?.assessment_mode ?? a.assessment_mode ?? null,
        provider: a.evidence_provenance?.provider ?? a.provider ?? null,
        modelUsed: a.evidence_provenance?.model_used ?? a.model_used ?? a.model ?? null,
        imagesAnalysed: a.evidence_provenance?.images_analysed ?? a.images_analysed ?? 0,
      },
      failureReason: a.failure_reason ?? null,
      createdAt: a.assessed_at ?? a.created_at,
      review: adminSeverity
        ? { state: adminSeverity === suggested ? 'confirmed' : 'adjusted', by: 'an admin', at: pr?.updated_at ?? undefined, finalSeverity: adminSeverity }
        : { state: 'pending' },
    };
  },
  async questions(id: string): Promise<ApiQuestionsResponse> {
    return http<ApiQuestionsResponse>(`/incidents/${encodeURIComponent(id)}/questions`);
  },
  async submitAnswers(id: string, answers: Record<string, string>, expectedRevision?: number): Promise<ApiSubmitAnswersResponse> {
    return http<ApiSubmitAnswersResponse>(`/incidents/${encodeURIComponent(id)}/answers`, {
      method: 'POST',
      body: { answers, ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}) },
    });
  },
  async uploadPhotos(files: File[], purpose: 'incident' | 'community' | 'listing' = 'incident'): Promise<string[]> {
    const ids: string[] = [];
    for (const f of files.filter((x) => x.type.startsWith('image/'))) {
      const fd = new FormData();
      fd.append('file', f);
      fd.append('purpose', purpose);
      ids.push((await http<{ id: string }>('/uploads', { method: 'POST', body: fd, timeoutMs: 45000 })).id);
    }
    return ids;
  },
  async create(d: IncidentDraft): Promise<Incident> {
    const media_ids = await liveIncidents.uploadPhotos(d.photos);
    const [date, time] = (d.occurredAt ?? '').split('T');
    const loc = d.location;
    const pinned = Boolean(loc && !d.locationUnknown && loc.precision !== 'unavailable');
    const extra = d.extraInfo?.trim() ?? '';
    const body = {
      ...categoryTo(d.category),
      // The backend has 3 broad categories; the title keeps the specific one (danger, trapped…) for rescuers.
      title: `${INCIDENT_CATEGORY[d.category].label}${loc?.locality ? `, ${loc.locality}` : ''}`,
      description: d.description,
      animal_type: animalTo(d.animalType),
      animal_count: d.animalCount,
      medical_attention_required: triTo(d.needsMedical),
      location_text: loc?.landmark || null,
      area_locality: loc?.locality || null,
      // A landmark typed without a pin has placeholder coordinates: never send those as a position.
      latitude: pinned ? loc!.lat : null,
      longitude: pinned ? loc!.lng : null,
      location_precision: !pinned ? (loc?.locality && loc.locality !== 'Bangalore' ? 'Approximate' : 'Unknown') : loc!.approximate ? 'Approximate' : 'Exact',
      location_is_sensitive: true,
      incident_date: date || null,
      incident_time: time || null,
      reporter_type: 'Community member',
      additional_information: extra || null,
      media_ids,
      reporter_name: d.contactName?.trim() || null,
      reporter_phone: d.contactPhone?.trim() || null,
    };
    return incidentFrom(await http<ApiIncident>('/incidents', { method: 'POST', body, timeoutMs: 45000 }), viewer());
  },
  async updateStatus(id: string, status: IncidentStatus, note?: string): Promise<Incident> {
    const rescue_status = STATUS_TO[status];
    if (!rescue_status) throw new ApiError(`“${status}” is not a status the server accepts.`, 400, 'VALIDATION_ERROR');
    return incidentFrom(await http<ApiIncident>(`/incidents/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { rescue_status, note } }), viewer());
  },
  async setVerification(id: string, verification_status: 'Verified' | 'Flagged' | 'Rejected' | 'Reviewed', note?: string) {
    return incidentFrom(await http<ApiIncident>(`/incidents/${encodeURIComponent(id)}/verification`, { method: 'PATCH', body: { verification_status, note } }), viewer());
  },
  /**
   * Human review of the AI priority. Admin → POST /admin/incidents/:id/priority (needs MFA);
   * verified rescuer → POST /incidents/:id/reviews (a recorded second opinion).
   */
  async reviewPriority(id: string, isAdmin: boolean, suggested: string, d: { action: 'confirm' | 'adjust'; severity?: string; note?: string }) {
    const toP = (s: string) => (s === 'moderate' ? 'medium' : s);
    const final = toP(d.action === 'confirm' ? suggested : (d.severity ?? suggested));
    const reason = (d.note?.trim() || (d.action === 'confirm' ? 'Confirmed the AI-suggested priority after reviewing the report.' : `Adjusted priority to ${final} after reviewing the report.`)).padEnd(10, '.');
    if (isAdmin) return http(`/admin/incidents/${encodeURIComponent(id)}/priority`, { method: 'POST', body: { priority: final, reason } });
    const rank: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };
    const opinion = d.action === 'confirm' ? 'agree' : (rank[final] ?? 0) > (rank[toP(suggested)] ?? 0) ? 'underestimated' : 'overestimated';
    const urgency = final === 'critical' ? 'immediate' : final === 'high' ? 'urgent' : final === 'unclear' ? 'uncertain' : 'routine';
    return http(`/incidents/${encodeURIComponent(id)}/reviews`, { method: 'POST', body: { severity: final, urgency, opinion, explanation: reason } });
  },
  /** "Release": mark the case Verified (open to all verified rescuers) and notify eligible rescuers nearby. */
  async release(id: string) {
    await http<ApiIncident>(`/incidents/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: { rescue_status: 'Verified', note: 'Released to verified rescuers' },
    });
    return http<{ notified: number; reason?: string; message?: string; radius_km?: number }>(`/incidents/${encodeURIComponent(id)}/notify-rescuers`, { method: 'POST', body: { help_types: [] } });
  },
  /** Admin: offer this case to one rescuer (they still accept it themselves). */
  async offer(id: string, rescuerId: string) {
    return http<{ assignment_id: string }>('/rescue-assignments', { method: 'POST', body: { incident_id: id, rescuer_id: rescuerId, message: null } });
  },
  /** Verified rescuer: accept an available (released) case or an open offer (atomic on the server — first accept wins). */
  async accept(id: string) {
    return http<{ ok: boolean; assignment_id: string; incident_id: string; rescuer_id: string; rescue_status: string }>(
      `/incidents/${encodeURIComponent(id)}/accept`,
      { method: 'POST' },
    );
  },
  /** Verified rescuer: turn down an open offer. The case stays open for others. */
  async decline(id: string) {
    const { data } = await http<{ data: { id: string }[] }>(`/rescue-assignments?incident_id=${encodeURIComponent(id)}&status=Offered`);
    if (!data.length) throw new ApiError('This offer is no longer open.', 409, 'CONFLICT');
    for (const a of data) await http(`/rescue-assignments/${a.id}/decline`, { method: 'POST', body: {} });
  },
  async nearby(id: string): Promise<{ rescuers: VolunteerMatch[]; facilities: (Facility & { distanceKm: number })[]; reason?: string }> {
    const r = await http<{ reason?: string; rescuers: { results?: (ApiRescuer & { rescuer_id: string; distance_km: number; active_assignments: number })[] } | []; facilities: { results?: (ApiFacility & { facility_id: string; distance_km: number })[] } | [] }>(
      `/incidents/${encodeURIComponent(id)}/nearby`,
    );
    const rs = Array.isArray(r.rescuers) ? [] : (r.rescuers.results ?? []);
    const fs = Array.isArray(r.facilities) ? [] : (r.facilities.results ?? []);
    return {
      reason: r.reason,
      rescuers: rs.map((x) => ({
        rescuer: rescuerFrom({ ...x, id: x.rescuer_id }),
        distanceKm: x.distance_km,
        score: Math.max(0.1, 1 - x.distance_km / 25),
        reasons: [`About ${x.distance_km.toFixed(1)} km away`, `${x.active_assignments} active case(s)`],
        invite: { state: 'none' },
      })),
      facilities: fs.map((x) => ({ ...facilityFrom({ ...x, id: x.facility_id }), distanceKm: x.distance_km })),
    };
  },
};

/* ---------------- lost / abandoned (incidents with category abandonment_lost_found) ---------------- */

export const liveLostFound = {
  async list(): Promise<LostFoundListing[]> {
    const r = await http<Page<ApiIncident>>('/incidents', { query: { ...PAGE, scope: 'all', category: 'abandonment_lost_found' } });
    const items = r.data.map(lostFoundFrom).filter((x): x is LostFoundListing => Boolean(x));
    return Promise.all(items.map(estimate));
  },
  async get(id: string): Promise<LostFoundListing> {
    const a = await http<ApiIncident>(`/incidents/${encodeURIComponent(id)}`);
    const l = lostFoundFrom(a);
    if (!l) throw new ApiError('This record is not a lost, found or abandoned report.', 404, 'NOT_FOUND');
    return estimate({ ...l, photos: (a.media ?? []).map((m) => ({ url: m.url, alt: 'Photo' })) });
  },
  async create(l: Omit<LostFoundListing, 'id' | 'status' | 'authorName' | 'photos'> & { photos: File[] }) {
    const media_ids = await liveIncidents.uploadPhotos(l.photos);
    const body = {
      category: 'abandonment_lost_found',
      incident_subtype: l.kind === 'abandoned' ? 'abandonment' : l.kind,
      breed_or_appearance: l.colour || null,
      incident_date: l.date ? l.date.slice(0, 10) : null,
      description: [l.description, l.colour && `Colour: ${l.colour}`, l.marks && `Marks: ${l.marks}`, l.name && `Name: ${l.name}`].filter(Boolean).join('\n'),
      animal_type: animalTo(l.animalType),
      area_locality: l.location.locality,
      latitude: l.location.precision === 'unavailable' ? null : l.location.lat,
      longitude: l.location.precision === 'unavailable' ? null : l.location.lng,
      location_precision: 'Approximate',
      media_ids,
    };
    const created = lostFoundFrom(await http<ApiIncident>('/incidents', { method: 'POST', body }));
    if (!created) throw new ApiError('Saved, but the server did not keep the lost/found/abandoned type.', 500);
    return created;
  },
};

/* ---------------- directory ---------------- */

export const liveFacilities = {
  list: async (): Promise<Facility[]> => Promise.all((await http<Page<ApiFacility>>('/facilities', { query: PAGE })).data.map((a) => estimate(facilityFrom(a)))),
  get: async (id: string): Promise<Facility> => estimate(facilityFrom(await http<ApiFacility>(`/facilities/${id}`))),
};

export const liveRescuers = {
  list: async (): Promise<Rescuer[]> => (await http<Page<ApiRescuer>>('/rescuers', { query: PAGE })).data.map(rescuerFrom),
  get: async (id: string): Promise<Rescuer> => rescuerFrom(await http<ApiRescuer>(`/rescuers/${id}`)),
  setAvailability: async (available: boolean): Promise<Rescuer> => rescuerFrom(await http<ApiRescuer>('/rescuers/me', { method: 'PATCH', body: { is_available: available } })),
  setAlerts: async (on: boolean) => (await http<{ incident_alerts_opt_in: boolean }>('/rescuers/me/alerts', { method: 'PATCH', body: { incident_alerts_opt_in: on } })).incident_alerts_opt_in,
};

export const liveApplications = {
  async mine(): Promise<RescuerApplication | null> {
    try {
      // GET /rescuers/me → { rescuer: <own rescuer record> | null }
      const r = await http<{ rescuer: ApiRescuer | null }>('/rescuers/me');
      return r.rescuer ? applicationFrom(r.rescuer) : null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  async submit(input: { fullName: string; phone: string; kind: 'individual' | 'organisation'; serviceArea: string; serviceAreaPoint?: { lat: number; lng: number }; skills: string[]; availabilityNote?: string }) {
    const body = {
      name: input.fullName,
      rescuer_type: input.kind === 'organisation' ? 'Rescue organisation' : 'General volunteer',
      organization_name: input.kind === 'organisation' ? input.fullName : null,
      skills: skillCodes(input.skills),
      species_focus: ['Dog', 'Cat'],
      area_locality: input.serviceArea,
      latitude: input.serviceAreaPoint?.lat ?? null,
      longitude: input.serviceAreaPoint?.lng ?? null,
      service_radius_km: 5,
      capacity: 2,
      is_available: true,
      availability_notes: input.availabilityNote || null,
      public_contact_note: null,
      phone: input.phone,
    };
    return applicationFrom(await http<ApiRescuer>('/rescuers/apply', { method: 'POST', body }));
  },
  /** Admin (+ MFA): all rescuer records, every verification state. */
  async list(): Promise<RescuerApplication[]> {
    const states = ['Pending', 'Verified', 'Rejected', 'Unverified', 'Suspended'];
    const pages = await Promise.all(states.map((s) => http<Page<ApiRescuer>>('/admin/rescuers', { query: { verification_status: s, ...PAGE } })));
    return pages.flatMap((p) => p.data).map(applicationFrom);
  },
  async review(id: string, decision: 'approve' | 'reject', reason?: string) {
    return applicationFrom(await http<ApiRescuer>(`/admin/rescuers/${id}/verification`, { method: 'PATCH', body: { verification_status: decision === 'approve' ? 'Verified' : 'Rejected', note: reason || null } }));
  },
};

export const liveCommunity = {
  list: async (): Promise<CommunityPost[]> => (await http<Page<ApiCommunityPost>>('/community/posts', { query: PAGE })).data.map(postFrom),
  get: async (id: string): Promise<CommunityPost> => postFrom(await http<ApiCommunityPost>(`/community/posts/${id}`)),
  create: async (p: Pick<CommunityPost, 'category' | 'title' | 'body' | 'location'>) =>
    postFrom(
      await http<ApiCommunityPost>('/community/posts', {
        method: 'POST',
        body: { post_type: POST_TO[p.category], direction: 'Request', title: p.title, description: p.body, urgency: 'Normal', area_locality: p.location?.locality ?? null, latitude: null, longitude: null },
      }),
    ),
  reply: async (id: string, text: string) => {
    await http(`/community/posts/${id}/replies`, { method: 'POST', body: { reply_text: text, reply_type: 'Comment' } });
    return liveCommunity.get(id);
  },
  setStatus: async (id: string, status: CommunityPost['status']) => {
    await http(`/community/posts/${id}/status`, { method: 'PATCH', body: { status: status === 'open' ? 'Open' : status === 'fulfilled' ? 'Fulfilled' : 'Closed' } });
    return liveCommunity.get(id);
  },
};

export const liveAdoptions = {
  list: async (): Promise<AdoptionListing[]> => (await http<Page<ApiAdoption>>('/adoptions', { query: PAGE })).data.map(adoptionFrom),
  get: async (id: string): Promise<AdoptionListing> => adoptionFrom(await http<ApiAdoption>(`/adoptions/${id}`)),
};

export const liveNotifications = {
  list: async (): Promise<AppNotification[]> => (await http<{ data: ApiNotification[] }>('/me/notifications', { query: { limit: 50 } })).data.map(notificationFrom),
  markRead: (id: string) => http('/me/notifications/read', { method: 'POST', body: { ids: [id] } }),
  markAllRead: () => http('/me/notifications/read', { method: 'POST', body: { all: true } }),
};
