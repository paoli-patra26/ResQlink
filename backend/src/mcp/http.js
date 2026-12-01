import { Router } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer } from './server.js';
import { resolveMcpKey } from '../services/admin.js';
import { loadActor } from '../lib/actor.js';
import { audit } from '../lib/audit.js';

/**
 * Remote MCP endpoint (Streamable HTTP, stateless).
 * Auth: `Authorization: Bearer rql_...` MCP API key, created by a verified rescuer
 * or admin via POST /api/me/mcp-keys. The key acts as its owner with the owner's
 * CURRENT role (re-read from the database on every request).
 */
export function mcpRouter() {
  const r = Router();

  r.post('/', async (req, res) => {
    const m = (req.get('authorization') ?? '').match(/^Bearer\s+(rql_[A-Za-z0-9_-]+)$/);
    const key = m ? await resolveMcpKey(m[1]) : null;
    if (!key) {
      return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Invalid or missing MCP API key' }, id: null });
    }
    let actor;
    try {
      actor = await loadActor(key.user_id, { channel: 'mcp', ip: req.ip });
    } catch (e) {
      return res.status(e.status ?? 403).json({ jsonrpc: '2.0', error: { code: -32001, message: e.message }, id: null });
    }
    if (req.body?.method === 'tools/call') {
      await audit(actor, 'mcp.tool_call', 'tool', req.body?.params?.name, { args_keys: Object.keys(req.body?.params?.arguments ?? {}) });
    }
    const server = createMcpServer(actor);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('[mcp] request failed', e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  });

  const notAllowed = (_req, res) =>
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed (stateless server: use POST)' }, id: null });
  r.get('/', notAllowed);
  r.delete('/', notAllowed);
  return r;
}
