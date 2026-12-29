/** Facilities, rescuers, community, lost & found, adoption, donations, notifications, stats, activity. */
import type {
  ActivityItem,
  Availability,
  Campaign,
  CommunityPost,
  ImpactStats,
  LostFoundListing,
  LostFoundMatch,
  Rescuer,
  RescuerApplication,
} from '@/types/domain';
import { INCIDENT_STATUS } from '@/config/status';
import { haversineM } from '@/lib/format';
import { http } from './http';
import { byId, delay, hybrid, norm, pick } from './source';
import { liveAdoptions, liveApplications, liveCommunity, liveFacilities, liveLostFound, liveNotifications, liveRescuers } from './api/live';
import { env } from '@/config/env';
import { authIsLiveUser } from './api/session';
import { demoDb, saveDemo, uid } from '@/mocks/store';
import { demoActor, isAdmin, PermissionError } from '@/mocks/actor';
import { incidentsService } from './incidents';

const now = () => new Date().toISOString();

export const facilitiesService = {
  list: () => hybrid('facilities', liveFacilities.list, async () => (await delay(), demoDb().facilities), (f) => norm(f.name), { keepDemo: false }),
  get: (id: string) =>
    byId('facilities', id, () => liveFacilities.get(id), async () => {
      await delay(200);
      const f = demoDb().facilities.find((x) => x.id === id);
      if (!f) throw new Error('Facility not found');
      return f;
    }),
};

/** Public directory: VERIFIED rescuers only. The backend must filter this too (never trust the client). */
const isPublic = (r: Rescuer) => (r.verification ?? (r.verified ? 'verified' : 'pending')) === 'verified';

export const rescuersService = {
  list: () => hybrid('rescuers', liveRescuers.list, async () => (await delay(), demoDb().rescuers.filter(isPublic)), (r) => norm(r.displayName)),
  get: (id: string) =>
    byId('rescuers', id, () => liveRescuers.get(id), async () => {
      await delay(200);
      const r = demoDb().rescuers.find((x) => x.id === id);
      if (!r || (!isPublic(r) && !isAdmin())) throw new Error('Rescuer not found');
      return r;
    }),
  updateMyAvailability: (rescuerId: string, availability: Availability) =>
    byId('rescuers', rescuerId, () => liveRescuers.setAvailability(availability === 'available'), async () => {
      await delay(300);
      const r = demoDb().rescuers.find((x) => x.id === rescuerId)!;
      r.availability = availability;
      saveDemo();
      return r;
    }),
  setMyAlerts: (rescuerId: string, on: boolean) =>
    byId('rescuers', rescuerId, () => liveRescuers.setAlerts(on), async () => {
      await delay(300);
      demoDb().rescuers.find((x) => x.id === rescuerId)!.alertsOn = on;
      saveDemo();
      return on;
    }),
};

/* ---------------- Rescuer applications & verification (ASSUMED endpoints) ---------------- */

export type ApplicationInput = Omit<RescuerApplication, 'id' | 'userId' | 'submittedAt' | 'state' | 'reviewedAt' | 'reviewedBy' | 'rejectionReason' | 'rescuerId' | 'evidence'> & {
  evidence: File[];
};

