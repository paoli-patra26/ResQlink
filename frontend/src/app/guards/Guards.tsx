import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { Lock } from 'lucide-react';
import { useAuth } from '@/services/auth';
import type { Role } from '@/types/domain';
import { ButtonLink } from '@/components/ui/Button';

/** UI guards only shape the interface. The backend enforces every permission. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Gate title="Sign in to continue" body="This page shows information linked to your account." />;
  return <>{children}</>;
}

export function RequireRole({ need: role, children }: { need: Role; children: ReactNode }) {
  const { user, loading, can, isDemo } = useAuth();
  if (loading) return null;
  if (!user) return <Gate title="Sign in to continue" body={role === 'admin' ? 'This area is for ResQLink administrators.' : 'This area is for verified rescuers and administrators.'} />;
  if (!can(role)) {
    // The server keeps role 'user' until approval, so check the application state, not the role.
    if (role === 'rescuer' && user.verification === 'pending')
      return <Gate title="Your application is waiting for approval" body="An admin is reviewing your rescuer application. Until it is approved you cannot see or accept cases. We will notify you as soon as it is reviewed." noSignIn action={{ to: '/rescuers/apply', label: 'View my application' }} />;
    if (role === 'rescuer' && user.verification === 'rejected')
      return <Gate title="Your application was not approved" body="Only verified rescuers can work on cases. You can read the reason and apply again." noSignIn action={{ to: '/rescuers/apply', label: 'View my application' }} />;
    return (
      <Gate
        title={role === 'admin' ? 'This area is for admins' : 'This area is for verified rescuers'}
        body={
          isDemo
            ? `Switch the demo view to ${role === 'admin' ? '“Admin”' : '“Verified rescuer” or “Admin”'} using the bar at the top of the page.`
            : role === 'admin'
              ? 'Ask a ResQLink admin for access.'
              : 'Apply to become a rescuer. An admin verifies every application before you can take cases.'
        }
        noSignIn
        action={role === 'rescuer' ? { to: '/rescuers/apply', label: 'Apply to become a rescuer' } : undefined}
      />
    );
  }
  return <>{children}</>;
}

function Gate({ title, body, noSignIn, action }: { title: string; body: string; noSignIn?: boolean; action?: { to: string; label: string } }) {
  const { pathname, search } = useLocation();
  return (
    <div className="wrap grid min-h-[60vh] place-items-center py-16">
      <div className="max-w-md text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl border-2 border-ink bg-powder">
          <Lock className="size-6" aria-hidden />
        </span>
        <h1 className="mt-5 text-3xl font-semibold">{title}</h1>
        <p className="mt-2 text-ink-muted">{body}</p>
        {!noSignIn && (
          <ButtonLink to={`/signin?next=${encodeURIComponent(pathname + search)}`} className="mt-6">
            Sign in
          </ButtonLink>
        )}
        {action && (
          <ButtonLink to={action.to} variant="ghost" className="mt-6">
            {action.label}
          </ButtonLink>
        )}
      </div>
    </div>
  );
}
