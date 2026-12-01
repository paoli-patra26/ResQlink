import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import {
  analyzeIpPattern,
  analyzeSuspiciousContent,
  combineRiskAssessment,
  computeTextSimilarity,
  createFraudStore,
  hashIp,
  listFlaggedIncidents,
  reviewFlaggedIncident,
} from '../src/services/fraud.js';

const NORMAL_USER = { userId: '11111111-1111-4111-8111-111111111111', role: 'user', channel: 'api', aal: 'aal1', isVerifiedRescuer: false };

test('hashIp produces deterministic HMAC digest without exposing raw IP', () => {
  const raw = '203.0.113.42';
  const h = hashIp(raw);
  assert.ok(h && h.length === 64);
  assert.equal(h.includes(raw), false);
  assert.equal(hashIp(raw), h);
});

test('multiple rapid submissions from one IP are flagged with Pending Review', () => {
  const store = createFraudStore();
  const baseTime = 1_700_000_000_000;
  let lastResult;
  for (let i = 0; i < 5; i += 1) {
    lastResult = analyzeIpPattern({
      ip: '198.51.100.10',
      incident: {
        id: `00000000-0000-4000-8000-00000000000${i + 1}`,
        description: `Stray dog injured near Indiranagar 100ft road case ${i}`,
        category: 'medical_attention',
        area_locality: 'Indiranagar',
      },
      nowMs: baseTime + i * 5_000, // 5s apart (< 45s short interval)
      store,
    });
  }
  assert.equal(lastResult.ip_report_count_window, 5);
  assert.equal(lastResult.short_interval_flag, true);
  assert.ok(lastResult.ip_risk_score >= 55);
  const combined = combineRiskAssessment(lastResult, { ai_status: 'skipped' });
  assert.equal(combined.review_status, 'Pending Review');
  assert.ok(['medium', 'high'].includes(combined.risk_level));
});

test('normal submissions from different IPs stay low risk', () => {
  const store = createFraudStore();
  const res1 = analyzeIpPattern({
    ip: '198.51.100.1',
    incident: { id: 'a1', description: 'Injured cat near Koramangala 4th block park', category: 'medical_attention', area_locality: 'Koramangala' },
    store,
  });
  const res2 = analyzeIpPattern({
    ip: '198.51.100.2',
    incident: { id: 'a2', description: 'Lost golden retriever wearing blue collar in Whitefield', category: 'abandonment_lost_found', area_locality: 'Whitefield' },
    store,
  });
  assert.equal(res1.ip_risk_score, 0);
  assert.equal(res2.ip_risk_score, 0);
  assert.equal(combineRiskAssessment(res2, { ai_status: 'skipped' }).review_status, 'None');
});

test('legitimate users sharing same public IP at normal intervals with distinct reports are not flagged', () => {
  const store = createFraudStore();
  const t0 = 1_700_000_000_000;
  const r1 = analyzeIpPattern({
    ip: '203.0.113.99',
    incident: { id: 'b1', description: 'Puppy stuck in storm drain near Hebbal flyover', category: 'medical_attention', area_locality: 'Hebbal' },
    nowMs: t0,
    store,
  });
  const r2 = analyzeIpPattern({
    ip: '203.0.113.99',
    incident: { id: 'b2', description: 'Community feeder asking about vaccination camp in Jayanagar', category: 'abandonment_lost_found', area_locality: 'Jayanagar' },
    nowMs: t0 + 120_000, // 2 minutes apart
    store,
  });
  assert.equal(r1.ip_risk_score, 0);
  assert.equal(r2.ip_risk_score, 0);
  assert.equal(combineRiskAssessment(r2, { ai_status: 'skipped' }).review_status, 'None');
});

test('repeated and highly similar descriptions are detected across reports', () => {
  const store = createFraudStore();
  const text = 'Urgent injured brown dog lying near MG Road metro station unable to walk please help';
  assert.ok(computeTextSimilarity(text, text) === 1);
  analyzeIpPattern({ ip: '198.51.100.21', incident: { id: 'c1', description: text, category: 'medical_attention' }, store });
  const r2 = analyzeIpPattern({ ip: '198.51.100.22', incident: { id: 'c2', description: text, category: 'medical_attention' }, store });
  assert.ok(r2.similarity_score >= 0.72);
  assert.deepEqual(r2.similar_incident_ids, ['c1']);
  assert.ok(r2.ip_risk_score >= 30);
});

test('combined risk assessment avoids double-counting similarity signals', () => {
  const ipResult = { ip_risk_score: 55, has_similarity_signal: true, reasons: ['Highly similar description detected'] };
  const aiResult = { ai_status: 'succeeded', ai_risk_score: 60, ai_reasons: ['Very similar or duplicate text'] };
  const combined = combineRiskAssessment(ipResult, aiResult);
  assert.equal(combined.detection_source, 'both');
  // Without double counting: (55 - 30) + max(30, 60*0.7=42) = 67 (not 55*0.6 + 60*0.6 + 30)
  assert.equal(combined.combined_risk_score, 67);
});

test('AI content analysis degrades gracefully when provider is unavailable or errors', async () => {
  const failingFetch = async () => { throw new Error('Network timeout'); };
  const res = await analyzeSuspiciousContent({ description: 'Injured dog near road' }, [], failingFetch);
  assert.ok(['skipped', 'failed'].includes(res.ai_status));
  assert.equal(res.ai_risk_score, null);
});

test('concurrent submissions from same IP are all counted in rolling window', async () => {
  const store = createFraudStore();
  const t0 = 1_700_000_000_000;
  const results = await Promise.all(
    [1, 2, 3, 4, 5].map((i) =>
      Promise.resolve(
        analyzeIpPattern({
          ip: '198.51.100.77',
          incident: { id: `conc-${i}`, description: `Distinct report number ${i} at location ${i * 10}`, category: 'medical_attention' },
          nowMs: t0 + i * 1000,
          store,
        }),
      ),
    ),
  );
  const counts = results.map((r) => r.ip_report_count_window).sort((a, b) => a - b);
  assert.deepEqual(counts, [1, 2, 3, 4, 5]);
});

test('unauthorized users cannot access admin suspicious activity functions or HTTP endpoint', async () => {
  await assert.rejects(() => listFlaggedIncidents(NORMAL_USER, {}), (e) => e.status === 403);
  await assert.rejects(
    () => reviewFlaggedIncident(NORMAL_USER, '11111111-1111-4111-8111-111111111111', { action: 'mark_legitimate' }),
    (e) => e.status === 403,
  );

  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/admin/suspicious-activity`);
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});
