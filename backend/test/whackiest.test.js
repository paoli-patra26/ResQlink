import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCommitDescription,
  classifyDiff,
  isValidWhackiestMessage,
} from '../../scripts/whackiest-commit.mjs';
import {
  buildReadme,
  detectProjectProfile,
} from '../../scripts/generate-readme.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('wHACKiest classifier: classifies documentation, tests, AI/ML, UI, and bug fixes', () => {
  assert.equal(classifyDiff({ files: [{ status: 'M', path: 'docs/API_CONTRACT.md' }], diffText: 'update guide' }).primary, 'scribble');
  assert.equal(classifyDiff({ files: [{ status: 'A', path: 'backend/test/auth.test.js' }], diffText: 'assert.equal(1, 1)' }).primary, 'checkpoint');
  assert.equal(classifyDiff({ files: [{ status: 'M', path: 'backend/src/agent/workflow.js' }], diffText: 'openrouter prompt tool_call' }).primary, 'brainwave');
  assert.equal(classifyDiff({ files: [{ status: 'M', path: 'incident-map/src/incidents/incidents.css' }], diffText: 'responsive padding theme' }).primary, 'polish');
  assert.equal(classifyDiff({ files: [{ status: 'M', path: 'backend/src/app.js' }], diffText: 'fix bug resolve crash regression' }).primary, 'unbreak');
});

test('wHACKiest classifier: flags ambiguous multi-category changes', () => {
  const res = classifyDiff({
    files: [
      { status: 'M', path: 'docs/README.md' },
      { status: 'A', path: 'backend/test/new.test.js' },
    ],
    diffText: 'update guide and assert test',
  });
  assert.equal(res.ambiguous, true);
  assert.ok(res.secondary);
});

test('wHACKiest validator & description builder enforce <prefix>: <description>', () => {
  assert.equal(isValidWhackiestMessage('whack: add google login'), true);
  assert.equal(isValidWhackiestMessage('scribble: update installation guide'), true);
  assert.equal(isValidWhackiestMessage('feat: wrong prefix'), false);
  assert.equal(isValidWhackiestMessage('whack: hi'), false);
  assert.match(buildCommitDescription([{ path: 'backend/src/app.js' }], 'unbreak'), /^fix issue in app\.js$/);
});

test('Personalized README generator detects ResQLink profile and preserves custom blocks', () => {
  const profile = detectProjectProfile(REPO_ROOT);
  assert.ok(profile.mcpTools.includes('find_nearby_rescuers'));
  assert.ok(profile.migrations.length >= 8);
  assert.ok(profile.docs.includes('SECURITY_ARCHITECTURE.md'));

  const custom = '<!-- CUSTOM_DOCS_START -->\n## Hackathon Notes\nPreserved!\n<!-- CUSTOM_DOCS_END -->';
  const readme = buildReadme(profile, custom);
  assert.ok(readme.includes('MCP Server Capabilities'));
  assert.ok(readme.includes('Preserved!'));
});
