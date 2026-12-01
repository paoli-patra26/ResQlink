#!/usr/bin/env node
// Admin helper: create an MCP API key for an existing VERIFIED RESCUER or ADMIN account.
//   npm run mcp:key -- <user-email> "<label>"
// The key is printed once; only its SHA-256 hash is stored.
import { assertServerConfig } from '../src/config.js';
import { db } from '../src/supabase.js';
import { loadActor } from '../src/lib/actor.js';
import { createMcpKey } from '../src/services/admin.js';

const [email, label = 'cli'] = process.argv.slice(2);
if (!email) {
  console.error('Usage: npm run mcp:key -- <user-email> "<label>"');
  process.exit(1);
}
assertServerConfig();
let user;
for (let page = 1; !user && page < 50; page++) {
  const { data, error } = await db().auth.admin.listUsers({ page, perPage: 200 });
  if (error) throw error;
  user = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (data.users.length < 200) break;
}
if (!user) {
  console.error(`No account found for ${email}`);
  process.exit(1);
}
const actor = await loadActor(user.id, { channel: 'system', email });
const key = await createMcpKey(actor, { label });
console.log(`Created MCP key "${key.label}" for ${email} (role: ${actor.role}).`);
console.log(`\n  ${key.api_key}\n\nStore it now — it will not be shown again.`);
