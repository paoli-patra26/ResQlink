import { lazy } from 'react';
import { createBrowserRouter } from 'react-router';
import { AppShell } from './layout/AppShell';
import { RequireAuth, RequireRole } from './guards/Guards';
import NotFound from './NotFound';

const L = (f: () => Promise<{ default: React.ComponentType }>) => {
  const C = lazy(f);
  return <C />;
};

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { path: '/', element: L(() => import('@/features/home/HomePage')) },
      { path: '/map', element: L(() => import('@/features/map/MapPage')) },
      { path: '/report', element: L(() => import('@/features/report/ReportPage')) },
      { path: '/report/done/:caseId', element: L(() => import('@/features/report/ReportDonePage')) },
      { path: '/cases/:caseId', element: L(() => import('@/features/cases/CaseTrackPage')) },
      { path: '/community', element: L(() => import('@/features/community/CommunityPage')) },
      { path: '/community/:id', element: L(() => import('@/features/community/PostPage')) },
      { path: '/lost-found/:id', element: L(() => import('@/features/lostFound/LostFoundPage')) },
      { path: '/adopt', element: L(() => import('@/features/adoption/AdoptPage')) },
      { path: '/adopt/:id', element: L(() => import('@/features/adoption/AdoptionProfilePage')) },
      { path: '/facilities', element: L(() => import('@/features/facilities/FacilitiesPage')) },
      { path: '/facilities/:id', element: L(() => import('@/features/facilities/FacilityPage')) },
      { path: '/rescuers', element: L(() => import('@/features/rescuers/RescuersPage')) },
      { path: '/rescuers/:id', element: L(() => import('@/features/rescuers/RescuerPage')) },
      { path: '/support', element: L(() => import('@/features/support/SupportPage')) },
      { path: '/support/:id', element: L(() => import('@/features/support/CampaignPage')) },
      { path: '/signin', element: L(() => import('@/features/profile/SignInPage')) },
      { path: '/me', element: <RequireAuth>{L(() => import('@/features/profile/ProfilePage'))}</RequireAuth> },
      { path: '/notifications', element: <RequireAuth>{L(() => import('@/features/notifications/NotificationsPage'))}</RequireAuth> },
      { path: '/console', element: <RequireRole need="rescuer">{L(() => import('@/features/console/ConsolePage'))}</RequireRole> },
      { path: '/console/cases/:caseId', element: <RequireRole need="rescuer">{L(() => import('@/features/console/ConsoleCasePage'))}</RequireRole> },
      { path: '/admin', element: <RequireRole need="admin">{L(() => import('@/features/admin/AdminPage'))}</RequireRole> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
