/** Facilities, rescuers, community, lost & found, adoption, donations, notifications, stats, activity. */
import type {
  ActivityItem,
  AdoptionListing,
  AppNotification,
  Availability,
  Campaign,
  CommunityPost,
  Facility,
  ImpactStats,
  LostFoundListing,
  LostFoundMatch,
  Rescuer,
  RescuerApplication,
} from '@/types/domain';
import { INCIDENT_STATUS } from '@/config/status';
import { haversineM } from '@/lib/format';
import { http } from './http';
import { delay, pick } from './source';
import { demoDb, saveDemo, uid } from '@/mocks/store';
import { demoActor, isAdmin, PermissionError } from '@/mocks/actor';

const now = () => new Date().toISOString();

export const facilitiesService = {
  list: () => pick('facilities', () => http<Facility[]>('/facilities'), async () => (await delay(), demoDb().facilities)),
  get: (id: string) =>
    pick('facilities', () => http<Facility>(`/facilities/${id}`), async () => {
      await delay(200);
      const f = demoDb().facilities.find((x) => x.id === id);
      if (!f) throw new Error('Facility not found');
      return f;
    }),
};

/** Public directory: VERIFIED rescuers only. The backend must filter this too (never trust the client). */
const isPublic = (r: Rescuer) => (r.verification ?? (r.verified ? 'verified' : 'pending')) === 'verified';

export const rescuersService = {
  list: () => pick('rescuers', () => http<Rescuer[]>('/rescuers'), async () => (await delay(), demoDb().rescuers.filter(isPublic))),
  get: (id: string) =>
    pick('rescuers', () => http<Rescuer>(`/rescuers/${id}`), async () => {
      await delay(200);
      const r = demoDb().rescuers.find((x) => x.id === id);
      if (!r || (!isPublic(r) && !isAdmin())) throw new Error('Rescuer not found');
      return r;
    }),
  updateMyAvailability: (rescuerId: string, availability: Availability) =>
    pick('rescuers', () => http<Rescuer>('/rescuers/me/availability', { method: 'PATCH', body: { availability } }), async () => {
      await delay(300);
      const r = demoDb().rescuers.find((x) => x.id === rescuerId)!;
      r.availability = availability;
      saveDemo();
      return r;
    }),
};

/* ---------------- Rescuer applications & verification (ASSUMED endpoints) ---------------- */

export type ApplicationInput = Omit<RescuerApplication, 'id' | 'userId' | 'submittedAt' | 'state' | 'reviewedAt' | 'reviewedBy' | 'rejectionReason' | 'rescuerId' | 'evidence'> & {
  evidence: File[];
};

export const applicationsService = {
  /** The signed-in user's latest application, or null. */
  mine: (userId: string) =>
    pick('rescuers', () => http<RescuerApplication | null>('/rescuer-applications/me'), async () => {
      await delay(250);
      return [...demoDb().applications].filter((a) => a.userId === userId).sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt))[0] ?? null;
    }),
  submit: (input: ApplicationInput, userId: string) =>
    pick(
      'rescuers',
      () => {
        const fd = new FormData();
        const { evidence, ...rest } = input;
        fd.append('payload', JSON.stringify(rest));
        evidence.forEach((f) => fd.append('evidence', f));
        return http<RescuerApplication>('/rescuer-applications', { method: 'POST', body: fd, timeoutMs: 45000 });
      },
      async () => {
        await delay(700);
        const db = demoDb();
        const open = db.applications.find((a) => a.userId === userId && a.state === 'pending');
        if (open) throw new Error('You already have an application waiting for review.');
        const app: RescuerApplication = {
          ...input,
          id: uid('app'),
          userId,
          evidence: input.evidence.map((f) => ({ name: f.name, kind: f.type.startsWith('image/') ? 'photo' : 'document' })),
          submittedAt: now(),
          state: 'pending',
        };
        db.applications.unshift(app);
        db.notifications.unshift({ id: uid('n'), category: 'volunteer', title: 'New rescuer application', body: `${app.fullName} applied to become a rescuer in ${app.serviceArea}.`, at: app.submittedAt, read: false, link: '/admin' });
        saveDemo();
        return app;
      },
    ),
  /** Admin: every application, newest first. */
  list: () =>
    pick('rescuers', () => http<RescuerApplication[]>('/admin/rescuer-applications'), async () => {
      await delay(300);
      if (!isAdmin()) throw new PermissionError('Only admins can review applications.');
      return [...demoDb().applications].sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt));
    }),
  /** Admin: approve or reject. Approval creates (or verifies) the public rescuer profile. */
  review: (id: string, decision: 'approve' | 'reject', reason?: string) =>
    pick(
      'rescuers',
      () => http<RescuerApplication>(`/admin/rescuer-applications/${id}`, { method: 'PATCH', body: { decision, reason } }),
      async () => {
        await delay(450);
        if (!isAdmin()) throw new PermissionError('Only admins can review applications.');
        const db = demoDb();
        const app = db.applications.find((a) => a.id === id);
        if (!app) throw new Error('Application not found');
        app.state = decision === 'approve' ? 'verified' : 'rejected';
        app.reviewedAt = now();
        app.reviewedBy = demoActor()?.name ?? 'Admin';
        app.rejectionReason = decision === 'reject' ? reason?.trim() || undefined : undefined;
        if (decision === 'approve') {
          let r = app.rescuerId ? db.rescuers.find((x) => x.id === app.rescuerId) : undefined;
          if (!r) {
            const p = app.serviceAreaPoint ?? { lat: 12.9716, lng: 77.5946 };
            r = {
              id: app.userId === 'demo-applicant' ? 'res-applicant' : uid('res'),
              displayName: app.fullName,
              kind: app.kind,
              skills: app.skills,
              locality: app.serviceArea,
              area: { ...p, approximate: true, locality: app.serviceArea },
              availability: 'available',
              capacity: 2,
              activeCases: 0,
              verified: true,
              rescuesCompleted: 0,
              bio: app.experience.slice(0, 140),
            };
            db.rescuers.push(r);
            app.rescuerId = r.id;
          }
          r.verified = true;
          r.verification = 'verified';
        } else if (app.rescuerId) {
          const r = db.rescuers.find((x) => x.id === app.rescuerId);
          if (r) {
            r.verified = false;
            r.verification = 'rejected';
          }
        }
        saveDemo();
        return app;
      },
    ),
};

