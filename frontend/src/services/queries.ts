/** React Query hooks — the only way components read or write data. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { env } from '@/config/env';
import { queryAuthRejected } from './http';
import { onDemoChange } from '@/mocks/store';
import { supabase } from './api/supabase';
import { requestAuthRefresh } from './auth';
import { onEstimatesUpdated } from './api/locate';
import { liveIncidents } from './api/live';
import type { Availability, CommunityPost, IncidentDraft, IncidentStatus, LostFoundListing, Severity } from '@/types/domain';
import { assessmentService, assignmentService, duplicatesService, incidentsService, matchingService, vetService, type IncidentFilters } from './incidents';
import {
  activityService,
  adoptionsService,
  applicationsService,
  type ApplicationInput,
  communityService,
  donationsService,
  facilitiesService,
  lostFoundService,
  notificationsService,
  rescuersService,
  statsService,
} from './directory';

/**
 * Supabase Realtime: the signed-in user's own notifications (RLS delivers only their rows).
 * A new notification usually means a case changed (offer, assignment, status), so related
 * queries are refreshed too. The channel is removed on sign-out / unmount.
 */
export function useRealtimeNotifications(userId?: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!supabase || !userId || !env.apiBaseUrl) return;
    const ch = supabase
      .channel(`notifications:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${userId}` }, () => {
        qc.invalidateQueries({ queryKey: ['notifications'] });
        qc.invalidateQueries({ queryKey: ['incidents'] });
        qc.invalidateQueries({ queryKey: ['incident'] });
        qc.invalidateQueries({ queryKey: ['applications'] });
      })
      .subscribe();
    return () => {
      void supabase!.removeChannel(ch);
    };
  }, [qc, userId]);
}

/** Refresh every query when demo data changes (e.g. after a demo report). */
export function useDemoSync() {
  const qc = useQueryClient();
  useEffect(() => onDemoChange(() => qc.invalidateQueries()), [qc]);
  // Approximate areas resolved from report localities arrive in the background.
  useEffect(() => onEstimatesUpdated(() => qc.invalidateQueries({ predicate: (q) => ['incidents', 'incident', 'lostFound', 'facilities', 'community', 'adoptions', 'stats'].includes(String(q.queryKey[0])) })), [qc]);
}

const poll = (q: { state: { error: unknown; data?: unknown } }) => (queryAuthRejected(q.state) ? false : env.livePollMs);

/* Incidents & case workflow */
export const useIncidents = (f: IncidentFilters = {}) => useQuery({ queryKey: ['incidents', f], queryFn: () => incidentsService.list(f) });
export const useIncident = (caseId?: string, live = false) =>
  useQuery({
    queryKey: ['incident', caseId],
    queryFn: () => incidentsService.get(caseId!),
    enabled: Boolean(caseId),
    refetchInterval: live ? poll : false,
    refetchIntervalInBackground: false,
  });
export const useTimeline = (caseId?: string, live = false) =>
  useQuery({
    queryKey: ['timeline', caseId],
    queryFn: () => incidentsService.timeline(caseId!),
    enabled: Boolean(caseId),
    refetchInterval: live ? poll : false,
  });
export const useMyReports = (userId?: string) =>
  useQuery({ queryKey: ['incidents', 'mine', userId], queryFn: () => incidentsService.mine(userId!), enabled: Boolean(userId) });

export function useCreateIncident() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ draft, reporterId }: { draft: IncidentDraft; reporterId: string }) => incidentsService.create(draft, reporterId),
    onSuccess: () => qc.invalidateQueries(),
  });
}
/* Assignment workflow */
export function useReleaseCase(caseId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => assignmentService.release(caseId), onSettled: () => qc.invalidateQueries() });
}
export function useAssignCase(caseId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (rescuerId: string) => assignmentService.assign(caseId, rescuerId), onSettled: () => qc.invalidateQueries() });
}
export function useAcceptCase(caseId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => assignmentService.accept(caseId), onSettled: () => qc.invalidateQueries() });
}
export function useDeclineCase(caseId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => assignmentService.decline(caseId), onSettled: () => qc.invalidateQueries() });
}
export const useVerifyTracking = () => useMutation({ mutationFn: ({ caseId, code }: { caseId: string; code: string }) => incidentsService.verifyTracking(caseId, code) });

