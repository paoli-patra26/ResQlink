import { assertServerConfig, config, resolveAiProvider, resolveCoordinationProvider } from './config.js';
import { createApp } from './app.js';
import { checkClaudeKey, recoverAssessments, startRecoverySweeper } from './agent/workflow.js';
import { alertRecentIncidents } from './services/alerts.js';

assertServerConfig();
const assessment = resolveAiProvider();
const coordination = resolveCoordinationProvider();
if (assessment === 'openrouter') console.log(`[startup] AI assessment: OpenRouter free vision models (in order): ${config.visionModels.join(' → ')}`);
else if (assessment === 'anthropic') console.log(`[startup] AI assessment: Anthropic (${config.anthropicModel}), at most ${config.anthropicMaxReports} reports, then ${config.openrouterApiKey ? 'the free OpenRouter models' : 'skipped'}`);
else console.warn(`[startup] No AI assessment provider configured (OPENROUTER_API_KEY / ANTHROPIC_API_KEY, AI_PROVIDER=${config.aiProviderSetting}): assessments are recorded as skipped and no automatic coordination runs.`);
console.log(`[startup] MCP coordination: ${coordination ? `${coordination} LLM${coordination === 'openrouter' ? ` (${config.openrouterModel})` : ''}` : 'deterministic (validated assessment → MCP tools)'}`);
if (!config.adoptionFormUrl) console.warn('[startup] ADOPTION_FORM_URL not set: adoption listings will have no application link.');
if (!config.requireAdminMfa) console.warn('[startup] REQUIRE_ADMIN_MFA=false: admin routes accept single-factor sessions. Do not use in production.');

const server = createApp().listen(config.port, config.host, () => {
  console.log(`ResQLink API on http://${config.host}:${config.port}/api  |  MCP on http://${config.host}:${config.port}/mcp`);
  if (assessment === 'anthropic') {
    checkClaudeKey().then((r) => (r.ok ? console.log : console.error)(`[startup] ${r.message}`));
  }
  recoverAssessments()
    .then((r) => console.log(`[startup] AI recovery: ${JSON.stringify(r)}`))
    .catch((e) => console.error('[startup] assessment recovery failed:', e.message));
  startRecoverySweeper();
  alertRecentIncidents()
    .then((n) => console.log(`[startup] alert re-check for ${n} recent incident(s)`))
    .catch((e) => console.error('[startup] alert re-check failed:', e.message));
});

// Slowloris / connection-exhaustion protection (allow 90s for slow mobile voice uploads + STT)
server.requestTimeout = 90_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 10_000;