export const communityService = {
  list: () => pick('community', () => http<CommunityPost[]>('/community/posts'), async () => (await delay(), [...demoDb().community].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)))),
  get: (id: string) =>
    pick('community', () => http<CommunityPost>(`/community/posts/${id}`), async () => {
      await delay(200);
      const p = demoDb().community.find((x) => x.id === id);
      if (!p) throw new Error('Post not found');
      return p;
    }),
  create: (post: Pick<CommunityPost, 'category' | 'title' | 'body' | 'location'>, authorName: string) =>
    pick('community', () => http<CommunityPost>('/community/posts', { method: 'POST', body: post }), async () => {
      await delay(500);
      const p: CommunityPost = { ...post, id: uid('post'), status: 'open', authorName, authorId: 'demo-user', createdAt: now(), replies: [] };
      demoDb().community.unshift(p);
      saveDemo();
      return p;
    }),
  reply: (id: string, body: string, authorName: string) =>
    pick('community', () => http<CommunityPost>(`/community/posts/${id}/replies`, { method: 'POST', body: { body } }), async () => {
      await delay(350);
      const p = demoDb().community.find((x) => x.id === id)!;
      p.replies.push({ id: uid('r'), authorName, body, at: now() });
      saveDemo();
      return p;
    }),
  setStatus: (id: string, status: CommunityPost['status']) =>
    pick('community', () => http<CommunityPost>(`/community/posts/${id}`, { method: 'PATCH', body: { status } }), async () => {
      await delay(300);
      const p = demoDb().community.find((x) => x.id === id)!;
      p.status = status;
      saveDemo();
      return p;
    }),
};

export const lostFoundService = {
  list: () => pick('lostFound', () => http<LostFoundListing[]>('/lost-found'), async () => (await delay(), [...demoDb().lostFound].sort((a, b) => +new Date(b.date) - +new Date(a.date)))),
  get: (id: string) =>
    pick('lostFound', () => http<LostFoundListing>(`/lost-found/${id}`), async () => {
      await delay(200);
      const l = demoDb().lostFound.find((x) => x.id === id);
      if (!l) throw new Error('Listing not found');
      return l;
    }),
  create: (l: Omit<LostFoundListing, 'id' | 'status' | 'authorName' | 'photos'> & { photos: File[] }, authorName: string) =>
    pick('lostFound', () => {
      const fd = new FormData();
      const { photos, ...rest } = l;
      fd.append('payload', JSON.stringify(rest));
      photos.forEach((p) => fd.append('photos', p));
      return http<LostFoundListing>('/lost-found', { method: 'POST', body: fd });
    }, async () => {
      await delay(600);
      const { photos: _ignored, ...rest } = l;
      void _ignored;
      const item: LostFoundListing = { ...rest, id: uid('lf'), status: 'active', authorName, photos: [] };
      demoDb().lostFound.unshift(item);
      saveDemo();
      return item;
    }),
  matches: (id: string) =>
    pick('lostFound', () => http<LostFoundMatch[]>(`/lost-found/${id}/matches`), async () => {
      await delay(450);
      const db = demoDb();
      const me = db.lostFound.find((x) => x.id === id);
      if (!me) return [];
      return db.lostFound
        .filter((o) => o.id !== id && o.kind !== me.kind && o.animalType === me.animalType && o.status === 'active')
        .map((o) => {
          const reasons = [`Same animal type (${o.animalType})`];
          let score = 0.3;
          const km = haversineM(me.location, o.location) / 1000;
          if (km < 3) { score += 0.25; reasons.push(`${km.toFixed(1)} km apart`); }
          const colourWords = me.colour.toLowerCase().split(/[\s,]+/);
          if (colourWords.some((w) => w.length > 3 && o.colour.toLowerCase().includes(w))) { score += 0.2; reasons.push('Similar colour description'); }
          if (me.marks && o.marks && /ear|tail|collar/i.test(me.marks) && /ear|tail|collar/i.test(o.marks)) { score += 0.15; reasons.push('Similar distinguishing marks mentioned'); }
          return { listing: o, score: Math.min(score, 0.95), reasons } satisfies LostFoundMatch;
        })
        .filter((m) => m.score >= 0.45)
        .sort((a, b) => b.score - a.score);
    }),
  markReunited: (id: string) =>
    pick('lostFound', () => http<LostFoundListing>(`/lost-found/${id}`, { method: 'PATCH', body: { status: 'reunited' } }), async () => {
      await delay(300);
      const l = demoDb().lostFound.find((x) => x.id === id)!;
      l.status = 'reunited';
      saveDemo();
      return l;
    }),
};

