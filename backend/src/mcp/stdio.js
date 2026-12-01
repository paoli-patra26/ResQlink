#!/usr/bin/env node
// Local MCP server over stdio (for Claude Desktop / Claude Code / MCP Inspector).
// Requires MCP_API_KEY (an rql_... key) plus the Supabase env vars in backend/.env.
// All logging goes to stderr: stdout is the MCP protocol channel.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { assertServerConfig, config } from '../config.js';
import { createMcpServer } from './server.js';
import { resolveMcpKey } from '../services/admin.js';
import { loadActor } from '../lib/actor.js';

console.log = console.error;

assertServerConfig();
const key = await resolveMcpKey(config.mcpApiKey);
if (!key) {
  console.error('MCP_API_KEY is missing, invalid or revoked. Create one with: npm run mcp:key -- <user-email> <label>');
  process.exit(1);
}
const actor = await loadActor(key.user_id, { channel: 'mcp' });
console.error(`[resqlink-mcp] acting as ${actor.displayName ?? actor.userId} (role: ${actor.role}, verified rescuer: ${actor.isVerifiedRescuer})`);
const server = createMcpServer(actor);
await server.connect(new StdioServerTransport());
