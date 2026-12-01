import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';

let admin;

/**
 * Service-role client. Bypasses RLS, so it is ONLY used after the service layer
 * has authenticated the caller and checked permissions. Never sent to a browser.
 */
export function db() {
  if (!admin) {
    admin = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return admin;
}

/** Test hook. */
export function setDbForTests(client) {
  admin = client;
}
