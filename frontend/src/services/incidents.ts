/**
 * Incidents, AI assessment, duplicates, volunteer matching, vet coordination.
 * Live endpoints are ASSUMED until docs/API_CONTRACT.md exists — see docs/FRONTEND_NOTES.md.
 */
import type {
  CreatedIncident,
  Assessment,
  DuplicateCandidate,
  Incident,
  IncidentDraft,
  IncidentStatus,
  Severity,
  TimelineEvent,
  VetRequest,
  VolunteerMatch,
} from '@/types/domain';
import { INCIDENT_STATUS } from '@/config/status';
import { haversineM } from '@/lib/format';
import { byId, delay, hybrid, isRealId, pick } from './source';
import { liveIncidents } from './api/live';
import { authIsLiveUser } from './api/session';
import { env } from '@/config/env';
import { demoDb, nextCaseId, saveDemo, uid } from '@/mocks/store';
import { demoActor, isAdmin, isVerifiedRescuer, PermissionError } from '@/mocks/actor';

const actorName = () => demoActor()?.name ?? 'ResQLink';

/** Demo version of the rule the backend must enforce: only the assigned rescuer or an admin works a case. */
function assertCanWork(inc: Incident) {
  if (isAdmin()) return;
  const a = demoActor();
  if (!a || !isVerifiedRescuer(a)) throw new PermissionError('Only verified rescuers can work on cases.');
  const mine = a.rescuerId ?? a.id;
  if (inc.assignedRescuer?.id !== mine) throw new PermissionError('This case is assigned to another rescuer.');
}
function assertAdmin() {
  if (!isAdmin()) throw new PermissionError('Only admins can do this.');
}
const newTrackingCode = () => {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => abc[Math.floor(Math.random() * abc.length)]).join('');
};

export interface IncidentFilters {
  status?: 'active' | 'all' | 'history';
  category?: string;
  animalType?: string;
  severity?: string;
  q?: string;
}

