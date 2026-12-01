import 'dotenv/config';

function list(v, fallback) {
  return (v ?? fallback).split(',').map((s) => s.trim()).filter(Boolean);
}
function bool(v, fallback) {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  supabaseUrl: process.env.SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  corsOrigins: list(process.env.CORS_ORIGINS, 'http://localhost:5173'),
  storageBucket: process.env.STORAGE_BUCKET ?? 'resqlink-media',
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES ?? 5 * 1024 * 1024),
  signedUrlSeconds: Number(process.env.SIGNED_URL_SECONDS ?? 3600),
  searchRadiiKm: list(process.env.SEARCH_RADII_KM, '5,10,25').map(Number).filter((n) => n > 0),
  maxNotifyPerIncident: Number(process.env.MAX_NOTIFY_PER_INCIDENT ?? 5),
  assignmentOfferMinutes: Number(process.env.ASSIGNMENT_OFFER_MINUTES ?? 120),
  requireAdminMfa: bool(process.env.REQUIRE_ADMIN_MFA, true),
  adoptionFormUrl: process.env.ADOPTION_FORM_URL ?? '',
  // Optional Google Form prefill entry IDs (e.g. entry.123456). Left blank = no prefill.
  adoptionFormEntryListingId: process.env.ADOPTION_FORM_ENTRY_LISTING_ID ?? '',
  adoptionFormEntryAnimalName: process.env.ADOPTION_FORM_ENTRY_ANIMAL_NAME ?? '',
  adoptionFormEntryType: process.env.ADOPTION_FORM_ENTRY_TYPE ?? '',
  // GenAI provider: 'auto' (default: OpenRouter if its key is set, else Anthropic if its key is set),
  // 'openrouter', 'anthropic' or 'none' (rule-based fallback only).
  aiProviderSetting: (process.env.AI_PROVIDER || 'auto').toLowerCase(),
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  openrouterApiKey: process.env.OPENROUTER_API_KEY ?? '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'anthropic/claude-opus-5.5',
  openrouterBaseUrl: (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
  // Optional OpenRouter app attribution headers (public values, not secrets).
  openrouterAppTitle: process.env.OPENROUTER_APP_TITLE || 'ResQLink',
  openrouterSiteUrl: process.env.OPENROUTER_SITE_URL || '',
  aiTimeoutMs: Number(process.env.AI_TIMEOUT_MS ?? 60000),
  agentMaxToolCalls: Number(process.env.AGENT_MAX_TOOL_CALLS ?? 8),
  agentAutoNotify: bool(process.env.AGENT_AUTO_NOTIFY, true),
  // Synthetic demo incidents at GET /api/demo/incidents (never stored, never dispatched).
  demoDataEnabled: bool(process.env.DEMO_DATA_ENABLED, false),
  mcpApiKey: process.env.MCP_API_KEY ?? '', // only used by the stdio entrypoint
  // Suspicious incident & fraud detection thresholds
  fraudIpHashSecret: process.env.FRAUD_IP_HASH_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'resqlink-dev-ip-salt',
  fraudWindowMinutes: Number(process.env.FRAUD_WINDOW_MINUTES ?? 15),
  fraudMaxReportsPerWindow: Number(process.env.FRAUD_MAX_REPORTS_PER_WINDOW ?? 4),
  fraudShortIntervalSeconds: Number(process.env.FRAUD_SHORT_INTERVAL_SECONDS ?? 45),
  fraudSimilarityThreshold: Number(process.env.FRAUD_SIMILARITY_THRESHOLD ?? 0.72),
  fraudMediumRiskThreshold: Number(process.env.FRAUD_MEDIUM_RISK_THRESHOLD ?? 35),
  fraudHighRiskThreshold: Number(process.env.FRAUD_HIGH_RISK_THRESHOLD ?? 70),
};

/**
 * The AI provider actually in use, or null when none is configured.
 * An explicitly chosen provider without its key also resolves to null (fallback runs).
 */
export function resolveAiProvider(c = config) {
  const want = c.aiProviderSetting;
  if (want === 'none') return null;
  if (want === 'openrouter') return c.openrouterApiKey ? 'openrouter' : null;
  if (want === 'anthropic') return c.anthropicApiKey ? 'anthropic' : null;
  if (c.openrouterApiKey) return 'openrouter';
  if (c.anthropicApiKey) return 'anthropic';
  return null;
}

export function assertServerConfig() {
  if (!['auto', 'openrouter', 'anthropic', 'none'].includes(config.aiProviderSetting)) {
    throw new Error(`AI_PROVIDER must be auto, openrouter, anthropic or none (got "${config.aiProviderSetting}")`);
  }
  const missing = ['supabaseUrl', 'supabaseAnonKey', 'supabaseServiceRoleKey'].filter((k) => !config[k]);
  if (missing.length) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. Copy backend/.env.example to backend/.env and fill them in.`,
    );
  }
}
