#!/usr/bin/env node
/**
 * Safe incident CSV importer.
 *
 *   npm run import:csv -- <file.csv>            # dry run (default): validates, writes nothing
 *   npm run import:csv -- <file.csv> --commit   # inserts new rows
 *   npm run import:csv -- <file.csv> --commit --update-existing   # also updates rows whose external_key exists
 *
 * - Never modifies the source file.
 * - external_key is the source reference and the duplicate guard (unique in the DB).
 * - Missing values stay NULL; coordinates are never invented.
 * - Rejected rows are written to import-reports/<name>-rejected-<timestamp>.csv
 * Column spec: docs/DATASET_IMPORT.md
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { assertServerConfig } from '../src/config.js';
import { db } from '../src/supabase.js';
import { validateImportRow, IMPORT_COLUMNS, REQUIRED_COLUMNS } from '../src/services/importer.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const commit = args.includes('--commit');
const updateExisting = args.includes('--update-existing');
if (!file) {
  console.error('Usage: npm run import:csv -- <file.csv> [--commit] [--update-existing]');
  process.exit(1);
}
assertServerConfig();

const text = readFileSync(resolve(file), 'utf8').replace(/^﻿/, '');
const rows = parseCsv(text, { columns: (h) => h.map((x) => x.trim().toLowerCase()), skip_empty_lines: true, trim: true, relax_column_count: true });
const headers = rows.length ? Object.keys(rows[0]) : [];
const missingCols = REQUIRED_COLUMNS.filter((c) => !headers.includes(c));
if (missingCols.length) {
  console.error(`Missing required column(s): ${missingCols.join(', ')}`);
  process.exit(1);
}
const unknown = headers.filter((h) => !IMPORT_COLUMNS.includes(h));
if (unknown.length) console.warn(`Ignoring unknown column(s): ${unknown.join(', ')}`);

const valid = [];
const rejected = [];
const seen = new Set();
rows.forEach((raw, i) => {
  const line = i + 2; // header is line 1
  const { row, errors, warnings } = validateImportRow(raw);
  if (row && seen.has(row.external_key)) errors.push(`duplicate external_key "${row.external_key}" within this file`);
  if (errors.length) rejected.push({ line, external_key: raw.external_key ?? '', errors: errors.join('; '), raw });
  else {
    seen.add(row.external_key);
    valid.push({ line, row, warnings });
  }
});

// Which keys already exist in the database?
const existing = new Set();
for (let i = 0; i < valid.length; i += 200) {
  const keys = valid.slice(i, i + 200).map((v) => v.row.external_key);
  const { data, error } = await db().from('incidents').select('external_key').in('external_key', keys);
  if (error) throw error;
  data.forEach((d) => existing.add(d.external_key));
}
const toInsert = valid.filter((v) => !existing.has(v.row.external_key));
const toUpdate = updateExisting ? valid.filter((v) => existing.has(v.row.external_key)) : [];
const skipped = valid.length - toInsert.length - toUpdate.length;

let inserted = 0;
let updated = 0;
if (commit) {
  for (let i = 0; i < toInsert.length; i += 100) {
    const batch = toInsert.slice(i, i + 100).map((v) => v.row);
    const { error, count } = await db().from('incidents').insert(batch, { count: 'exact' });
    if (error) {
      console.error(`Insert failed for batch starting at line ${toInsert[i].line}: ${error.message}`);
      process.exitCode = 1;
      break;
    }
    inserted += count ?? batch.length;
  }
  for (const v of toUpdate) {
    const { error } = await db().from('incidents').update(v.row).eq('external_key', v.row.external_key);
    if (error) console.error(`Update failed (line ${v.line}): ${error.message}`);
    else updated++;
  }
  await db().from('audit_logs').insert({
    channel: 'import', actor_role: 'system', action: 'import.incidents_csv', entity_type: 'incident',
    details: { file: basename(file), rows: rows.length, inserted, updated, skipped, rejected: rejected.length },
  });
}

if (rejected.length) {
  mkdirSync('import-reports', { recursive: true });
  const out = `import-reports/${basename(file, '.csv')}-rejected-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
  const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  writeFileSync(out, ['line,external_key,errors', ...rejected.map((r) => [r.line, esc(r.external_key), esc(r.errors)].join(','))].join('\n'));
  console.log(`Rejected rows written to ${out}`);
}

const warnCount = valid.reduce((n, v) => n + v.warnings.length, 0);
console.log(`
Import summary (${commit ? 'COMMIT' : 'DRY RUN — nothing written; add --commit'})
  file:                 ${basename(file)}
  rows read:            ${rows.length}
  valid:                ${valid.length}  (${warnCount} warnings)
  rejected:             ${rejected.length}
  already in database:  ${existing.size}${updateExisting ? ' (will update)' : ' (skipped)'}
  ${commit ? `inserted:             ${inserted}\n  updated:              ${updated}` : `would insert:         ${toInsert.length}\n  would update:         ${toUpdate.length}`}
`);
valid.filter((v) => v.warnings.length).slice(0, 20).forEach((v) => console.log(`  line ${v.line} (${v.row.external_key}): ${v.warnings.join('; ')}`));
rejected.slice(0, 20).forEach((r) => console.log(`  REJECTED line ${r.line}: ${r.errors}`));