/* Rescuer applications */
export const useMyApplication = (userId?: string) =>
  useQuery({ queryKey: ['applications', 'mine', userId], queryFn: () => applicationsService.mine(userId!), enabled: Boolean(userId) });
export const useApplications = (enabled = true) => useQuery({ queryKey: ['applications'], queryFn: applicationsService.list, enabled });
export function useSubmitApplication() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ input, userId }: { input: ApplicationInput; userId: string }) => applicationsService.submit(input, userId),
    onSuccess: () => {
      qc.invalidateQueries();
      requestAuthRefresh();
    },
  });
}
export function useReviewApplication() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, reason }: { id: string; decision: 'approve' | 'reject'; reason?: string }) => applicationsService.review(id, decision, reason),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useUpdateStatus(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ status, note }: { status: IncidentStatus; note?: string }) => incidentsService.updateStatus(caseId, status, note),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export const useAssessment = (caseId?: string) => useQuery({ queryKey: ['assessment', caseId], queryFn: () => assessmentService.get(caseId!), enabled: Boolean(caseId), refetchInterval: (q) => (['pending', 'processing'].includes(q.state.data?.data?.status ?? '') ? 10_000 : false) });
export function useRunAssessment(caseId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => assessmentService.run(caseId), onSettled: () => qc.invalidateQueries() });
}
export const useIncidentQuestions = (caseId?: string, enabled = true) =>
  useQuery({
    queryKey: ['questions', caseId],
    queryFn: () => liveIncidents.questions(caseId!),
    enabled: Boolean(caseId && enabled),
    retry: false,
  });
export function useSubmitIncidentAnswers(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ answers, expectedRevision }: { answers: Record<string, string>; expectedRevision?: number }) =>
      liveIncidents.submitAnswers(caseId, answers, expectedRevision),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['questions', caseId] });
      void qc.invalidateQueries({ queryKey: ['assessment', caseId] });
      void qc.invalidateQueries({ queryKey: ['incident', caseId] });
    },
  });
}
export function useReviewAssessment(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (d: { action: 'confirm' | 'adjust'; severity?: Severity; note?: string }) => assessmentService.review(caseId, d),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export const useDuplicates = (caseId?: string) => useQuery({ queryKey: ['duplicates', caseId], queryFn: () => duplicatesService.candidates(caseId!), enabled: Boolean(caseId) });
export function useDecideDuplicate(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ other, decision }: { other: string; decision: 'linked' | 'separate' }) => duplicatesService.decide(caseId, other, decision),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export const useVolunteerMatches = (caseId?: string) => useQuery({ queryKey: ['matches', caseId], queryFn: () => matchingService.volunteers(caseId!), enabled: Boolean(caseId) });
export function useInviteVolunteer(caseId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (rescuerId: string) => matchingService.invite(caseId, rescuerId), onSuccess: () => qc.invalidateQueries() });
}
export function useSimulateVolunteerResponse(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ rescuerId, accept }: { rescuerId: string; accept: boolean }) => matchingService.simulateResponse(caseId, rescuerId, accept),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export const useNearbyVets = (caseId?: string) => useQuery({ queryKey: ['vets', caseId], queryFn: () => vetService.nearby(caseId!), enabled: Boolean(caseId) });
export const useVetRequests = (caseId?: string) => useQuery({ queryKey: ['vetRequests', caseId], queryFn: () => vetService.requests(caseId!), enabled: Boolean(caseId) });
export function useRequestVet(caseId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ facilityId, note }: { facilityId: string; note?: string }) => vetService.request(caseId, facilityId, note), onSuccess: () => qc.invalidateQueries() });
}

