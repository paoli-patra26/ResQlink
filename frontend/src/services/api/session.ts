import { env } from '@/config/env';
import { supabase } from './supabase';

/** True when sign-in is real (Supabase Auth) and the API is configured: user-owned actions go live. */
export const authIsLiveUser = () => Boolean(supabase) && Boolean(env.apiBaseUrl) && env.dataMode !== 'demo';
