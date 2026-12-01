import { assertServerConfig, config } from './config.js';
import { createApp } from './app.js';

assertServerConfig();
if (!config.anthropicApiKey) console.warn('[startup] ANTHROPIC_API_KEY not set: incidents will use the labelled rule-based fallback instead of AI assessment.');
if (!config.adoptionFormUrl) console.warn('[startup] ADOPTION_FORM_URL not set: adoption listings will have no application link.');
if (!config.requireAdminMfa) console.warn('[startup] REQUIRE_ADMIN_MFA=false: admin routes accept single-factor sessions. Do not use in production.');

createApp().listen(config.port, () => {
  console.log(`ResQLink API on http://localhost:${config.port}/api  |  MCP on http://localhost:${config.port}/mcp`);
});
