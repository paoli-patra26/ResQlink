#!/usr/bin/env node
/**
 * wHACKiest Personalized README Generator
 * Inspects repository contents, dependencies, MCP tools, database migrations,
 * and existing docs to generate a project-tailored README.md while preserving
 * any custom section wrapped in <!-- CUSTOM_DOCS_START --> ... <!-- CUSTOM_DOCS_END -->.
 */

import fs from 'node:fs';
import path from 'node:path';

export function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function extractMcpToolNames(repoRoot) {
  const mcpPath = path.join(repoRoot, 'backend/src/mcp/server.js');
  if (!fs.existsSync(mcpPath)) return [];
  const src = fs.readFileSync(mcpPath, 'utf8');
  return [...src.matchAll(/tool\(\s*'([a-z0-9_]+)'/g)].map((m) => m[1]);
}

export function detectProjectProfile(repoRoot) {
  const backendPkg = readJsonSafe(path.join(repoRoot, 'backend/package.json'));
  const frontendPkg = readJsonSafe(path.join(repoRoot, 'incident-map/package.json'));
  const rootPkg = readJsonSafe(path.join(repoRoot, 'package.json'));

  const deps = new Set([
    ...Object.keys(backendPkg?.dependencies ?? {}),
    ...Object.keys(frontendPkg?.dependencies ?? {}),
    ...Object.keys(rootPkg?.dependencies ?? {}),
  ]);

  const hasMcp = deps.has('@modelcontextprotocol/sdk') || fs.existsSync(path.join(repoRoot, 'backend/src/mcp/server.js'));
  const hasAi = deps.has('@anthropic-ai/sdk') || fs.existsSync(path.join(repoRoot, 'backend/src/agent/workflow.js'));
  const hasWebMap = deps.has('leaflet') || deps.has('react-leaflet');
  const hasSupabase = deps.has('@supabase/supabase-js') || fs.existsSync(path.join(repoRoot, 'supabase/migrations'));
  const hasExpress = deps.has('express');

  let category = 'Web Application';
  if (hasMcp && hasAi && hasWebMap) {
    category = 'Agentic Civic / Animal Welfare Coordination Platform (Web + MCP + AI)';
  } else if (hasAi) {
    category = 'AI/ML Application';
  } else if (deps.has('stripe') || deps.has('plaid')) {
    category = 'Fintech Application';
  } else if (!frontendPkg && (backendPkg?.bin || rootPkg?.bin)) {
    category = 'Developer Tool / CLI';
  }

  const migrationsDir = path.join(repoRoot, 'supabase/migrations');
  const migrations = fs.existsSync(migrationsDir)
    ? fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()
    : [];

  const docsDir = path.join(repoRoot, 'docs');
  const docs = fs.existsSync(docsDir)
    ? fs.readdirSync(docsDir).filter((f) => f.endsWith('.md')).sort()
    : [];

  return {
    name: 'ResQLink — Report. Rescue. Reunite. Rehome.',
    category,
    technologies: [
      hasExpress && 'Express 5 (Node.js)',
      hasSupabase && 'Supabase (PostgreSQL, Auth, Storage, Realtime, RLS)',
      hasMcp && 'Model Context Protocol (MCP SDK)',
      hasAi && 'AI Coordination Agent (OpenRouter / Anthropic)',
      hasWebMap && 'React 19 + Vite + Leaflet (OpenStreetMap)',
    ].filter(Boolean),
    mcpTools: extractMcpToolNames(repoRoot),
    migrations,
    docs,
    hasHooks: fs.existsSync(path.join(repoRoot, '.githooks/prepare-commit-msg')),
  };
}

export function extractPreservedBlock(existingReadme) {
  const m = existingReadme.match(/<!-- CUSTOM_DOCS_START -->[\s\S]*?<!-- CUSTOM_DOCS_END -->/);
  return m ? m[0] : null;
}

export function buildReadme(profile, existingReadme = '') {
  const preserved = extractPreservedBlock(existingReadme);
  const lines = [
    `# ${profile.name}`,
    '',
    `**Project Category:** ${profile.category}  `,
    '**Target Region:** Bengaluru, India',
    '',
    'ResQLink connects people reporting animal-related incidents with verified rescuers, volunteers, veterinary clinics, shelters, and community support through an authenticated REST API, real-time MCP server, AI triage workflow, and interactive Leaflet map.',
    '',
    '## Tech Stack',
    ...profile.technologies.map((t) => `- ${t}`),
    '',
    '## Repository Structure',
    '```text',
    'resqlink/',
    '├── backend/              # Express 5 API, MCP server (HTTP + stdio), AI workflow & tests',
    '├── incident-map/         # React + Vite + Leaflet map & incident list UI',
    '├── supabase/migrations/  # PostgreSQL schema, RBAC, RLS policies & atomic RPCs',
    '├── docs/                 # API contract, DB schema, role matrix & security docs',
    '├── scripts/              # wHACKiest commit classifier & personalized README generator',
    '└── .githooks/            # Git hooks enforcing wHACKiest commit conventions',
    '```',
    '',
  ];

  if (profile.mcpTools.length) {
    lines.push('## MCP Server Capabilities (`backend/src/mcp/server.js`)');
    lines.push(`Exposes **${profile.mcpTools.length} real MCP tools** backed by the same RBAC & service layer as the REST API:`);
    lines.push(...profile.mcpTools.map((t) => `- \`${t}\``));
    lines.push('');
  }

  lines.push(
    '## Quick Start',
    '',
    '### 1. Backend API & MCP Server',
    '```zsh',
    'cd backend',
    'cp .env.example .env   # Configure SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY',
    'npm install',
    'npm test               # Run unit, MCP, security, and wHACKiest tests',
    'npm start              # REST API on :4000/api | MCP HTTP on :4000/mcp',
    '```',
    '',
    '### 2. Frontend (`incident-map`)',
    '```zsh',
    'cd incident-map',
    'cp .env.example .env   # Set VITE_API_BASE_URL=http://localhost:4000/api',
    'npm install',
    'npm run dev',
    '```',
    '',
  );

  if (profile.hasHooks) {
    lines.push(
      '### 3. wHACKiest Git Commit Hooks',
      '```zsh',
      'sh scripts/install-hooks.sh',
      '```',
      'Automatically classifies staged changes into `whack`, `unbreak`, `polish`, `brainwave`, `experiment`, `blueprint`, `scribble`, `tune`, or `checkpoint`.',
      '',
    );
  }

  if (profile.migrations.length) {
    lines.push('## Database & Security');
    lines.push(`- **Migrations (${profile.migrations.length}):** ${profile.migrations.map((m) => `\`${m}\``).join(', ')}`);
    lines.push('- **Roles:** `user`, `rescuer` (admin-verified), `admin` (`aal2` MFA enforced for admin routes & MCP keys).');
    lines.push('- **Storage:** Private `resqlink-media` bucket with magic-byte validation and 1-hour signed URLs.');
    lines.push('');
  }

  if (profile.docs.length) {
    lines.push('## Documentation');
    lines.push(...profile.docs.map((d) => `- [docs/${d}](docs/${d})`));
    lines.push('');
  }

  if (preserved) {
    lines.push(preserved, '');
  }

  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repoRoot = process.cwd();
  const readmePath = path.join(repoRoot, 'README.md');
  const existing = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, 'utf8') : '';
  const profile = detectProjectProfile(repoRoot);
  const nextReadme = buildReadme(profile, existing);

  if (process.argv.includes('--write')) {
    fs.writeFileSync(readmePath, nextReadme, 'utf8');
    console.log(`Updated ${readmePath} (${profile.category})`);
  } else {
    process.stdout.write(nextReadme);
  }
}
