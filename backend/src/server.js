import { assertServerConfig, config, resolveAiProvider } from './config.js';
import { createApp } from './app.js';

assertServerConfig();
const aiProvider = resolveAiProvider();
if (aiProvider) console.log(`[startup] AI provider: ${aiProvider} (model: ${aiProvider === 'openrouter' ? config.openrouterModel : config.anthropicModel})`);
else console.warn('[startup] No AI provider configured (OPENROUTER_API_KEY / ANTHROPIC_API_KEY, AI_PROVIDER=' + config.aiProviderSetting + '): incidents will use the labelled rule-based fallback instead of AI assessment.');
if (!config.adoptionFormUrl) console.warn('[startup] ADOPTION_FORM_URL not set: adoption listings will have no application link.');
if (!config.requireAdminMfa) console.warn('[startup] REQUIRE_ADMIN_MFA=false: admin routes accept single-factor sessions. Do not use in production.');

const server = createApp().listen(config.port, () => {
  console.log(`ResQLink API on http://localhost:${config.port}/api  |  MCP on http://localhost:${config.port}/mcp`);
});

// Slowloris / connection-exhaustion protection
server.requestTimeout = 45_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 10_000;
