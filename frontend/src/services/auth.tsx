import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CurrentUser, Role } from '@/types/domain';
import { env } from '@/config/env';
import { setTokenGetter } from './http';

/**
 * Auth. Live: Supabase Auth (anon key only). The ROLE is read from app_metadata.role
 * (ASSUMED — confirm with backend). Demo: switchable personas, clearly labelled.
 * The backend remains the authority for every permission.
 */

export const DEMO_PERSONAS: Record<'guest' | Role, CurrentUser | null> = {
  guest: null,
  user: { id: 'demo-user', name: 'Asha (demo reporter)', role: 'user' },
  rescuer: { id: 'res-1', name: 'Meera K. (demo rescuer)', role: 'rescuer', verified: true },
  admin: { id: 'demo-admin', name: 'Demo admin', role: 'admin' },
};

interface AuthState {
  user: CurrentUser | null;
  loading: boolean;
  isDemo: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, name: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Demo only. */
  switchPersona: (p: keyof typeof DEMO_PERSONAS) => void;
  can: (role: Role | Role[]) => boolean;
}

const Ctx = createContext<AuthState | null>(null);
let supabase: SupabaseClient | null = null;
if (env.authIsLive) supabase = createClient(env.supabaseUrl, env.supabaseAnonKey);

const PERSONA_KEY = 'resqlink.demo.persona';

export function AuthProvider({ children }: { children: ReactNode }) {
  const isDemo = !supabase;
  const [user, setUser] = useState<CurrentUser | null>(() => {
    if (!isDemo) return null;
    try {
      const p = (localStorage.getItem(PERSONA_KEY) as keyof typeof DEMO_PERSONAS) || 'user';
      return DEMO_PERSONAS[p] ?? DEMO_PERSONAS.user;
    } catch {
      return DEMO_PERSONAS.user;
    }
  });
  const [loading, setLoading] = useState(!isDemo);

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
      can: (role) => {
        if (!user) return false;
        const roles = Array.isArray(role) ? role : [role];
        return roles.includes(user.role) || (user.role === 'admin' && roles.includes('rescuer'));
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, loading, isDemo],
  );

  function switchPersonaImpl(p: keyof typeof DEMO_PERSONAS) {
    if (!isDemo) return;
    try {
      localStorage.setItem(PERSONA_KEY, p);
    } catch {
      /* ignore */
    }
    setUser(DEMO_PERSONAS[p]);
  }

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
