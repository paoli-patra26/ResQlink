#!/usr/bin/env node
/**
 * OFFLINE, READ-ONLY vision-model benchmark (provider-neutral: OpenRouter or local Ollama).
 * Never writes to Supabase; photos are read from the private bucket into memory only; results go to local files.
 *
 *   node scripts/vision-eval.js --check                                  catalogue pre-flight only (no model request)
 *   node scripts/vision-eval.js --model <id> --case all                  one model × the five test incidents
 *   node scripts/vision-eval.js --model all --case serious_injury        every registered model × one incident
 *   node scripts/vision-eval.js --model all --case all                   full benchmark (enabled models × 5 incidents)
 *   node scripts/vision-eval.js --provider ollama --case all             local OLLAMA_MODEL × the five incidents
 *   node scripts/vision-eval.js --report <run folder>                    re-render report.md from results.json
 *
 * Options: --out <folder> (default backend/eval-output/<timestamp>-<provider>), --max-requests N (default
 * EVAL_MAX_REQUESTS or 30; free keys allow 50 free-model requests/day), --delay-ms N (default AI_MIN_INTERVAL_MS),
 * --max-cooldown-wait-ms N (default 660000). Models: --model (repeatable) > EVAL_OPENROUTER_MODELS > scripts/eval/registry.js.
 * Models marked disabled in the registry (currently Gemma 4 26B/31B) are never run unless --include-disabled is passed.
 * Cases: healthy, minor_injury, serious_injury, poor_quality, entrapment (or all).
 */
import 'dotenv/config';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { PROMPT_VERSION } from '../src/agent/vision/prompt.js';
import { EVAL_CASES, selectCases, selectModels } from './eval/registry.js';
import { checkModel, formatName, responseFormatFor } from './eval/catalog.js';
import { pairFile, readOnlyDb, runBenchmark } from './eval/runner.js';
import { renderReport } from './eval/report.js';

const args = process.argv.slice(2);
const many = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? args[i + 1].split(',') : [])).map((s) => s.trim()).filter(Boolean);
const one = (name) => many(name).at(-1);
const log = (...m) => console.error(...m);
const here = dirname(fileURLToPath(import.meta.url));

// --- re-render an existing run ---
if (one('--report')) {
  const dir = resolve(one('--report'));
  const saved = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'));
  writeFileSync(join(dir, 'report.md'), renderReport({ ...saved, cases: saved.cases ?? EVAL_CASES }));
  console.log(`Report: ${join(dir, 'report.md')}`);
  process.exit(0);
}

const provider = (one('--provider') ?? 'openrouter').toLowerCase();
if (!['openrouter', 'ollama'].includes(provider)) { log('--provider must be openrouter or ollama'); process.exit(1); }
const cases = selectCases([...many('--case'), ...many('--cases')]);
const models = provider === 'ollama'
  ? (many('--model').length ? many('--model') : [config.ollamaModel]).filter(Boolean).map((id) => ({ id, label: `Ollama ${id}`, role: 'local' }))
  : (() => {
    const { models: chosen, excluded } = selectModels({ cli: [...many('--model'), ...many('--models')], includeDisabled: args.includes('--include-disabled') });
    for (const m of excluded) log(`OFF  ${m.id} · ${m.disabled_reason} (pass --include-disabled to run it deliberately)`);
    return chosen;
  })();
if (!models.length) { log(provider === 'ollama' ? 'Set OLLAMA_MODEL or pass --model' : 'No models selected'); process.exit(1); }

// --- pre-flight: confirm every model id from the public catalogue (no model request, no quota) ---
const capabilities = {};
if (provider === 'openrouter') {
  const catalogue = (await (await fetch(`${config.openrouterBaseUrl}/models`)).json()).data ?? [];
  for (const m of models) {
    const cap = await checkModel(m.id, { catalogue });
    capabilities[m.id] = cap;
    log(`${cap.ok ? 'OK  ' : 'SKIP'} ${m.id}${cap.ok ? ` · image input · free · JSON: ${formatName(responseFormatFor(cap))} · endpoints: ${cap.endpoints.map((e) => e.provider).join(', ')}` : ` · ${cap.reason}`}`);
  }
  if (args.includes('--check')) process.exit(models.every((m) => capabilities[m.id].ok) ? 0 : 2);
  if (!config.openrouterApiKey) { log('OPENROUTER_API_KEY is not set in backend/.env'); process.exit(1); }
} else if (args.includes('--check')) { log('--check applies to OpenRouter models'); process.exit(1); }

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = resolve(one('--out') ?? join(here, '..', 'eval-output', `${stamp}-${provider}`));
mkdirSync(join(outDir, 'raw'), { recursive: true });
mkdirSync(join(outDir, 'final'), { recursive: true });
const opts = {
  provider,
  maxRequests: Number(one('--max-requests') ?? process.env.EVAL_MAX_REQUESTS ?? 30),
  delayMs: Number(one('--delay-ms') ?? config.visionMinIntervalMs),
  maxCooldownWaitMs: Number(one('--max-cooldown-wait-ms') ?? 660_000),
};
const meta = {
  started_at: new Date().toISOString(), provider, prompt_version: PROMPT_VERSION, max_requests: opts.maxRequests,
  max_tokens: config.visionMaxTokens, data_collection: provider === 'openrouter' ? config.visionDataCollection : 'local',
};
log(`\n${models.length} model(s) × ${cases.length} case(s), sequential · request budget ${opts.maxRequests} · output ${outDir}\n`);

const { db } = await import('../src/supabase.js');
const persist = (rows, extra = {}) => writeFileSync(join(outDir, 'results.json'), JSON.stringify({ meta: { ...meta, ...extra }, models, capabilities, cases, rows }, null, 2));
const result = await runBenchmark({
  models, cases, capabilities, opts,
  deps: {
    dbClient: readOnlyDb(db()), fetchImpl: globalThis.fetch, log,
    save: async (row, raw, final) => {
      const n = row.http.length ? `-${row.at.replace(/[:.]/g, '-').slice(11, 19)}` : '';
      writeFileSync(join(outDir, 'raw', pairFile(row.case, row.model, `${n.slice(1) || 'x'}.raw.txt`)), raw.map((t, i) => `===== reply ${i + 1} =====\n${t ?? ''}`).join('\n\n'));
      if (final) writeFileSync(join(outDir, 'final', pairFile(row.case, row.model, 'final.json')), JSON.stringify({ model_output: row.model_output, final_assessment: final }, null, 2));
    },
    onProgress: async (rows) => persist(rows),
  },
});
const finalMeta = { finished_at: new Date().toISOString(), sent: result.sent, stopped: result.stopped };
persist(result.rows, finalMeta);
writeFileSync(join(outDir, 'report.md'), renderReport({ rows: result.rows, models, cases, capabilities, meta: { ...meta, ...finalMeta } }));
log(`\nRequests sent: ${result.sent}${result.stopped ? ` · STOPPED: ${result.stopped}` : ''}`);
console.log(`Report: ${join(outDir, 'report.md')}\nResults: ${join(outDir, 'results.json')}`);
