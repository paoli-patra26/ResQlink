#!/usr/bin/env node
/**
 * wHACKiest Intelligent Commit Classifier
 * Inspects staged changes (git diff --cached), classifies them into the
 * 9 wHACKiest prefixes, generates a meaningful <prefix>: <description> message,
 * and annotates ambiguous/multi-category diffs for developer review.
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const WHACKIEST_PREFIXES = [
  { prefix: 'whack', purpose: 'New features' },
  { prefix: 'unbreak', purpose: 'Bug fixes' },
  { prefix: 'polish', purpose: 'UI/UX improvements' },
  { prefix: 'brainwave', purpose: 'AI/ML implementations' },
  { prefix: 'experiment', purpose: 'Experiments and prototypes' },
  { prefix: 'blueprint', purpose: 'Architecture and refactoring' },
  { prefix: 'scribble', purpose: 'Documentation' },
  { prefix: 'tune', purpose: 'Performance improvements' },
  { prefix: 'checkpoint', purpose: 'Testing and validation' },
];

export const VALID_PREFIX_SET = new Set(WHACKIEST_PREFIXES.map((p) => p.prefix));

/**
 * Score staged files and diff text across all 9 wHACKiest categories.
 */
export function classifyDiff({ files = [], diffText = '' }) {
  const scores = Object.fromEntries(WHACKIEST_PREFIXES.map((p) => [p.prefix, 0]));
  const lowerDiff = diffText.toLowerCase();

  for (const f of files) {
    const p = f.path.toLowerCase();
    const status = f.status; // A, M, D, R

    if (p.endsWith('.md') || p.startsWith('docs/') || p.includes('readme')) {
      scores.scribble += 5;
    }
    if (p.includes('.test.') || p.includes('/test/') || p.includes('/tests/') || p.includes('__tests__')) {
      scores.checkpoint += 6;
    }
    if (p.includes('/agent/') || p.includes('llm') || p.includes('ai') || p.includes('model') || p.includes('mcp') || p.includes('prompt')) {
      scores.brainwave += 5;
    }
    if (p.includes('.css') || p.includes('.scss') || p.endsWith('.jsx') || p.endsWith('.tsx') || p.includes('/ui/') || p.includes('incident-map/src/')) {
      scores.polish += 4;
    }
    if (p.includes('n8n/') || p.includes('experiment') || p.includes('prototype') || p.includes('demo')) {
      scores.experiment += 5;
    }
    if (p.includes('migrations/') || p.includes('schema') || p.includes('config') || p.includes('middleware/') || p.includes('.github/') || p.includes('.githooks/')) {
      scores.blueprint += 4;
    }
    if (status === 'A' && !p.endsWith('.md') && !p.includes('.test.')) {
      scores.whack += 4;
    }
  }

  // Diff-content keyword signals
  const keywordRules = [
    ['unbreak', /\b(fix|bug|resolve|patch|crash|error|broken|regression|prevent|guard|fallback)\b/g, 3],
    ['tune', /\b(cache|memo|index|optimize|perf|latency|timeout|concurrency|pool|faster|throttle)\b/g, 3],
    ['brainwave', /\b(anthropic|openrouter|gemini|openai|prompt|embedding|inference|mcp|tool_call|urgency)\b/g, 2],
    ['checkpoint', /\b(assert|expect|describe|test\(|it\(|coverage|mock|verify)\b/g, 2],
    ['blueprint', /\b(refactor|extract|rename|restructure|architecture|interface|migration|rls)\b/g, 2],
    ['polish', /\b(layout|style|aria-|responsive|theme|button|modal|tooltip|color|padding)\b/g, 2],
    ['scribble', /\b(documentation|changelog|guide|example|usage|comment)\b/g, 2],
    ['whack', /\b(add|create|implement|feature|endpoint|route|support|enable)\b/g, 1],
  ];

  for (const [prefix, regex, weight] of keywordRules) {
    const matches = lowerDiff.match(regex);
    if (matches) scores[prefix] += Math.min(matches.length, 5) * weight;
  }

  const ranked = Object.entries(scores)
    .sort((a, b) => b[1] - a[1])
    .filter(([, s]) => s > 0);

  if (!ranked.length) {
    return { primary: 'whack', secondary: null, ambiguous: false, ranked: [['whack', 1]] };
  }

  const [primary, topScore] = ranked[0];
  const secondaryEntry = ranked[1] ?? null;
  const ambiguous = !!secondaryEntry && secondaryEntry[1] >= topScore * 0.7;

  return {
    primary,
    secondary: ambiguous ? secondaryEntry[0] : null,
    ambiguous,
    ranked,
  };
}

export function buildCommitDescription(files = [], prefix = 'whack') {
  if (!files.length) return 'update repository files';
  const names = files.slice(0, 3).map((f) => path.basename(f.path));
  const extra = files.length > 3 ? ` (+${files.length - 3} more)` : '';
  const verb = {
    whack: 'add',
    unbreak: 'fix issue in',
    polish: 'improve UI in',
    brainwave: 'update AI/MCP logic in',
    experiment: 'prototype changes in',
    blueprint: 'refactor structure in',
    scribble: 'update docs in',
    tune: 'optimize performance in',
    checkpoint: 'add tests for',
  }[prefix] ?? 'update';
  return `${verb} ${names.join(', ')}${extra}`;
}

export function isValidWhackiestMessage(msg) {
  const firstLine = (msg ?? '').split(/\r?\n/)[0].trim();
  if (!firstLine || firstLine.startsWith('#')) return false;
  if (/^(Merge|Revert|fixup!|squash!)/i.test(firstLine)) return true;
  const m = firstLine.match(/^([a-z]+):\s+(.{3,})$/);
  return !!m && VALID_PREFIX_SET.has(m[1]);
}

function getStagedChanges() {
  const statusOut = execSync('git diff --cached --name-status', { encoding: 'utf8' }).trim();
  if (!statusOut) return { files: [], diffText: '' };
  const files = statusOut.split(/\r?\n/).map((line) => {
    const [status, ...rest] = line.split(/\t/);
    return { status: status[0], path: rest.pop() };
  });
  const diffText = execSync('git diff --cached --unified=1', { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
  return { files, diffText };
}

// CLI execution when invoked by Git's prepare-commit-msg hook
if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , msgFile, commitSource] = process.argv;
  if (!msgFile) process.exit(0);

  // Skip if user already supplied -m, merge, squash, or commit amend
  if (commitSource === 'message' || commitSource === 'merge' || commitSource === 'squash') {
    process.exit(0);
  }

  const { files, diffText } = getStagedChanges();
  if (!files.length) process.exit(0);

  const result = classifyDiff({ files, diffText });
  const description = buildCommitDescription(files, result.primary);
  const existing = fs.existsSync(msgFile) ? fs.readFileSync(msgFile, 'utf8') : '';

  const lines = [
    `${result.primary}: ${description}`,
    '',
    '# wHACKiest Commit Classifier:',
    `#   Suggested: ${result.primary} (${WHACKIEST_PREFIXES.find((p) => p.prefix === result.primary)?.purpose})`,
  ];
  if (result.ambiguous && result.secondary) {
    lines.push(`#   Ambiguous multi-category diff detected — runner-up: ${result.secondary} (${WHACKIEST_PREFIXES.find((p) => p.prefix === result.secondary)?.purpose})`);
  }
  lines.push('#   Valid prefixes: whack | unbreak | polish | brainwave | experiment | blueprint | scribble | tune | checkpoint');
  lines.push('#   Review, edit, or approve above before saving.');
  lines.push('');
  lines.push(existing);

  fs.writeFileSync(msgFile, lines.join('\n'), 'utf8');
}