export const applicationsService = {
  /** The signed-in user's latest application, or null. */
  mine: (userId: string) =>
    (authIsLiveUser() && !env.isMocked('rescuers') ? liveApplications.mine().then((data) => ({ data, source: 'live' as const })) : pick('rescuers', liveApplications.mine, async () => {
      await delay(250);
      return [...demoDb().applications].filter((a) => a.userId === userId).sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt))[0] ?? null;
    })),
  submit: (input: ApplicationInput, userId: string) =>
    pickUser(
      'rescuers',
      // The backend has no fields yet for experience, previous cases, training or documents (see docs).
      () => liveApplications.submit(input),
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
    pickUser('rescuers', liveApplications.list, async () => {
      await delay(300);
      if (!isAdmin()) throw new PermissionError('Only admins can review applications.');
      return [...demoDb().applications].sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt));
    }),
  /** Admin: approve or reject. Approval creates (or verifies) the public rescuer profile. */
  review: (id: string, decision: 'approve' | 'reject', reason?: string) =>
    pickUser('rescuers', () => liveApplications.review(id, decision, reason),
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
  list: () => hybrid('community', liveCommunity.list, async () => (await delay(), [...demoDb().community].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))), (p) => norm(p.title)),
  get: (id: string) =>
    byId('community', id, () => liveCommunity.get(id), async () => {
      await delay(200);
      const p = demoDb().community.find((x) => x.id === id);
      if (!p) throw new Error('Post not found');
      return p;
    }),
  create: (post: Pick<CommunityPost, 'category' | 'title' | 'body' | 'location'>, authorName: string) =>
    pickUser('community', () => liveCommunity.create(post), async () => {
      await delay(500);
      const p: CommunityPost = { ...post, id: uid('post'), status: 'open', authorName, authorId: 'demo-user', createdAt: now(), replies: [] };
      demoDb().community.unshift(p);
      saveDemo();
      return p;
    }),
  reply: (id: string, body: string, authorName: string) =>
    byId('community', id, () => liveCommunity.reply(id, body), async () => {
      await delay(350);
      const p = demoDb().community.find((x) => x.id === id)!;
      p.replies.push({ id: uid('r'), authorName, body, at: now() });
      saveDemo();
      return p;
    }),
  setStatus: (id: string, status: CommunityPost['status']) =>
    byId('community', id, () => liveCommunity.setStatus(id, status), async () => {
      await delay(300);
      const p = demoDb().community.find((x) => x.id === id)!;
      p.status = status;
      saveDemo();
      return p;
    }),
};

export const lostFoundService = {
  list: () => hybrid('incidents', liveLostFound.list, async () => (await delay(), [...demoDb().lostFound].sort((a, b) => +new Date(b.date) - +new Date(a.date))), (l) => norm(l.kind, l.description.slice(0, 60))),
  get: (id: string) =>
    byId('incidents', id, () => liveLostFound.get(id), async () => {
      await delay(200);
      const l = demoDb().lostFound.find((x) => x.id === id);
      if (!l) throw new Error('Listing not found');
      return l;
    }),
  create: (l: Omit<LostFoundListing, 'id' | 'status' | 'authorName' | 'photos'> & { photos: File[] }, authorName: string) =>
    pickUser('incidents', () => liveLostFound.create(l), async () => {
      await delay(600);
      const { photos: _ignored, ...rest } = l;
      void _ignored;
      const item: LostFoundListing = { ...rest, id: uid('lf'), status: 'active', authorName, photos: [] };
      demoDb().lostFound.unshift(item);
      saveDemo();
      return item;
    }),
  matches: (id: string) =>
    // No server-side matching exists yet: compare against the merged (real + demo) list in the browser.
    (async () => {
      const all = (await lostFoundService.list()).data;
      const me = all.find((x) => x.id === id);
      if (!me) return { data: [] as LostFoundMatch[], source: 'mock' as const };
      const data = all
        .filter((o) => o.id !== id && (me.kind === 'lost' ? o.kind !== 'lost' : o.kind === 'lost') && o.animalType === me.animalType && o.status === 'active')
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
      return { data, source: me.origin === 'supabase' ? ('live' as const) : ('mock' as const) };
    })(),
  markReunited: (id: string) =>
    byId('incidents', id, async (): Promise<LostFoundListing> => {
      throw new Error('Marking a real report as reunited needs a status update by a rescuer or admin.');
    }, async () => {
      await delay(300);
      const l = demoDb().lostFound.find((x) => x.id === id)!;
      l.status = 'reunited';
      saveDemo();
      return l;
    }),
};

