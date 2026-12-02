import { lazy } from 'react';
import { createBrowserRouter, Navigate, useParams } from 'react-router';
import { AppShell } from './layout/AppShell';
import { RequireAuth, RequireRole } from './guards/Guards';
import NotFound from './NotFound';

const L = (f: () => Promise<{ default: React.ComponentType }>) => {
  const C = lazy(f);
  return <C />;
};

/** Old /console links keep working. */
function ConsoleCaseRedirect() {
  const { caseId } = useParams();
  return <Navigate to={`/reports/cases/${caseId ?? ''}`} replace />;
}

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { path: '/', element: L(() => import('@/features/home/HomePage')) },
      { path: '/map', element: L(() => import('@/features/map/MapPage')) },
      { path: '/report', element: L(() => import('@/features/report/ReportPage')) },
      { path: '/report/done/:caseId', element: L(() => import('@/features/report/ReportDonePage')) },
      { path: '/cases/:caseId', element: L(() => import('@/features/cases/CaseTrackPage')) },
      { path: '/track', element: L(() => import('@/features/cases/TrackPage')) },
      { path: '/community', element: L(() => import('@/features/community/CommunityPage')) },
      { path: '/community/:id', element: L(() => import('@/features/community/PostPage')) },
      { path: '/lost-found/:id', element: L(() => import('@/features/lostFound/LostFoundPage')) },
      { path: '/adopt', element: L(() => import('@/features/adoption/AdoptPage')) },
      { path: '/adopt/:id', element: L(() => import('@/features/adoption/AdoptionProfilePage')) },
      { path: '/facilities', element: L(() => import('@/features/facilities/FacilitiesPage')) },
      { path: '/facilities/:id', element: L(() => import('@/features/facilities/FacilityPage')) },
      { path: '/rescuers', element: L(() => import('@/features/rescuers/RescuersPage')) },
      { path: '/rescuers/apply', element: <RequireAuth>{L(() => import('@/features/rescuers/ApplyPage'))}</RequireAuth> },
      { path: '/rescuers/:id', element: L(() => import('@/features/rescuers/RescuerPage')) },
      { path: '/support', element: L(() => import('@/features/support/SupportPage')) },
      { path: '/support/:id', element: L(() => import('@/features/support/CampaignPage')) },
      { path: '/signin', element: L(() => import('@/features/profile/SignInPage')) },
      { path: '/me', element: <RequireAuth>{L(() => import('@/features/profile/ProfilePage'))}</RequireAuth> },
      { path: '/notifications', element: <RequireAuth>{L(() => import('@/features/notifications/NotificationsPage'))}</RequireAuth> },
      { path: '/reports', element: <RequireRole need="rescuer">{L(() => import('@/features/reports/ReportsPage'))}</RequireRole> },
      { path: '/reports/cases/:caseId', element: <RequireRole need="rescuer">{L(() => import('@/features/reports/ReportCasePage'))}</RequireRole> },
      { path: '/console', element: <Navigate to="/reports" replace /> },
      { path: '/console/cases/:caseId', element: <ConsoleCaseRedirect /> },
      { path: '/admin', element: <RequireRole need="admin">{L(() => import('@/features/admin/AdminPage'))}</RequireRole> },
      { path: '/admin/observability', element: <RequireRole need="admin">{L(() => import('@/features/admin/ObservabilityPage'))}</RequireRole> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
