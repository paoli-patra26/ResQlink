import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase as sharedClient } from './api/supabase';
import { me as fetchMe } from './api/live';
import type { CurrentUser, Role } from '@/types/domain';
import { env } from '@/config/env';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, asAutomatic, queryAuthRejected, setTokenGetter } from './http';
import { setDemoActor } from '@/mocks/actor';
import { demoDb, onDemoChange } from '@/mocks/store';

/**
 * Auth. Live: Supabase Auth (anon key only). The ROLE is read from app_metadata.role
 * (ASSUMED — confirm with backend). Demo: switchable personas, clearly labelled.
 * The backend remains the authority for every permission.
 */

export type PersonaKey = 'guest' | 'user' | 'applicant' | 'rescuer' | 'rescuer2' | 'admin';

export const DEMO_PERSONAS: Record<PersonaKey, CurrentUser | null> = {
  guest: null,
  user: { id: 'demo-user', name: 'Asha (demo reporter)', role: 'user' },
  applicant: { id: 'demo-applicant', name: 'Ravi T. (demo applicant)', role: 'rescuer', verification: 'pending' },
  rescuer: { id: 'res-1', name: 'Meera K. (demo rescuer)', role: 'rescuer', verified: true, verification: 'verified', rescuerId: 'res-1' },
  rescuer2: { id: 'res-4', name: 'Kavya S. (demo rescuer)', role: 'rescuer', verified: true, verification: 'verified', rescuerId: 'res-4' },
  admin: { id: 'demo-admin', name: 'Demo admin', role: 'admin' },
};

export const PERSONA_LABEL: Record<PersonaKey, string> = {
  guest: 'Guest',
  user: 'Reporter',
  applicant: 'Rescuer applicant',
  rescuer: 'Verified rescuer (Meera)',
  rescuer2: 'Verified rescuer (Kavya)',
  admin: 'Admin',
};

/** Demo: a rescuer's verification comes from their latest application in the demo store. */
function withDemoVerification(u: CurrentUser | null): CurrentUser | null {
  if (!u || u.role !== 'rescuer') return u;
  const app = [...demoDb().applications].filter((a) => a.userId === u.id).sort((a, b) => +new Date(b.submittedAt) - +new Date(a.submittedAt))[0];
  if (!app) return u;
  return { ...u, verification: app.state, verified: app.state === 'verified', rescuerId: app.rescuerId ?? u.rescuerId };
}

interface AuthState {
  user: CurrentUser | null;
  loading: boolean;
  isDemo: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, name: string) => Promise<{ needsEmailConfirmation: boolean }>;
  resendConfirmation: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Demo only. */
  switchPersona: (p: PersonaKey) => void;
  persona: PersonaKey;
  /**
   * UI gating only. 'rescuer' means a VERIFIED rescuer (admins included). The backend must enforce
   * every one of these rules; hiding a button is not security.
   */
  can: (role: Role | Role[]) => boolean;
}

/** Turn Supabase Auth errors into clear, actionable messages for users. */
function formatAuthError(err: { message?: string; code?: string; status?: number }): Error {
  const code = err.code ?? '';
  const msg = err.message ?? '';
  if (code === 'over_email_send_rate_limit' || err.status === 429 || /rate limit/i.test(msg)) {
    return new Error(
      'Too many confirmation emails were sent recently (Supabase email rate limit reached). Please wait a few minutes and try again, or ask an administrator to configure custom SMTP in Supabase Auth settings.',
    );
  }
  if (code === 'user_already_exists' || /already registered/i.test(msg)) {
    return new Error('An account with this email already exists. Try signing in instead.');
  }
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) {
    return new Error('Incorrect email or password. Please check your credentials and try again.');
  }
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(msg)) {
    return new Error('Please confirm your email address using the link sent to your inbox before signing in.');
  }
  if (code === 'weak_password') {
    return new Error('Password is too weak. Use at least 8 characters.');
  }
  if (code === 'signup_disabled') {
    return new Error('New account registration is currently disabled.');
  }
  return new Error(msg || 'Authentication failed. Please try again.');
}

const Ctx = createContext<AuthState | null>(null);
const supabase: SupabaseClient | null = sharedClient;

const PERSONA_KEY = 'resqlink.demo.persona';

/** Ask the provider to re-read the server's view of the user (role, verification) after a change. */
const refreshListeners = new Set<() => void>();
let meCache: { token: string; at: number; p: ReturnType<typeof fetchMe> } | null = null;
const meFor = (token: string, force: boolean) => {
  if (force || !meCache || meCache.token !== token || Date.now() - meCache.at > 15_000) {
    const p = fetchMe();
    meCache = { token, at: Date.now(), p };
    p.catch(() => {
      if (meCache?.p === p) meCache = null;
    });
  }
  return meCache.p;
};
export const requestAuthRefresh = () => refreshListeners.forEach((l) => l());