export const adoptionsService = {
  list: () => hybrid('adoptions', liveAdoptions.list, async () => (await delay(), demoDb().adoptions), (a) => norm(a.name ?? a.id, a.animalType, a.locality)),
  get: (id: string) =>
    byId('adoptions', id, () => liveAdoptions.get(id), async () => {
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
  list: () => pickUser('notifications', liveNotifications.list, async () => (await delay(250), [...demoDb().notifications].sort((a, b) => +new Date(b.at) - +new Date(a.at)))),
  markRead: (id: string) =>
    pickUser('notifications', async () => void (await liveNotifications.markRead(id)), async () => {
      const n = demoDb().notifications.find((x) => x.id === id);
      if (n) n.read = true;
      saveDemo();
    }),
  markAllRead: () =>
    pickUser('notifications', async () => void (await liveNotifications.markAllRead()), async () => {
      demoDb().notifications.forEach((n) => (n.read = true));
      saveDemo();
    }),
};

export const statsService = {
  summary: () =>
    // Computed from the same merged lists every page uses, so numbers always agree with the map and lists.
    (async () => {
      // Campaigns exist only as demo data, so real statistics never count them.
      const [inc, res, lf, camp] = await Promise.all([incidentsService.list({ status: 'all' }), rescuersService.list(), lostFoundService.list(), env.dataMode === 'demo' ? donationsService.campaigns() : null]);
      const all = inc.data;
      const stats: ImpactStats = {
        animalsHelped: all.filter((i) => !INCIDENT_STATUS[i.status].active).length,
        activeCases: all.filter((i) => INCIDENT_STATUS[i.status].active).length,
        completedRescues: all.filter((i) => i.status === 'resolved').length,
        volunteers: res.data.filter((r) => r.verification === 'verified' || r.verified).length,
        reunions: lf.data.filter((l) => l.status === 'reunited').length,
        activeCampaigns: camp ? camp.data.length : null,
      };
      return { data: stats, source: inc.source };
    })(),
};

export const activityService = {
  feed: () =>
    // Always merged: real reports + the demo timeline (no separate activity endpoint exists).
    pick('activity', buildActivity, buildActivity).then((r) => ({ ...r, data: r.data.items, authRejected: r.data.authRejected })),
};

async function buildActivity(): Promise<{ items: ActivityItem[]; authRejected: boolean }> {
  {
      const realP = env.isMocked('incidents') ? null : incidentsService.list({ status: 'all' });
      await delay(300);
      const db = demoDb();
      const items: ActivityItem[] = [];
      // Real reports first, then the demo timeline.
      const listed = realP ? await realP : null;
      const real = listed ? listed.data.filter((i) => i.origin === 'supabase') : [];
      for (const inc of real) items.push({ id: `real-${inc.id}`, kind: 'report', text: `${inc.title ?? 'New report'} · ${inc.location.locality}`, at: inc.updatedAt, link: `/cases/${inc.caseId}`, locality: inc.location.locality });
      for (const inc of db.incidents) {
        for (const ev of db.timelines[inc.caseId] ?? []) {
          const kind: ActivityItem['kind'] = ev.status === 'received' ? 'report' : ev.status === 'volunteer_assigned' ? 'assignment' : ev.status === 'at_vet' ? 'vet' : 'update';
          items.push({ id: ev.id, kind, text: `${ev.title} · ${inc.animalType} in ${inc.location.locality}`, at: ev.at, link: `/cases/${inc.caseId}`, locality: inc.location.locality });
        }
      }
      for (const l of db.lostFound.filter((x) => x.status === 'reunited')) items.push({ id: `re-${l.id}`, kind: 'reunion', text: `${l.name ?? 'A pet'} was reunited with their family`, at: l.date, locality: l.location.locality });
      for (const p of db.community.slice(0, 4)) items.push({ id: `c-${p.id}`, kind: 'community', text: p.title, at: p.createdAt, link: `/community/${p.id}` });
      return { items: items.sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 14), authRejected: Boolean(listed && 'authRejected' in listed && listed.authRejected) };
  }
}

/** User-owned actions: live when sign-in is real (Supabase) and the API is set; otherwise the demo store. */
async function pickUser<T>(domain: Parameters<typeof pick>[0], live: () => Promise<T>, mock: () => Promise<T>) {
  if (authIsLiveUser() && !env.isMocked(domain)) return { data: await live(), source: 'live' as const };
  return { data: structuredClone(await mock()), source: 'mock' as const };
}
