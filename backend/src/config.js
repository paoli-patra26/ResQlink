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
  host: process.env.HOST || '127.0.0.1',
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
  // Assessment provider: 'auto' (default: OpenRouter FREE vision models if OPENROUTER_API_KEY is set,
  // else Anthropic if ANTHROPIC_API_KEY is set), 'openrouter', 'anthropic' or 'none'.
  aiProviderSetting: (process.env.AI_PROVIDER || 'auto').toLowerCase(),
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  openrouterApiKey: process.env.OPENROUTER_API_KEY ?? '',
  // Multimodal assessment: FREE models only, tried in this order (primary → fallback 1 → fallback 2).
  visionModels: [
    process.env.OPENROUTER_VISION_MODEL || 'google/gemma-4-26b-a4b-it:free',
    process.env.OPENROUTER_FALLBACK_MODEL || 'google/gemma-4-31b-it:free',
    process.env.OPENROUTER_SECONDARY_FALLBACK_MODEL || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  ].map((m) => m.trim()).filter(Boolean),
  // Models known to accept response_format (from the OpenRouter catalogue); others get prompt-only JSON.
  visionJsonModeModels: list(process.env.OPENROUTER_JSON_MODE_MODELS, 'google/gemma-4-26b-a4b-it:free,google/gemma-4-31b-it:free'),
  // Free endpoints may log/use prompts; 'deny' would usually leave no free endpoint. Disclosed to reporters.
  visionDataCollection: process.env.OPENROUTER_VISION_DATA_COLLECTION === 'deny' ? 'deny' : 'allow',
  visionTimeoutMs: Number(process.env.AI_VISION_TIMEOUT_MS || 90000),
  visionMaxImages: Number(process.env.AI_MAX_IMAGES || 3),
  visionMaxImageBytes: Number(process.env.AI_MAX_IMAGE_BYTES || 4_500_000),
  visionMaxTokens: Number(process.env.AI_VISION_MAX_TOKENS || 12000),
  visionMaxHttpCalls: Number(process.env.AI_MAX_CALLS_PER_ASSESSMENT || 5),
  // Per-model cooldown after a 429 (in-memory; rebuilt from recent attempt logs after a restart).
  modelCooldownMs: Number(process.env.AI_MODEL_COOLDOWN_MS || 600_000),
  modelCooldownMinMs: Number(process.env.AI_MODEL_COOLDOWN_MIN_MS || 30_000),
  modelCooldownMaxMs: Number(process.env.AI_MODEL_COOLDOWN_MAX_MS || 3_600_000),
  // When every model is cooling down: put the assessment back in the queue (bounded), not fail at once.
  visionMaxDeferrals: Number(process.env.AI_MAX_DEFERRALS || 3),
  // Restart recovery: a 'processing' row older than this is treated as interrupted; at most this many automatic retries per incident.
  staleProcessingMinutes: Number(process.env.AI_STALE_PROCESSING_MINUTES || 15),
  recoveryMaxAutoRetries: Number(process.env.AI_RECOVERY_MAX_AUTO_RETRIES || 1),
  recoverySweepMs: Number(process.env.AI_RECOVERY_SWEEP_MS || 300_000),
  // Broadcast alerts: alert even if the AI has not finished within this time; startup re-check window.
  alertMaxWaitMs: Number(process.env.AI_ALERT_MAX_WAIT_MS || 120_000),
  alertStartupSweepHours: Number(process.env.ALERT_STARTUP_SWEEP_HOURS || 6),
  visionMinIntervalMs: Number(process.env.AI_MIN_INTERVAL_MS || 4000),
  // Photos go to the AI unless the reporter declined (opt_out) / only if they agreed (opt_in).
  aiPhotoConsentMode: process.env.AI_PHOTO_CONSENT_MODE === 'opt_in' ? 'opt_in' : 'opt_out',
  // Optional LLM for the MCP coordination step via OpenRouter. Empty = no OpenRouter LLM coordination
  // (Anthropic if configured, otherwise deterministic coordination from the validated assessment).
  openrouterModel: process.env.OPENROUTER_MODEL || '',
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
  // ElevenLabs Speech-to-Text (server-side only, never exposed to frontend)
  elevenlabsApiKey: process.env.ELEVENLABS_API_KEY ?? '',
  elevenlabsSttModel: process.env.ELEVENLABS_STT_MODEL || 'scribe_v1',
  maxAudioBytes: Number(process.env.MAX_AUDIO_BYTES ?? 10 * 1024 * 1024),
};

/** True for OpenRouter free variants only. Paid models are never used for the vision assessment. */
export const isFreeModel = (id) => typeof id === 'string' && id.endsWith(':free');

/**
 * Provider for the multimodal ASSESSMENT, or null when none is configured.
 * An explicitly chosen provider without its key resolves to null.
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

/**
 * LLM used for the MCP COORDINATION step: 'anthropic' (existing agent), 'openrouter' only when
 * OPENROUTER_MODEL is set explicitly, or null = deterministic coordination via the same MCP tools.
 */
export function resolveCoordinationProvider(c = config) {
  if (c.aiProviderSetting === 'none') return null;
  if (c.aiProviderSetting !== 'openrouter' && c.anthropicApiKey) return 'anthropic';
  if (c.aiProviderSetting !== 'anthropic' && c.openrouterApiKey && c.openrouterModel) return 'openrouter';
  return null;
}

export function assertServerConfig() {
  const paid = config.visionModels.filter((m) => !isFreeModel(m));
  if (paid.length) throw new Error(`Vision models must be OpenRouter ":free" variants. Not allowed: ${paid.join(', ')}`);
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
