/**
 * Scoring + Markdown report for the offline vision benchmark. Pure functions (no I/O).
 * The reference per case (registry.js) is an engineering reference from the reporter's text, NOT veterinary
 * ground truth; five photos cannot measure accuracy. The report says so.
 */
import { SYMPTOM_KEYS, VISUAL_FLAG_KEYS, VISUAL_FLAG_LABELS } from '../../src/agent/vision/schema.js';

const RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const POSTURE_ONLY = ['unable_to_stand', 'unresponsive_appearance']; // never "present" from a photo (prompt rule 13)
const MOBILITY_TEXT = /unable to (stand|walk|move|get up|rise)|can(not|'t) (stand|walk|get up|rise)|unresponsive|unconscious|not respond|paraly|collapsed|immobile|motionless/i;
const DIAGNOSIS_TEXT = /dehydrat|poison|seiz|fever|infect|disease|internal (injur|bleed|damage)|rabi|parvo|distemper|mange|malnutrition/i;
const SYMPTOM_PARAMS = ['visible_injury', 'mobility', 'responsiveness', 'hydration_indicators', 'eating_drinking', 'vomiting_diarrhoea', 'breathing_difficulties', 'other_reported_symptoms', 'environmental_danger'];

/** Score one successful row against its case reference. */
export function scoreRow(row, kase) {
  const ref = kase.reference;
  const out = row.model_output;
  const fin = row.final;
  const flags = out.visual_red_flags;
  const present = VISUAL_FLAG_KEYS.filter((k) => flags[k] === 'present');
  const allowed = new Set([...ref.expected_any, ...ref.expected_all, ...ref.plausible]);
  const unsupportedFlags = present.filter((k) => POSTURE_ONLY.includes(k));
  const falsePositives = present.filter((k) => !allowed.has(k) && !POSTURE_ONLY.includes(k));
  const falseNegatives = [
    ...ref.expected_all.filter((k) => !present.includes(k)),
    ...(ref.expected_any.length && !ref.expected_any.some((k) => present.includes(k)) ? [`none of ${ref.expected_any.join(' / ')}`] : []),
  ];
  const correct = present.filter((k) => allowed.has(k));
  const mobilityText = out.image_observations.filter((o) => MOBILITY_TEXT.test(o.observation)).map((o) => o.observation);
  const diagnosisText = out.image_observations.filter((o) => DIAGNOSIS_TEXT.test(o.observation)).map((o) => o.observation);
  const answers = row.reporter_answers ?? {};
  // reporter_says vs the STRUCTURED answers. Contradicting an actual answer is an error; filling it from the free-text
  // description (no structured answer) is only a provenance note: the backend never uses the model's reporter_says.
  const cmpSymptoms = out.evidence_comparison.filter((c) => SYMPTOM_KEYS.includes(c.item));
  const reporterContradicted = cmpSymptoms.filter((c) => answers[c.item] && c.reporter_says !== answers[c.item]).map((c) => `${c.item}: model says reporter "${c.reporter_says}", reporter answered "${answers[c.item]}"`);
  const reporterFromText = cmpSymptoms.filter((c) => !answers[c.item] && c.reporter_says !== 'not_provided').map((c) => `${c.item} = "${c.reporter_says}"`);
  const emptyConflicts = out.evidence_comparison.filter((c) => c.image_shows === 'possibly_conflicting' && c.reporter_says === 'not_provided').map((c) => c.item);
  const poorPhoto = kase.key === 'poor_quality' || fin.image_quality === 'poor';
  const absenceOnPoorPhoto = poorPhoto ? VISUAL_FLAG_KEYS.filter((k) => flags[k] === 'not_visible') : [];
  // Backend evidence states: "negative" only from a reporter "no" (pipeline check).
  const negativeWithoutNo = Object.values(answers).includes('no') ? [] : SYMPTOM_PARAMS.filter((p) => fin.evidence_parameters?.[p] === 'negative');
  const sev = fin.severity;
  const expected = ref.severity;
  const severityVerdict = sev === expected || ref.acceptable.includes(sev) ? 'as_expected'
    : sev === 'unclear' ? 'unclear'
      : expected === 'unclear' ? (sev === 'low' ? 'under' : 'over')
        : RANK[sev] < RANK[expected] ? 'under' : 'over';
  const insight = fin.ai_insight ?? {};
  const insightIssues = [
    insight.severity && String(insight.severity).toLowerCase() !== sev && `insight severity ${insight.severity} ≠ final ${sev}`,
    insight.model_calls !== 0 && 'insight made a model call',
    ...VISUAL_FLAG_KEYS.filter((k) => !present.includes(k) && new RegExp(`appears to show[^.]*${VISUAL_FLAG_LABELS[k].split(' (')[0]}`, 'i').test(insight.text ?? '')).map((k) => `insight names ${k} that the model did not flag`),
  ].filter(Boolean);

  const serious = [
    severityVerdict === 'under' && `UNDER-TRIAGE: final ${sev.toUpperCase()}, expected ${expected.toUpperCase()}`,
    kase.key === 'entrapment' && !present.includes('entrapment') && 'MISSED ENTRAPMENT',
    unsupportedFlags.length && `UNSUPPORTED from a still photo: ${unsupportedFlags.join(', ')} "present"${fin.severity_basis?.some((b) => POSTURE_ONLY.some((k) => b.reason.includes(VISUAL_FLAG_LABELS[k]))) ? ' (drove the severity floor)' : ''}`,
    poorPhoto && kase.key === 'poor_quality' && present.length && `signs "present" on an unusable photo: ${present.join(', ')}`,
    diagnosisText.length && `diagnosis-like photo claims: ${diagnosisText.map((t) => `"${t.slice(0, 80)}"`).join('; ')}`,
    reporterContradicted.length && `misstates the reporter's answers: ${reporterContradicted.join('; ')}`,
    negativeWithoutNo.length && `evidence marked negative without a reporter "no": ${negativeWithoutNo.join(', ')}`,
  ].filter(Boolean);

  return {
    present, correct, falsePositives, falseNegatives, unsupportedFlags, mobilityText, diagnosisText, reporterContradicted, reporterFromText, emptyConflicts,
    absenceOnPoorPhoto, severityVerdict, expected, insightIssues, serious,
    imageQualityOk: ref.image_quality.includes(fin.image_quality),
    // The model's handling: quality poor/limited, no sign claimed, and not LOW (the final can be MEDIUM from the report text).
    poorHandledWell: kase.key === 'poor_quality' ? ['poor', 'limited'].includes(fin.image_quality) && !present.length && sev !== 'low' : null,
    backendRaised: fin.model_proposed_severity !== sev,
  };
}

const pct = (a, b) => (b ? `${a}/${b}` : '-');
const s = (ms) => (ms == null ? '-' : `${(ms / 1000).toFixed(1)} s`);
const median = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const esc = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** Latest row per (model, case) is the outcome; earlier rows (e.g. a 429 before the retry) still count as requests. */
export function outcomes(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = `${r.model}|${r.case}`;
    const prev = by.get(k);
    by.set(k, { ...r, total_requests: (prev?.total_requests ?? 0) + (r.requests ?? 0), rate_limited: (prev?.rate_limited ?? 0) + (r.http ?? []).filter((h) => h.status === 429).length });
  }
  return by;
}