function applyFilters(list: Incident[], f: IncidentFilters) {
  const q = f.q?.trim().toLowerCase();
  return list
    .filter((i) => {
      const active = INCIDENT_STATUS[i.status].active;
      if ((f.status ?? 'active') === 'active' && !active) return false;
      if (f.status === 'history' && active) return false;
      if (f.category && i.category !== f.category) return false;
      if (f.animalType && i.animalType !== f.animalType) return false;
      if (f.severity && i.severity !== f.severity) return false;
      if (q && !`${i.caseId} ${i.location.locality} ${i.description} ${i.animalType}`.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => +new Date(b.reportedAt) - +new Date(a.reportedAt));
}

const now = () => new Date().toISOString();

function pushEvent(caseId: string, status: IncidentStatus, title: string, note?: string, actor?: string) {
  const db = demoDb();
  const ev: TimelineEvent = { id: uid('ev'), caseId, status, at: now(), title, note, actor };
  (db.timelines[caseId] ??= []).push(ev);
  const inc = db.incidents.find((i) => i.caseId === caseId);
  if (inc) {
    inc.status = status;
    inc.updatedAt = ev.at;
  }
}

export const incidentsService = {
  list: (f: IncidentFilters = {}) =>
    hybrid(
      'incidents',
      async () => applyFilters(await liveIncidents.list({ status: f.status }), f),
      async () => {
        await delay();
        return applyFilters(demoDb().incidents, f);
      },
      (i) => i.id,
    ).then((r) => ({ ...r, data: applyFilters(r.data, f) })),

  get: (caseId: string) =>
    byId(
      'incidents',
      caseId,
      () => liveIncidents.get(caseId),
      async () => {
        await delay(250);
        const inc = demoDb().incidents.find((i) => i.caseId === caseId || i.id === caseId);
        if (!inc) throw new Error('Case not found');
        return inc;
      },
    ),

  mine: (userId: string) =>
    (authIsLiveUser() && !env.isMocked('incidents')
      ? liveIncidents.mine().then((data) => ({ data, source: 'live' as const }))
      : pick('incidents', liveIncidents.mine, async () => {
        await delay();
        return demoDb()
          .incidents.filter((i) => i.reporterId === userId)
          .sort((a, b) => +new Date(b.reportedAt) - +new Date(a.reportedAt));
      })),

  timeline: (caseId: string) =>
    byId(
      'incidents',
      caseId,
      () => liveIncidents.timeline(caseId),
      async () => {
        await delay(200);
        return [...(demoDb().timelines[caseId] ?? [])];
      },
    ),

  create: (draft: IncidentDraft, reporterId: string) =>
    reporterId === 'anonymous'
      ? Promise.reject(new Error('Please sign in to send a report.'))
      : (authIsLiveUser() && !env.isMocked('incidents') ? liveCreate(draft, reporterId) : pick(
      'incidents',
      () => liveIncidents.create(draft) as Promise<CreatedIncident>,
      async () => {
        await delay(900);
        const db = demoDb();
        const caseId = nextCaseId();
        const t = now();
        const photos = await Promise.all(draft.photos.map(fileToDataUrl));
        const inc: Incident = {
          id: uid('inc'),
          caseId,
          category: draft.category,
          animalType: draft.animalType,
          animalCount: draft.animalCount,
          description: draft.description,
          needsMedical: draft.needsMedical,
          photos: photos.filter(Boolean).map((url) => ({ url: url!, alt: `Photo from report ${caseId}` })),
          location: draft.location
            ? { lat: draft.location.lat, lng: draft.location.lng, approximate: draft.location.approximate, locality: draft.location.locality, landmark: draft.location.landmark }
            : { lat: 12.9716, lng: 77.5946, approximate: true, locality: 'Location unknown' },
          reportedAt: t,
          occurredAt: draft.occurredAt || undefined,
          updatedAt: t,
          status: 'received',
          reporterId,
          assignment: { state: 'held' },
        };
        db.incidents.unshift(inc);
        const trackingCode = newTrackingCode();
        db.trackingCodes[caseId] = trackingCode;
        db.timelines[caseId] = [
          { id: uid('ev'), caseId, status: 'received', at: t, title: 'Report received', note: 'Demo report — stored only in this browser, not sent to rescuers.', actor: 'Reporter' },
        ];
        // Demo assessment so the rescuer console has something to review (clearly marked demo-assessor).
        const sev: Severity = draft.category === 'danger' || draft.category === 'trapped' ? 'high' : draft.needsMedical === 'yes' ? 'high' : 'moderate';
        db.assessments[caseId] = {
          caseId,
          suggested: sev,
          confidence: 0.7,
          reasons: ['Demo rule: based on category and “needs medical attention”', draft.photos.length ? 'Photo attached' : 'No photo attached'],
          model: 'demo-assessor',
          createdAt: t,
          review: { state: 'pending' },
        };
        inc.severity = sev;
        pushEvent(caseId, 'assessment_pending', 'Sent for AI-assisted assessment', undefined, 'ResQLink');
        db.notifications.unshift({ id: uid('n'), category: 'rescue', title: `Report ${caseId} received`, body: 'You can follow its progress from My Reports.', at: t, read: false, link: `/cases/${caseId}` });
        saveDemo();
        return { ...inc, trackingCode } as CreatedIncident;
      },
    )),

  /** Guest tracking: case ID + the code shown once after reporting. Live (ASSUMED): POST /incidents/:caseId/track {code}. */
  verifyTracking: (caseId: string, code: string) =>
    pick(
      'incidents',
      // Not in the backend contract yet: real reports are followed through the reporter's account.
      async () => false,
      async () => {
        await delay(300);
        const want = demoDb().trackingCodes[caseId.trim().toUpperCase()];
        return Boolean(want) && want === code.trim().toUpperCase();
      },
    ),

  updateStatus: (caseId: string, status: IncidentStatus, note?: string) =>
    byIdLive(caseId,
      'incidents',
      () => liveIncidents.updateStatus(caseId, status, note),
      async () => {
        await delay(400);
        const inc = demoDb().incidents.find((i) => i.caseId === caseId)!;
        assertCanWork(inc);
        pushEvent(caseId, status, INCIDENT_STATUS[status].label, note, actorName());
        saveDemo();
        return inc;
      },
    ),
};

/* ---------------- Case assignment (admin release / assign, verified rescuer accept) ---------------- */

export const assignmentService = {
  /** Admin: make the case available to eligible verified rescuers. */
  release: (caseId: string) =>
    byIdLive(caseId,
      'incidents',
      // Returns how many rescuers were actually notified (and why none, e.g. NO_COORDINATES).
      () => liveIncidents.release(caseId),
      async () => {
        await delay(350);
        assertAdmin();
        const inc = demoDb().incidents.find((i) => i.caseId === caseId)!;
        if (inc.assignedRescuer) throw new Error('This case is already assigned.');
        inc.assignment = { ...inc.assignment, state: 'open', releasedAt: now(), releasedBy: actorName() };
        pushEvent(caseId, inc.status, 'Released to verified rescuers nearby', undefined, actorName());
        saveDemo();
        return { notified: 0, reason: 'DEMO', message: 'Demo mode: released, but no real rescuers are notified.' } as { notified: number; reason?: string; message?: string };
      },
    ),
  /** Admin: assign directly to one verified rescuer. */
  assign: (caseId: string, rescuerId: string) =>
    byIdLive(caseId,
      'incidents',
      async () => {
        await liveIncidents.offer(caseId, rescuerId);
        return liveIncidents.get(caseId);
      },
      async () => {
        await delay(400);
        assertAdmin();
        const db = demoDb();
        const r = db.rescuers.find((x) => x.id === rescuerId);
        if (!r || r.verification !== 'verified') throw new PermissionError('Only verified rescuers can be assigned.');
        const inc = db.incidents.find((i) => i.caseId === caseId)!;
        inc.assignedRescuer = { id: r.id, name: r.displayName };
        inc.assignment = { ...inc.assignment, state: 'assigned', assignedAt: now(), assignedVia: 'admin' };
        pushEvent(caseId, STATUS_ORDER(inc.status) < STATUS_ORDER('volunteer_assigned') ? 'volunteer_assigned' : inc.status, `Assigned to ${r.displayName}`, undefined, actorName());
        saveDemo();
        return inc;
      },
    ),
  /** Verified rescuer: accept an open case (or one offered to them). The first accept wins. */
  accept: (caseId: string) =>
    byIdLive(caseId,
      'incidents',
      async () => {
        await liveIncidents.accept(caseId);
        return liveIncidents.get(caseId);
      },
      async () => {
        await delay(450);
        const a = demoActor();
        if (!a || !isVerifiedRescuer(a)) throw new PermissionError('Only verified rescuers can accept cases. Your application may still be pending.');
        const db = demoDb();
        const inc = db.incidents.find((i) => i.caseId === caseId)!;
        const rescuerId = a.rescuerId ?? a.id;
        const offered = Boolean(inc.assignment?.offeredTo?.includes(rescuerId));
        if (inc.assignedRescuer) throw new Error('Another rescuer has already taken this case.');
        if (inc.assignment?.state !== 'open' && !offered) throw new PermissionError('This case has not been released to rescuers yet.');
        const r = db.rescuers.find((x) => x.id === rescuerId);
        inc.assignedRescuer = { id: rescuerId, name: r?.displayName ?? a.name };
        inc.assignment = { ...inc.assignment, state: 'assigned', assignedAt: now(), assignedVia: offered ? 'offer' : 'self' };
        const inv = db.invites[caseId]?.[rescuerId];
        if (inv) inv.state = 'accepted';
        pushEvent(caseId, STATUS_ORDER(inc.status) < STATUS_ORDER('volunteer_assigned') ? 'volunteer_assigned' : inc.status, 'A verified rescuer accepted the case', `${inc.assignedRescuer.name} is on the way.`, inc.assignedRescuer.name);
        saveDemo();
        return inc;
      },
    ),
  /** Verified rescuer: turn down a case offered to them. It stays available to other rescuers. */
  decline: (caseId: string) =>
    byIdLive(caseId,
      'incidents',
      () => liveIncidents.decline(caseId),
      async () => {
        await delay(300);
        const a = demoActor();
        if (!a || !isVerifiedRescuer(a)) throw new PermissionError('Only verified rescuers can decline offers.');
        const db = demoDb();
        const inc = db.incidents.find((i) => i.caseId === caseId)!;
        const rescuerId = a.rescuerId ?? a.id;
        if (!inc.assignment?.offeredTo?.includes(rescuerId)) throw new Error('This offer is no longer open.');
        inc.assignment = { ...inc.assignment, offeredTo: inc.assignment.offeredTo.filter((r) => r !== rescuerId) };
        (db.invites[caseId] ??= {})[rescuerId] = { state: 'declined', at: now() };
        saveDemo();
      },
    ),
};

async function fileToDataUrl(f: File): Promise<string | null> {
  // Demo only: keep small previews so localStorage does not overflow.
  if (f.size > 1_500_000 || !f.type.startsWith('image/')) return null;
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => res(null);
    r.readAsDataURL(f);
  });
}