export const adoptionsService = {
  list: () => pick('adoptions', () => http<AdoptionListing[]>('/adoptions'), async () => (await delay(), demoDb().adoptions)),
  get: (id: string) =>
    pick('adoptions', () => http<AdoptionListing>(`/adoptions/${id}`), async () => {
      await delay(200);
      const a = demoDb().adoptions.find((x) => x.id === id);
      if (!a) throw new Error('Listing not found');
      return a;
    }),
};

export const donationsService = {
  campaigns: () => pick('donations', () => http<Campaign[]>('/campaigns'), async () => (await delay(), demoDb().campaigns)),
  get: (id: string) =>
    pick('donations', () => http<Campaign>(`/campaigns/${id}`), async () => {
      await delay(200);
      const c = demoDb().campaigns.find((x) => x.id === id);
      if (!c) throw new Error('Campaign not found');
      return c;
    }),
  /** Only the backend can start a real checkout. In demo mode there is NO payment flow. */
  startCheckout: (campaignId: string, amount: number) =>
    pick('donations', () => http<{ checkoutUrl: string }>(`/campaigns/${campaignId}/checkout`, { method: 'POST', body: { amount } }), async () => {
      throw new Error('Payments are not connected yet. No money has been taken.');
    }),
};

export const notificationsService = {
  list: () => pick('notifications', () => http<AppNotification[]>('/notifications'), async () => (await delay(250), [...demoDb().notifications].sort((a, b) => +new Date(b.at) - +new Date(a.at)))),
  markRead: (id: string) =>
    pick('notifications', () => http<void>(`/notifications/${id}/read`, { method: 'POST' }), async () => {
      const n = demoDb().notifications.find((x) => x.id === id);
      if (n) n.read = true;
      saveDemo();
    }),
  markAllRead: () =>
    pick('notifications', () => http<void>('/notifications/read-all', { method: 'POST' }), async () => {
      demoDb().notifications.forEach((n) => (n.read = true));
      saveDemo();
    }),
};

export const statsService = {
  summary: () =>
    pick('stats', () => http<ImpactStats>('/stats/summary'), async () => {
      await delay(300);
      const db = demoDb();
      const active = db.incidents.filter((i) => INCIDENT_STATUS[i.status].active).length;
      const done = db.incidents.filter((i) => i.status === 'resolved').length;
      return {
        animalsHelped: db.incidents.filter((i) => !INCIDENT_STATUS[i.status].active).length,
        activeCases: active,
        completedRescues: done,
        volunteers: db.rescuers.filter((r) => r.verification === 'verified').length,
        reunions: db.lostFound.filter((l) => l.status === 'reunited').length,
        activeCampaigns: db.campaigns.length,
      };
    }),
};

export const activityService = {
  feed: () =>
    pick('activity', () => http<ActivityItem[]>('/activity'), async () => {
      await delay(300);
      const db = demoDb();
      const items: ActivityItem[] = [];
      for (const inc of db.incidents) {
        for (const ev of db.timelines[inc.caseId] ?? []) {
          const kind: ActivityItem['kind'] = ev.status === 'received' ? 'report' : ev.status === 'volunteer_assigned' ? 'assignment' : ev.status === 'at_vet' ? 'vet' : 'update';
          items.push({ id: ev.id, kind, text: `${ev.title} · ${inc.animalType} in ${inc.location.locality}`, at: ev.at, link: `/cases/${inc.caseId}`, locality: inc.location.locality });
        }
      }
      for (const l of db.lostFound.filter((x) => x.status === 'reunited')) items.push({ id: `re-${l.id}`, kind: 'reunion', text: `${l.name ?? 'A pet'} was reunited with their family`, at: l.date, locality: l.location.locality });
      for (const p of db.community.slice(0, 4)) items.push({ id: `c-${p.id}`, kind: 'community', text: p.title, at: p.createdAt, link: `/community/${p.id}` });
      return items.sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 14);
    }),
};