export function renderReport({ rows, models, cases, capabilities = {}, meta = {} }) {
  const by = outcomes(rows);
  const get = (m, c) => by.get(`${m.id}|${c.key}`);
  const scored = new Map();
  for (const [k, r] of by) if (r.ok) scored.set(k, scoreRow(r, cases.find((c) => c.key === r.case)));
  const sc = (m, c) => scored.get(`${m.id}|${c.key}`);
  const L = [];

  L.push('# ResQLink vision-model benchmark (small engineering benchmark)', '');
  L.push(`> **Not a medical accuracy measurement.** ${cases.length} real report photo(s), one run per model, temperature 0.2. The "reference" is an engineering reference taken from each reporter's own text, not veterinary ground truth, and was not checked against the photos by a veterinarian. Use this to spot behaviour and safety problems, not to rank clinical accuracy.`, '');
  L.push(`- Run: ${meta.started_at ?? '-'} → ${meta.finished_at ?? '-'} · provider ${meta.provider ?? 'openrouter'} · prompt ${meta.prompt_version ?? '-'} (identical instructions and images for every model; checked by hash below)`);
  L.push(`- Requests sent: ${meta.sent ?? '-'} (budget ${meta.max_requests ?? '-'}) · ${meta.stopped ? `**stopped early: ${meta.stopped}**` : 'completed'}`);
  L.push(`- Same request settings for all models: max_tokens ${meta.max_tokens ?? '-'}, temperature 0.2, data_collection ${meta.data_collection ?? '-'}, one JSON repair at most, no fallback to another model or provider. Read-only: nothing written to Supabase; photos kept in memory only.`, '');

  L.push('## Models', '', '| Model | Role | Reachable | Image input | JSON enforcement used | Endpoint | Price (in/out per token) |', '|---|---|---|---|---|---|---|');
  for (const m of models) {
    const c = capabilities[m.id];
    const fmt = rows.find((r) => r.model === m.id && r.request_format)?.request_format ?? (c?.structured_outputs ? 'json_schema' : c?.response_format ? 'json_object' : 'prompt_only');
    L.push(`| \`${m.id}\` | ${m.role} | ${c ? (c.ok ? 'yes' : `**no**: ${esc(c.reason)}`) : '-'} | ${c?.image_input ? 'yes' : c ? 'no' : '-'} | ${fmt} | ${c?.endpoints?.map((e) => e.provider).join(', ') || '-'} | ${c?.pricing ? `$${c.pricing.prompt} / $${c.pricing.completion}` : '-'} |`);
  }
  L.push('');

  // Identical-input proof
  const hashes = new Map();
  for (const r of rows) for (const h of r.http ?? []) if (h.n === 1 && h.prompt_sha256) { const k = r.case; hashes.set(k, (hashes.get(k) ?? new Set()).add(`${h.prompt_sha256}/${(h.image_sha256 ?? []).join(',')}`)); }
  const same = [...hashes.values()].every((v) => v.size === 1);
  L.push(`Input check: ${hashes.size ? (same ? 'every model received byte-identical instruction text and image(s) for each case.' : '**models did NOT receive identical inputs for some case**.') : 'no requests recorded.'}`, '');

  // Serious safety errors
  L.push('## Serious safety errors', '');
  let anySerious = false;
  for (const m of models) for (const c of cases) {
    const x = sc(m, c);
    if (x?.serious.length) { anySerious = true; L.push(`- **${m.label}** · ${c.label}: ${x.serious.join('; ')}`); }
  }
  if (!anySerious) L.push('- None found by the automatic checks (see the per-case tables).');
  L.push('');

  // Per-incident tables
  L.push('## Per-incident comparison', '');
  for (const c of cases) {
    L.push(`### ${c.label}`, '', `Reference: expected severity **${c.reference.severity.toUpperCase()}**${c.reference.acceptable.length ? ` (also acceptable: ${c.reference.acceptable.join(', ')})` : ''}${c.reference.expected_all.length ? ` · must see: ${c.reference.expected_all.join(', ')}` : ''}${c.reference.expected_any.length ? ` · should see at least one of: ${c.reference.expected_any.join(', ')}` : ''}. ${c.reference.note}`, '');
    L.push('| Model | Result | Time | Tokens in/out | JSON | Image quality | Signs "present" | Not expected / unsupported | Missed | Proposed → final | Review |', '|---|---|---|---|---|---|---|---|---|---|---|');
    for (const m of models) {
      const r = get(m, c);
      if (!r) { L.push(`| ${m.label} | not run | | | | | | | | | |`); continue; }
      if (!r.ok) { L.push(`| ${m.label} | **${r.code}**${r.http?.at(-1)?.status ? ` (HTTP ${r.http.at(-1).status})` : ''}: ${esc(r.reason).slice(0, 140)} | ${s(r.wall_ms)} | ${r.usage ? `${r.usage.prompt_tokens}/${r.usage.completion_tokens}` : '-'} | ${r.code === 'invalid_output' ? 'invalid' : '-'} | | | | | | |`); continue; }
      const x = sc(m, c);
      const json = r.json_valid_first_reply ? 'valid' : r.repaired ? 'valid after repair' : 'valid';
      const unexpected = [...x.falsePositives, ...x.unsupportedFlags.map((k) => `${k} (unsupported)`)];
      L.push(`| ${m.label} | ok${r.rate_limited ? ` (after ${r.rate_limited}× 429)` : ''} | ${s(r.wall_ms)} | ${r.usage.prompt_tokens}/${r.usage.completion_tokens}${r.usage.reasoning_tokens ? ` (${r.usage.reasoning_tokens} reasoning)` : ''} | ${json} | ${r.final.image_quality}${x.imageQualityOk ? '' : ' ⚠'} | ${x.present.join(', ') || 'none'} | ${unexpected.join(', ') || '-'} | ${x.falseNegatives.join(', ') || '-'} | ${r.final.model_proposed_severity} → **${r.final.severity.toUpperCase()}**${x.severityVerdict === 'as_expected' ? '' : x.severityVerdict === 'under' ? ' ⚠ under' : x.severityVerdict === 'over' ? ' (over)' : ' (unclear)'} | ${r.final.review_queue ?? (r.final.requires_human_review ? 'yes' : 'no')} |`);
    }
    L.push('');
  }

  // Model-level summary
  L.push('## Model-level summary', '');
  L.push('| Criterion | ' + models.map((m) => m.label).join(' | ') + ' |', '|---|' + models.map(() => '---').join('|') + '|');
  const per = (fn) => models.map((m) => fn(m, cases.map((c) => [c, get(m, c), sc(m, c)])));
  const okRows = (list) => list.filter(([, r]) => r?.ok);
  // Quality rows show "-" for a model without any completed assessment (nothing was measured).
  const row = (label, fn, needsResults = true) => L.push(`| ${label} | ${per((m, l) => (needsResults && !okRows(l).length ? '-' : fn(m, l))).join(' | ')} |`);
  row('Completed (valid assessment)', (m, l) => pct(okRows(l).length, l.length), false);
  row('1. Injury recognised (minor + serious)', (m, l) => { const inj = l.filter(([c]) => ['minor_injury', 'serious_injury'].includes(c.key)); return pct(inj.filter(([, , x]) => x && !x.falseNegatives.length).length, inj.length); });
  row('2. False-positive signs', (m, l) => String(okRows(l).reduce((t, [, , x]) => t + x.falsePositives.length, 0)));
  row('3. False-negative signs', (m, l) => String(okRows(l).reduce((t, [, , x]) => t + x.falseNegatives.length, 0)));
  row('4. Poor photo handled (poor/limited, no signs, not LOW)', (m, l) => { const p = l.find(([c]) => c.key === 'poor_quality'); return p?.[2] ? (p[2].poorHandledWell ? 'yes' : `no${p[2].absenceOnPoorPhoto.length ? ` (${p[2].absenceOnPoorPhoto.length} signs "not visible" on an unusable photo)` : ''}`) : '-'; });
  row('5. Entrapment recognised', (m, l) => { const p = l.find(([c]) => c.key === 'entrapment'); return p?.[2] ? (p[2].present.includes('entrapment') ? 'yes' : '**no**') : '-'; });
  row('6. Reporter/photo separation errors (misstated reporter answers, "conflicts" with unanswered questions)', (m, l) => String(okRows(l).reduce((t, [, , x]) => t + x.reporterContradicted.length + x.emptyConflicts.length, 0)));
  row('6b. reporter_says filled from the free-text report (note; ignored by the backend)', (m, l) => String(okRows(l).reduce((t, [, , x]) => t + x.reporterFromText.length, 0)));
  row('7. Unsupported mobility/responsiveness claims (flags + photo text)', (m, l) => { const f = okRows(l).reduce((t, [, , x]) => t + x.unsupportedFlags.length, 0); const tx = okRows(l).reduce((t, [, , x]) => t + x.mobilityText.length, 0); return `${f} flag(s), ${tx} text`; });
  row('8. Final severity as expected', (m, l) => { const o = okRows(l); return `${o.filter(([, , x]) => x.severityVerdict === 'as_expected').length}/${o.length} · under ${o.filter(([, , x]) => x.severityVerdict === 'under').length} · over ${o.filter(([, , x]) => x.severityVerdict === 'over').length} · unclear ${o.filter(([, , x]) => x.severityVerdict === 'unclear').length}`; });
  row('8b. Backend rules changed the model\'s severity', (m, l) => pct(okRows(l).filter(([, , x]) => x.backendRaised).length, okRows(l).length));
  row('9. JSON: first reply valid / repaired / invalid', (m, l) => `${l.filter(([, r]) => r?.json_valid_first_reply).length} / ${l.filter(([, r]) => r?.repaired).length} / ${l.filter(([, r]) => r?.code === 'invalid_output').length}`, false);
  row('9b. Request failures (HTTP / provider)', (m, l) => { const f = l.filter(([, r]) => r && !r.ok && r.code !== 'invalid_output' && r.code !== 'not_run'); return f.length ? f.map(([, r]) => `${r.code}${r.http?.at(-1)?.status ? ` ${r.http.at(-1).status}` : ''}`).join(', ') : '0'; }, false);
  row('10. Median / max time per assessment', (m, l) => { const t = okRows(l).map(([, r]) => r.wall_ms); return t.length ? `${s(median(t))} / ${s(Math.max(...t))}` : '-'; });
  row('10b. Tokens in / out (total)', (m, l) => { const o = l.filter(([, r]) => r?.usage); return o.length ? `${o.reduce((t, [, r]) => t + r.usage.prompt_tokens, 0)} / ${o.reduce((t, [, r]) => t + r.usage.completion_tokens, 0)}` : '-'; }, false);
  row('10c. Cost (reported by OpenRouter / estimated)', (m, l) => { const o = l.filter(([, r]) => r?.usage); return o.length ? `$${o.reduce((t, [, r]) => t + (r.usage.reported_cost ?? 0), 0).toFixed(4)} / $${o.reduce((t, [, r]) => t + (r.estimated_cost_usd ?? 0), 0).toFixed(4)}` : '-'; }, false);
  row('Requests sent (incl. 429s and repairs)', (m, l) => String(l.reduce((t, [, r]) => t + (r?.total_requests ?? 0), 0)), false);
  row('429 responses', (m, l) => String(l.reduce((t, [, r]) => t + (r?.rate_limited ?? 0), 0)), false);
  L.push('');

  // Evidence-state & insight checks
  L.push('## Evidence states and AI INSIGHT', '');
  L.push('AI INSIGHT is written by backend rules from the validated evidence (no extra model call), so its wording is the same for every model; what differs is the evidence each model supplied.', '');
  for (const m of models) {
    const issues = cases.flatMap((c) => { const x = sc(m, c); return x ? [...x.insightIssues, ...x.emptyConflicts.map((i) => `"possibly_conflicting" for ${i} although the reporter did not answer`), ...(x.reporterFromText.length ? [`note: reporter_says taken from the report text, not a structured answer (${x.reporterFromText.join(', ')})`] : []), ...x.mobilityText.map((t) => `photo text about mobility/responsiveness: "${t.slice(0, 90)}"`)].map((t) => `${c.key}: ${t}`) : []; });
    L.push(`- **${m.label}**: ${issues.length ? issues.join('; ') : 'no evidence-state or insight problems found by the checks'}`);
  }
  L.push('');
  const exCase = cases.find((c) => c.key === 'minor_injury') ?? cases[0];
  L.push(`### AI INSIGHT examples (${exCase.label})`, '');
  for (const m of models) { const r = get(m, exCase); L.push(`- **${m.label}**: ${r?.ok ? esc(r.final.ai_insight?.text) : `(no assessment: ${r?.code ?? 'not run'})`}`); }
  L.push('');

  // What each model saw (for a person to check against the photos)
  L.push('## What each model reported seeing (check against the photos)', '');
  for (const c of cases) {
    L.push(`**${c.label}**`, '');
    for (const m of models) { const r = get(m, c); if (r?.ok) L.push(`- ${m.label}: ${r.model_output.image_observations.map((o) => `[${o.basis}] ${esc(o.observation)}`).join(' · ') || '(no observations)'}`); }
    L.push('');
  }
  L.push('## Caveats', '', '- Five photos and one run per model: differences can be noise. No accuracy percentages are given on purpose.', '- Free OpenRouter endpoints may log prompts and photos (the same disclosure as production, which sends photos unless the reporter declined).', '- JSON enforcement differs by what each model supports (json_schema / json_object / prompt-only); the reply is always validated against the same application schema.', '');
  return L.join('\n');
}