/* ---------------- Feature 2: AI severity assessment ---------------- */

export const assessmentService = {
  get: (caseId: string) =>
    byIdLive(caseId,
      'assessment',
      () => liveIncidents.assessment(caseId),
      async () => {
        await delay(300);
        return demoDb().assessments[caseId] ?? null;
      },
    ),
  run: (caseId: string) =>
    byIdLive(caseId,
      'assessment',
      () => liveIncidents.runAssessment(caseId),
      async (): Promise<{ status: string }> => {
        throw new Error('Demo mode: there is no live AI to run.');
      },
    ),
  review: (caseId: string, decision: { action: 'confirm' | 'adjust'; severity?: Severity; note?: string }) =>
    byIdLive(caseId,
      'assessment',
      async (): Promise<Assessment> => {
        const current = await liveIncidents.assessment(caseId);
        await liveIncidents.reviewPriority(caseId, isAdmin(), current?.suggested ?? 'unclear', decision);
        const after = (await liveIncidents.assessment(caseId))!;
        return { ...after, review: { state: decision.action === 'confirm' ? 'confirmed' : 'adjusted', at: new Date().toISOString(), finalSeverity: decision.action === 'confirm' ? after.suggested : decision.severity, note: decision.note } };
      },
      async () => {
        await delay(500);
        assertAdmin();
        const db = demoDb();
        const a = db.assessments[caseId];
        const final = decision.action === 'confirm' ? a.suggested : decision.severity!;
        a.review = { state: decision.action === 'confirm' ? 'confirmed' : 'adjusted', by: actorName(), at: now(), finalSeverity: final, note: decision.note };
        const inc = db.incidents.find((i) => i.caseId === caseId);
        if (inc) inc.severity = final;
        if (inc && ['received', 'assessment_pending'].includes(inc.status)) pushEvent(caseId, 'reviewed', 'Priority reviewed by a rescuer', `Priority set to ${final}.`, actorName());
        saveDemo();
        return a;
      },
    ),
};

