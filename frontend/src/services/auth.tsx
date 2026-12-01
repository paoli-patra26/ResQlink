import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CurrentUser, Role } from '@/types/domain';
import { env } from '@/config/env';
import { setTokenGetter } from './http';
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
  signUp: (email: string, password: string, name: string) => Promise<void>;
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

const Ctx = createContext<AuthState | null>(null);
let supabase: SupabaseClient | null = null;
if (env.authIsLive) supabase = createClient(env.supabaseUrl, env.supabaseAnonKey);

const PERSONA_KEY = 'resqlink.demo.persona';

export function AuthProvider({ children }: { children: ReactNode }) {
  const isDemo = !supabase;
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
  const [loading, setLoading] = useState(!isDemo);
  useEffect(() => (isDemo ? onDemoChange(() => setDemoTick((t) => t + 1)) : undefined), [isDemo]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const user = useMemo(() => (isDemo ? withDemoVerification(DEMO_PERSONAS[persona]) : liveUser), [isDemo, persona, liveUser, demoTick]);
  setDemoActor(isDemo ? user : null);

  useEffect(() => {
    if (!supabase) return;
    const sb = supabase;
    setTokenGetter(async () => (await sb.auth.getSession()).data.session?.access_token ?? null);
    const toUser = (s: Awaited<ReturnType<typeof sb.auth.getSession>>['data']['session']): CurrentUser | null =>
      s
        ? {
            id: s.user.id,
            email: s.user.email,
            name: (s.user.user_metadata?.name as string) || s.user.email || 'Member',
            role: ((s.user.app_metadata?.role as Role) || 'user') as Role,
            // ASSUMED claim; the backend is the authority. Without it a rescuer is treated as unverified.
            verification: s.user.app_metadata?.verification as CurrentUser['verification'],
            rescuerId: s.user.app_metadata?.rescuer_id as string | undefined,
          }
        : null;
    sb.auth.getSession().then(({ data }) => {
      setUser(toUser(data.session));
      setLoading(false);
    });
    const { data } = sb.auth.onAuthStateChange((_e, s) => setUser(toUser(s)));
    return () => data.subscription.unsubscribe();
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      isDemo,
      async signIn(email, password) {
        if (!supabase) throw new Error('Sign-in is not configured. Use a demo persona.');
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      },
      async signUp(email, password, name) {
        if (!supabase) throw new Error('Sign-up is not configured. Use a demo persona.');
        const { error } = await supabase.auth.signUp({ email, password, options: { data: { name } } });
        if (error) throw error;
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
