/**
 * The ONE Supabase browser client (Auth + Realtime only). Uses the publishable key, never a
 * service-role key. ResQLink tables are deliberately not readable from the browser (RLS + grants):
 * all data goes through the backend API (docs/API_CONTRACT.md on feature/backend-mcp).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/config/env';

export const supabase: SupabaseClient | null = env.authIsLive ? createClient(env.supabaseUrl, env.supabaseAnonKey) : null;

export async function accessToken(): Promise<string | null> {
  if (!supabase) return null;
  return (await supabase.auth.getSession()).data.session?.access_token ?? null;
}