/* ---------------- Feature 3: duplicates ---------------- */

export const duplicatesService = {
  candidates: (caseId: string) =>
    byIdLive(caseId,
      'duplicates',
      async () => [] as DuplicateCandidate[], // backend: potential_duplicate_of only, no candidate list endpoint yet
      async () => {
        await delay(450);
        const db = demoDb();
        const me = db.incidents.find((i) => i.caseId === caseId);
        if (!me) return [];
        const decisions = db.duplicateDecisions[caseId] ?? {};
        return db.incidents
          .filter((o) => o.caseId !== caseId)
          .map((o) => {
            const d = haversineM(me.location, o.location);
            const mins = Math.abs(+new Date(me.reportedAt) - +new Date(o.reportedAt)) / 60000;
            const reasons: string[] = [];
            let score = 0;
            if (o.animalType === me.animalType) { score += 0.3; reasons.push(`Same animal type (${o.animalType})`); }
            if (o.category === me.category) { score += 0.2; reasons.push('Same incident category'); }
            if (d < 500) { score += 0.3; reasons.push(`Reported ${Math.round(d)} m apart`); }
            else if (d < 1500) { score += 0.12; reasons.push(`Reported ${(d / 1000).toFixed(1)} km apart`); }
            if (mins < 180) { score += 0.2; reasons.push(`Reported ${Math.round(mins)} min apart`); }
            return { incident: o, distanceM: d, minutesApart: mins, similarity: Math.min(score, 0.97), reasons, decision: decisions[o.caseId] ?? null } satisfies DuplicateCandidate;
          })
          .filter((c) => c.similarity >= 0.5 && c.distanceM < 2000)
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, 4);
      },
    ),
  decide: (caseId: string, otherCaseId: string, decision: 'linked' | 'separate') =>
    byIdLive(caseId,
      'duplicates',
      async () => {
        throw new Error('Duplicate decisions are not supported by the server yet.');
      },
      async () => {
        await delay(400);
        assertAdmin();
        const db = demoDb();
        (db.duplicateDecisions[caseId] ??= {})[otherCaseId] = decision;
        if (decision === 'linked') {
          const other = db.incidents.find((i) => i.caseId === otherCaseId);
          const me = db.incidents.find((i) => i.caseId === caseId);
          if (other) other.masterCaseId = caseId;
          if (me) me.linkedCaseIds = [...new Set([...(me.linkedCaseIds ?? []), otherCaseId])];
          pushEvent(caseId, me!.status, `Linked duplicate report ${otherCaseId}`, undefined, actorName());
        }
        saveDemo();
      },
    ),
};

