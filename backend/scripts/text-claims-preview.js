#!/usr/bin/env node
/**
 * READ-ONLY preview of the reporter free-text rules (src/lib/reportedTextClaims.js, used by finalizeAssessment).
 * No database write, no model call. Prints Markdown tables for review.
 *
 *   node scripts/text-claims-preview.js                      curated example sentences only (no database)
 *   node scripts/text-claims-preview.js --db [--run <folder>] + real incidents (SELECT only) and, with --run, the saved
 *                                                              benchmark outputs re-finalized with the current rules
 */
import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { evaluateTextClaims, TEXT_CLAIMS_VERSION } from '../src/lib/reportedTextClaims.js';
import { finalizeAssessment } from '../src/agent/vision/finalize.js';
import { EVAL_CASES, slug } from './eval/registry.js';

export const EXAMPLES = [
  'Dog was hit by a bike near the signal and is lying on the road.',
  'Suspected fractured lower limbs after being run over by a car.',
  'The dog was almost hit by a car, it ran away and looks fine.',
  'Hit by a car last year, the leg healed; now it just needs food.',
  "Not bleeding, but it can't put weight on the back leg.",
  'Puppy is not moving and not responding since morning.',
  'Maybe a fracture? The paw looks swollen.',
  'Dog sleeping in the car park near the bus stop.',
  'Cow stuck in an open drain since morning.',
  'Bleeding a lot from the head after a bike accident.',
  'No injuries, just lost and hungry.',
  'Dog met with an accident near Silk Board, unable to get up.',
  'Fell from the third floor terrace, crying in pain.',
  'Dogs were fighting; one is limping and bleeding a little.',
  'The dog had fits twice today.',
  'He ate rat poison an hour ago and is vomiting.',
  'Old wound on the back with maggots.',
  'Gaadi ne takkar maari, kutta uth nahi pa raha.',
];

const esc = (t) => String(t ?? '').replace(/\|/g, '\\|');
const flags = (c) => [c.status !== 'active' && c.status.replace(/_/g, ' '), c.hedged && 'hedged'].filter(Boolean).join(', ');
const claimList = (claims) => claims.map((c) => `${c.rule}: "${esc(c.matched)}"${flags(c) ? ` (${flags(c)})` : ''}`).join('<br>') || '—';
const floorList = (e) => e.floors.map((f) => `${f.severity.toUpperCase()}/${f.urgency} (${f.rule}${f.capped_from ? `, capped from ${f.capped_from}` : ''})`).join('<br>') || (e.mild.length ? `mild: ${e.mild.join(', ')}` : 'none');
const asks = (e) => [...e.followUps, ...e.followUpKeys.map((k) => `ask: ${k}`), ...e.conflicts].map(esc).join('<br>') || '—';

const L = [`Lexicon \`${TEXT_CLAIMS_VERSION}\` (active in finalizeAssessment).`, ''];
L.push('### Example sentences (written for review, not real reports)', '', '| # | Reporter text | Claims found | Floor | Follow-up / notes |', '|---|---|---|---|---|');
EXAMPLES.forEach((t, i) => { const e = evaluateTextClaims({ description: t }, {}); L.push(`| ${i + 1} | ${esc(t)} | ${claimList(e.claims)} | ${floorList(e)} | ${asks(e)} |`); });

if (process.argv.includes('--db')) {
  const { db } = await import('../src/supabase.js');
  const { answersOnly } = await import('../src/lib/symptoms.js');
  const { data: rows, error } = await db().from('incidents').select('id, external_key, category, species, animal_count, age_group, incident_subtype, injury_or_condition, description, additional_information, reported_symptoms, medical_attention_required, someone_helping, area_locality, completeness_status, missing_information').limit(2000);
  if (error) throw new Error('Could not read incidents');
  L.push('', `### Real incidents (read-only; ${rows.length} reports)`, '', 'Only the matched words are shown, not the full report.', '', '| Incident | Claims found | Floor | Follow-up / notes |', '|---|---|---|---|');
  for (const r of rows) {
    const answers = answersOnly(r.reported_symptoms);
    const e = evaluateTextClaims({ ...r, reported_symptoms: answers }, answers);
    const key = r.external_key ?? EVAL_CASES.find((c) => c.incident_id === r.id)?.key ?? r.id.slice(0, 8);
    L.push(`| ${key} (${r.category}) | ${claimList(e.claims)} | ${floorList(e)} | ${asks(e)} |`);
  }
  const run = process.argv[process.argv.indexOf('--run') + 1];
  if (process.argv.includes('--run') && run && existsSync(join(resolve(run), 'results.json'))) {
    const saved = JSON.parse(readFileSync(join(resolve(run), 'results.json'), 'utf8'));
    L.push('', '### Saved benchmark outputs: result at the time vs the same model output with the current rules', '', '| Case | Model | Saved final | Now (current rules) | Changed |', '|---|---|---|---|---|');
    for (const c of EVAL_CASES) {
      const row = rows.find((x) => x.id === c.incident_id);
      if (!row) continue;
      const inc = { ...row, reported_symptoms: answersOnly(row.reported_symptoms), latitude: null, longitude: null };
      for (const r of saved.rows.filter((x) => x.case === c.key && x.ok)) {
        const file = join(resolve(run), 'final', `${c.key}__${slug(r.model)}.final.json`);
        const before = JSON.parse(readFileSync(file, 'utf8'));
        const now = finalizeAssessment(before.model_output, inc, { images: c.media_ids.map((id) => ({ media_id: id })), modelId: r.model });
        const a = before.final_assessment;
        const changed = a.severity !== now.severity || a.urgency_level !== now.urgency_level || a.review_queue !== now.review_queue;
        L.push(`| ${c.label} | ${r.model_label ?? r.model} | ${a.severity.toUpperCase()}/${a.urgency_level} (review ${a.review_queue}) | ${now.severity.toUpperCase()}/${now.urgency_level} (review ${now.review_queue}) | ${changed ? '**yes**' : 'no'} |`);
      }
    }
  }
}
console.log(L.join('\n'));
