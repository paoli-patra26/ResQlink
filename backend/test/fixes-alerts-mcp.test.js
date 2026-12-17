import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const alerts = await import('../src/services/alerts.js');

const desc = 'call me 9876543210 or a@b.com';
const INC = { id: 'inc-1', category: 'medical_attention', description: desc };
const AI_DONE = { id: 'ai-1', status: 'completed', severity: 'high', urgency: 'urgent', output: { ai_insight: { text: `Reporter says: ${desc}` } } };

test('alert content never leaks reporter phone/email, with or without a finished AI insight', () => {
  for (const ai of [AI_DONE, null]) {
    const { title, body } = alerts.buildAlertContent(INC, ai);
    const all = `${title}\n${body}`;
    assert.ok(!all.includes('9876543210'), 'phone leaked');
    assert.ok(!all.includes('a@b.com'), 'email leaked');
    assert.match(body, /\[number removed\]/);
    assert.match(body, /\[email removed\]/);
  }
});
