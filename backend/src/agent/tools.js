import { config } from '../config.js';
import { AGENT_TOOLS } from '../mcp/server.js';

/**
 * Call one MCP tool and record it in the audit log of this run. Never throws: a timeout, transport error,
 * rejected arguments or an unreadable result is logged and returned as a failed call, so one bad tool call
 * does not abort the rest of the coordination. A timed-out call may still finish in the background.
 */
export async function callTool(mcp, name, args, log, { timeoutMs = 15_000 } = {}) {
  const started = Date.now();
  let timer;
  try {
    const res = await Promise.race([
      mcp.callTool({ name, arguments: args }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`MCP tool "${name}" timed out after ${timeoutMs}ms`), { code: 'TIMEOUT' })), timeoutMs);
      }),
    ]);
    const payload = res.structuredContent ?? JSON.parse(res.content?.[0]?.text ?? '{}');
    log.push({ tool: name, arguments: args, is_error: !!res.isError, ms: Date.now() - started, result: summarise(payload) });
    return { payload, isError: !!res.isError };
  } catch (e) {
    const error = { code: e?.code === 'TIMEOUT' ? 'TIMEOUT' : 'MCP_CALL_FAILED', message: String(e?.message ?? e).slice(0, 300) };
    log.push({ tool: name, arguments: args, is_error: true, ms: Date.now() - started, result: { error } });
    return { payload: { error }, isError: true };
  } finally {
    clearTimeout(timer);
  }
}

export function summarise(p) {
  if (p?.error) return { error: p.error };
  if (Array.isArray(p?.results)) {
    return { ...p, results: p.results.map((r) => ({ id: r.rescuer_id ?? r.facility_id ?? r.assignment_id ?? r.id, name: r.name ?? r.title, distance_km: r.distance_km })) };
  }
  return p;
}

/** MCP tools the agent may use, in a neutral shape { name, description, inputSchema }. */
export async function agentToolList(mcp) {
  const { tools } = await mcp.listTools();
  return tools.filter((t) => AGENT_TOOLS.includes(t.name));
}

/**
 * Provider-independent guard for one model-requested tool call: enforces the
 * per-run cap, the AGENT_TOOLS allowlist and AGENT_AUTO_NOTIFY. Permissions are
 * enforced again inside the MCP server / services (agent identity).
 * Returns { content: string, isError: boolean } for the model.
 */
export async function guardedToolCall(mcp, name, input, log, counter) {
  counter.calls += 1;
  if (counter.calls > config.agentMaxToolCalls) return { content: 'Tool-call limit reached. Summarise now.', isError: true };
  if (!AGENT_TOOLS.includes(name)) return { content: 'Tool not permitted for the agent.', isError: true };
  if (name === 'notify_eligible_rescuers' && !config.agentAutoNotify) {
    log.push({ tool: name, arguments: input, is_error: true, result: { error: 'AGENT_AUTO_NOTIFY disabled' } });
    return { content: 'Automatic notification is disabled; recommend that a human sends offers.', isError: true };
  }
  const { payload, isError } = await callTool(mcp, name, input, log);
  return { content: JSON.stringify(payload).slice(0, 20000), isError };
}