/* Directory */
export const useFacilities = () => useQuery({ queryKey: ['facilities'], queryFn: facilitiesService.list });
export const useFacility = (id?: string) => useQuery({ queryKey: ['facility', id], queryFn: () => facilitiesService.get(id!), enabled: Boolean(id) });
export const useRescuers = () => useQuery({ queryKey: ['rescuers'], queryFn: rescuersService.list });
export const useRescuer = (id?: string) => useQuery({ queryKey: ['rescuer', id], queryFn: () => rescuersService.get(id!), enabled: Boolean(id) });
export function useUpdateAvailability(rescuerId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (a: Availability) => rescuersService.updateMyAvailability(rescuerId, a), onSuccess: () => qc.invalidateQueries() });
}
export function useSetMyAlerts(rescuerId: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (on: boolean) => rescuersService.setMyAlerts(rescuerId, on), onSuccess: () => qc.invalidateQueries() });
}

/* Community & lost/found */
export const useCommunityPosts = () => useQuery({ queryKey: ['community'], queryFn: communityService.list });
export const useCommunityPost = (id?: string) => useQuery({ queryKey: ['community', id], queryFn: () => communityService.get(id!), enabled: Boolean(id) });
export function useCreatePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ post, authorName }: { post: Pick<CommunityPost, 'category' | 'title' | 'body' | 'location'>; authorName: string }) => communityService.create(post, authorName),
    onSuccess: () => qc.invalidateQueries(),
  });
}
export function useReply(id: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ body, authorName }: { body: string; authorName: string }) => communityService.reply(id, body, authorName), onSuccess: () => qc.invalidateQueries() });
}
export function useSetPostStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (s: CommunityPost['status']) => communityService.setStatus(id, s), onSuccess: () => qc.invalidateQueries() });
}

export const useLostFound = () => useQuery({ queryKey: ['lostFound'], queryFn: lostFoundService.list });
export const useLostFoundItem = (id?: string) => useQuery({ queryKey: ['lostFound', id], queryFn: () => lostFoundService.get(id!), enabled: Boolean(id) });
export const useLostFoundMatches = (id?: string) => useQuery({ queryKey: ['lostFoundMatches', id], queryFn: () => lostFoundService.matches(id!), enabled: Boolean(id) });
export function useCreateLostFound() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ listing, authorName }: { listing: Omit<LostFoundListing, 'id' | 'status' | 'authorName' | 'photos'> & { photos: File[] }; authorName: string }) =>
      lostFoundService.create(listing, authorName),
    onSuccess: () => qc.invalidateQueries(),
  });
}
export function useMarkReunited(id: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => lostFoundService.markReunited(id), onSuccess: () => qc.invalidateQueries() });
}

/* Adoption & donations */
export const useAdoptions = () => useQuery({ queryKey: ['adoptions'], queryFn: adoptionsService.list });
export const useAdoption = (id?: string) => useQuery({ queryKey: ['adoption', id], queryFn: () => adoptionsService.get(id!), enabled: Boolean(id) });
export const useCampaigns = () => useQuery({ queryKey: ['campaigns'], queryFn: donationsService.campaigns });
export const useCampaign = (id?: string) => useQuery({ queryKey: ['campaign', id], queryFn: () => donationsService.get(id!), enabled: Boolean(id) });
export const useStartCheckout = () => useMutation({ mutationFn: ({ id, amount }: { id: string; amount: number }) => donationsService.startCheckout(id, amount) });

/* Platform */
export const useNotifications = (enabled = true) => useQuery({ queryKey: ['notifications'], queryFn: notificationsService.list, enabled, refetchInterval: poll });
export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => notificationsService.markRead(id), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
}
export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: notificationsService.markAllRead, onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
}
export const useStats = () => useQuery({ queryKey: ['stats'], queryFn: statsService.summary });
export const useActivity = () => useQuery({ queryKey: ['activity'], queryFn: activityService.feed, refetchInterval: poll });