/* ---------------- Feature 4: volunteer matching ---------------- */

export const matchingService = {
  volunteers: (caseId: string) =>
    byIdLive(caseId,
      'matching',
      async () => (await liveIncidents.nearby(caseId)).rescuers,
      async () => {
        await delay(450);
        const db = demoDb();
        const inc = db.incidents.find((i) => i.caseId === caseId);
        if (!inc) return [];
        const invites = db.invites[caseId] ?? {};
        return db.rescuers
          .filter((r) => r.verification === 'verified')
          .map((r) => {
            const km = haversineM(inc.location, r.area) / 1000;
            const reasons: string[] = [];
            let score = Math.max(0, 1 - km / 15) * 0.5;
            if (r.availability === 'available') { score += 0.25; reasons.push('Available now'); }
            else if (r.availability === 'busy') reasons.push('Currently busy');
            const free = r.capacity - r.activeCases;
            if (free > 0) { score += 0.1; reasons.push(`${free} free slot${free > 1 ? 's' : ''}`); }
            const skillHit = r.skills.find((s) => (inc.animalType === 'cat' && /cat/i.test(s)) || (inc.animalType === 'dog' && /dog/i.test(s)) || (inc.category === 'trapped' && /(drain|climb|rope)/i.test(s)) || (inc.needsMedical === 'yes' && /(first aid|wound|ambulance)/i.test(s)));
            if (skillHit) { score += 0.15; reasons.push(`Skill: ${skillHit}`); }
            reasons.unshift(`About ${km.toFixed(1)} km away`);
            return { rescuer: r, distanceKm: km, score: Math.min(score, 0.99), reasons, invite: invites[r.id] ?? { state: 'none' } } satisfies VolunteerMatch;
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, 6);
      },
    ),
  invite: (caseId: string, rescuerId: string) =>
    byIdLive(caseId,
      'matching',
      async () => void (await liveIncidents.offer(caseId, rescuerId)),
      async () => {
        await delay(400);
        assertAdmin();
        const db = demoDb();
        (db.invites[caseId] ??= {})[rescuerId] = { state: 'pending', at: now() };
        const inc = db.incidents.find((i) => i.caseId === caseId);
        if (inc) inc.assignment = { ...(inc.assignment ?? { state: 'held' }), offeredTo: [...new Set([...(inc.assignment?.offeredTo ?? []), rescuerId])] };
        if (inc && STATUS_ORDER(inc.status) < STATUS_ORDER('volunteer_requested')) pushEvent(caseId, 'volunteer_requested', 'Offered to a nearby verified rescuer', undefined, actorName());
        saveDemo();
      },
    ),
  /** Demo helper: simulate the volunteer's response (labelled as a simulation in the UI). */
  simulateResponse: async (caseId: string, rescuerId: string, accept: boolean) => {
    await delay(300);
    const db = demoDb();
    (db.invites[caseId] ??= {})[rescuerId] = { state: accept ? 'accepted' : 'declined', at: now() };
    if (accept) {
      const r = db.rescuers.find((x) => x.id === rescuerId)!;
      const inc = db.incidents.find((i) => i.caseId === caseId)!;
      if (inc.assignedRescuer) throw new Error('Another rescuer has already taken this case.');
      inc.assignedRescuer = { id: r.id, name: r.displayName };
      inc.assignment = { ...inc.assignment, state: 'assigned', assignedAt: now(), assignedVia: 'offer' };
      pushEvent(caseId, 'volunteer_assigned', 'Volunteer accepted the case', `${r.displayName} is on the way.`, r.displayName);
    }
    saveDemo();
  },
};

const STATUS_ORDER = (s: IncidentStatus) => INCIDENT_STATUS[s].step;

/* ---------------- Feature 6: vet coordination ---------------- */

export const vetService = {
  nearby: (caseId: string) =>
    byIdLive(caseId,
      'vet',
      async () => (await liveIncidents.nearby(caseId)).facilities,
      async () => {
        await delay(350);
        const db = demoDb();
        const inc = db.incidents.find((i) => i.caseId === caseId);
        if (!inc) return [];
        return db.facilities
          .filter((f) => f.type === 'vet')
          .map((f) => ({ ...f, distanceKm: haversineM(inc.location, f.location) / 1000 }))
          .sort((a, b) => a.distanceKm - b.distanceKm);
      },
    ),
  requests: (caseId: string) =>
    byIdLive(caseId,
      'vet',
      async () => [] as VetRequest[], // not in the backend contract yet
      async () => {
        await delay(200);
        return [...(demoDb().vetRequests[caseId] ?? [])];
      },
    ),
  request: (caseId: string, facilityId: string, note?: string) =>
    byIdLive(caseId,
      'vet',
      async (): Promise<VetRequest> => {
        throw new Error('Vet requests are not supported by the server yet. Call the clinic directly.');
      },
      async () => {
        await delay(450);
        const db = demoDb();
        assertCanWork(db.incidents.find((i) => i.caseId === caseId)!);
        const f = db.facilities.find((x) => x.id === facilityId)!;
        const req: VetRequest = { id: uid('vr'), caseId, facility: { id: f.id, name: f.name, locality: f.locality }, state: 'sent', at: now(), note };
        (db.vetRequests[caseId] ??= []).push(req);
        pushEvent(caseId, db.incidents.find((i) => i.caseId === caseId)!.status, `Assistance requested from ${f.name}`, note, actorName());
        saveDemo();
        return req;
      },
    ),
};

/** Per-case calls: real (UUID) cases go to the API, demo cases to the demo store. */
function byIdLive<T>(caseId: string, domain: Parameters<typeof pick>[0], live: () => Promise<T>, mock: () => Promise<T>) {
  return byId(domain, caseId, live, mock);
}

/** Live report. The backend requires a signed-in reporter (no guest reports or tracking codes yet). */
async function liveCreate(draft: IncidentDraft, reporterId: string) {
  if (reporterId === 'anonymous') throw new Error('Please sign in to send a report. (Guest reports are not supported by the server yet.)');
  return { data: (await liveIncidents.create(draft)) as CreatedIncident, source: 'live' as const };
}
void isRealId;