export function AuthProvider({ children }: { children: ReactNode }) {
  const isDemo = !supabase && !import.meta.env.PROD && env.dataMode !== 'live';
  const qc = useQueryClient();
  const [persona, setPersona] = useState<PersonaKey>(() => {
    try {
      const p = localStorage.getItem(PERSONA_KEY) as PersonaKey | null;
      return p && p in DEMO_PERSONAS ? p : 'user';
    } catch {
      return 'user';
    }
  });
  const [demoTick, setDemoTick] = useState(0);
  const [liveUser, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  useEffect(() => (isDemo ? onDemoChange(() => setDemoTick((t) => t + 1)) : undefined), [isDemo]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const user = useMemo(() => (isDemo ? withDemoVerification(DEMO_PERSONAS[persona]) : liveUser), [isDemo, persona, liveUser, demoTick]);
  // Demo records stay workable for real users too (labelled as demo); real records are checked by the server.
  setDemoActor(user);

  useEffect(() => {
    if (!supabase) return;
    const sb = supabase;
    setTokenGetter(async () => (await sb.auth.getSession()).data.session?.access_token ?? null);
    const toUser = (s: Awaited<ReturnType<typeof sb.auth.getSession>>['data']['session']): CurrentUser | null =>
      s
        ? {
            id: s.user.id,
            email: s.user.email,
            name: (s.user.user_metadata?.display_name as string) || (s.user.user_metadata?.name as string) || s.user.email || 'Member',
            role: 'user' as Role, // replaced by GET /api/me

          }
        : null;
    // The server decides role and verification (GET /api/me); the session only says who is signed in.
    const resolve = async (s: Parameters<typeof toUser>[0], force = false) => {
      const base = toUser(s);
      if (!base || !env.apiBaseUrl) return base;
      try {
        const m = await meFor(s!.access_token, force);
        return { ...base, ...m, name: m.name || base.name, role: m.role ?? 'user' } as CurrentUser;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          await sb.auth.signOut({ scope: 'local' });
          return null;
        }
        return { ...base, role: 'user' as Role, verification: undefined }; // API down: least privilege
      }
    };
    sb.auth.getSession().then(async ({ data }) => {
      setUser(await resolve(data.session));
      setLoading(false);
    });
    const onRefresh = () => void sb.auth.getSession().then(async ({ data }) => setUser(await resolve(data.session, true)));
    refreshListeners.add(onRefresh);
    const { data } = sb.auth.onAuthStateChange((e, s) => {
      if (e === 'INITIAL_SESSION') return;
      // Defer out of the auth callback (supabase-js recommendation), then resolve the role.
      setTimeout(() => {
        void asAutomatic(e === 'TOKEN_REFRESHED', () => resolve(s)).then(setUser);
        if (s && (e === 'SIGNED_IN' || e === 'TOKEN_REFRESHED' || e === 'MFA_CHALLENGE_VERIFIED')) void qc.invalidateQueries({ predicate: (q) => queryAuthRejected(q.state) });
      }, 0);
    });
    return () => {
      data.subscription.unsubscribe();
      refreshListeners.delete(onRefresh);
    };
  }, [qc]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      isDemo,
      async signIn(email, password) {
        if (!supabase) throw new Error('Sign-in is not configured. Use a demo persona.');
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw formatAuthError(error);
      },
      async signUp(email, password, name) {
        if (!supabase) throw new Error('Sign-up is not configured. Use a demo persona.');
        const emailRedirectTo = typeof window !== 'undefined' ? `${window.location.origin}/signin` : undefined;
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { display_name: name, name },
            emailRedirectTo,
          },
        });
        if (error) throw formatAuthError(error);
        // When email confirmation is enabled, Supabase returns a user with empty identities for duplicate emails.
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          throw new Error('An account with this email already exists. Try signing in instead.');
        }
        return { needsEmailConfirmation: !data.session };
      },
      async resendConfirmation(email) {
        if (!supabase) throw new Error('Sign-up is not configured. Use a demo persona.');
        const emailRedirectTo = typeof window !== 'undefined' ? `${window.location.origin}/signin` : undefined;
        const { error } = await supabase.auth.resend({
          type: 'signup',
          email,
          options: { emailRedirectTo },
        });
        if (error) throw formatAuthError(error);
      },
      async signOut() {
        if (supabase) await supabase.auth.signOut();
        else switchPersonaImpl('guest');
      },
      switchPersona: (p) => switchPersonaImpl(p),
      persona,
      can: (role) => {
        if (!user) return false;
        const roles = Array.isArray(role) ? role : [role];
        if (user.role === 'admin') return roles.includes('admin') || roles.includes('rescuer') || roles.includes('user');
        if (user.role === 'rescuer') return (roles.includes('rescuer') && user.verification === 'verified') || roles.includes('user');
        return roles.includes(user.role);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, loading, isDemo, persona],
  );

  function switchPersonaImpl(p: PersonaKey) {
    if (!isDemo) return;
    try {
      localStorage.setItem(PERSONA_KEY, p);
    } catch {
      /* ignore */
    }
    setPersona(p);
  }

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
