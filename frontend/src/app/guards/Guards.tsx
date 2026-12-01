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
  if (!user) return <Gate title="Sign in to continue" body="This area is for verified rescuers and administrators." />;
  if (!can(role))
    return (
      <Gate
        title="This area is for verified rescuers"
        body={isDemo ? 'Switch the demo view to “Verified rescuer” or “Admin” using the bar at the top of the page.' : 'Ask the ResQLink team to verify your rescuer account.'}
        noSignIn
      />
    );
  return <>{children}</>;
}

function Gate({ title, body, noSignIn }: { title: string; body: string; noSignIn?: boolean }) {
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
      </div>
    </div>
  );
}
