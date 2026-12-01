import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { transcribeAndAssessVoiceReport, transcribeWithElevenLabs, validateAudioFile } from '../src/services/voice.js';

const TEST_ACTOR = {
  userId: '11111111-1111-4111-8111-111111111111',
  role: 'user',
  channel: 'api',
  aal: 'aal1',
  isVerifiedRescuer: false,
  rescuer: null,
};

test('POST /api/voice/transcribe requires authentication (401)', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('fake-audio')], { type: 'audio/webm' }), 'report.webm');
    const res = await fetch(`http://127.0.0.1:${port}/api/voice/transcribe`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('validateAudioFile rejects empty audio buffer with 400', () => {
  assert.throws(
    () => validateAudioFile({ buffer: Buffer.alloc(0), mimetype: 'audio/webm' }),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR',
  );
});

test('validateAudioFile rejects oversized audio buffer with 400', () => {
  const prevMax = config.maxAudioBytes;
  config.maxAudioBytes = 16;
  try {
    assert.throws(
      () => validateAudioFile({ buffer: Buffer.alloc(32, 1), mimetype: 'audio/webm' }),
      (e) => e.status === 400 && e.code === 'VALIDATION_ERROR',
    );
  } finally {
    config.maxAudioBytes = prevMax;
  }
});

test('validateAudioFile rejects unsupported MIME and non-audio magic bytes with 400', () => {
  assert.throws(
    () => validateAudioFile({ buffer: Buffer.from('not-audio'), mimetype: 'image/png' }),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR',
  );
  assert.throws(
    () => validateAudioFile({ buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), mimetype: 'audio/webm' }),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR',
  );
});

test('transcribeWithElevenLabs returns 503 when ELEVENLABS_API_KEY is missing', async () => {
  const prevKey = config.elevenlabsApiKey;
  config.elevenlabsApiKey = '';
  try {
    await assert.rejects(
      () => transcribeWithElevenLabs({ buffer: Buffer.from('audio-bytes'), mimetype: 'audio/webm' }),
      (e) => e.status === 503 && e.code === 'VOICE_NOT_CONFIGURED',
    );
  } finally {
    config.elevenlabsApiKey = prevKey;
  }
});

test('transcribeWithElevenLabs handles ElevenLabs API failure gracefully without leaking API key', async () => {
  const prevKey = config.elevenlabsApiKey;
  config.elevenlabsApiKey = 'sk_test_secret_key_do_not_leak';
  try {
    await assert.rejects(
      () => transcribeWithElevenLabs(
        { buffer: Buffer.from('audio-bytes'), mimetype: 'audio/webm' },
        {
          fetchImpl: async () => new Response(JSON.stringify({ detail: 'Internal error' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          }),
        },
      ),
      (e) => e.status === 502 && !String(e.message).includes('sk_test_secret_key_do_not_leak'),
    );
  } finally {
    config.elevenlabsApiKey = prevKey;
  }
});

test('transcribeAndAssessVoiceReport transcribes audio, extracts parameters, and computes severity preview', async () => {
  const prevKey = config.elevenlabsApiKey;
  const prevAi = config.aiProviderSetting;
  config.elevenlabsApiKey = 'sk_test_elevenlabs_key';
  config.aiProviderSetting = 'none'; // exercise deterministic fallback cleanly without network LLM calls

  let capturedUrl = null;
  let capturedHeaders = null;
  try {
    const result = await transcribeAndAssessVoiceReport(
      TEST_ACTOR,
      { buffer: Buffer.from('valid-webm-audio'), mimetype: 'audio/webm;codecs=opus', originalname: 'clip.webm' },
      {
        fetchImpl: async (url, init) => {
          capturedUrl = url;
          capturedHeaders = init.headers;
          return new Response(
            JSON.stringify({
              text: 'There is an injured dog bleeding near Indiranagar metro station, unable to walk.',
              language_code: 'eng',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      },
    );

    assert.equal(capturedUrl, 'https://api.elevenlabs.io/v1/speech-to-text');
    assert.equal(capturedHeaders['xi-api-key'], 'sk_test_elevenlabs_key');
    assert.equal(result.transcript, 'There is an injured dog bleeding near Indiranagar metro station, unable to walk.');
    assert.equal(result.language, 'eng');
    assert.equal(result.extracted.animal_type, 'Dog');
    assert.equal(result.extracted.animal_count, 1);
    assert.equal(result.extracted.medical_attention_required, 'yes');
    assert.equal(result.extracted.location_mentioned, 'Indiranagar metro station');
    assert.ok(result.extracted.observed_conditions.some((c) => c.evidence === 'reporter_stated'));
    assert.equal(result.severity_preview.urgency_level, 'high');
    assert.equal(result.severity_preview.requires_human_review, true);
    assert.ok(result.severity_preview.recommended_help_types.includes('medical_rescuer'));
  } finally {
    config.elevenlabsApiKey = prevKey;
    config.aiProviderSetting = prevAi;
  }
});

test('validateAudioFile accepts Safari video/mp4 and application/octet-stream with audio extension', () => {
  const safari = validateAudioFile({ buffer: Buffer.from('mp4-bytes'), mimetype: 'video/mp4', originalname: 'rec.m4a' });
  assert.equal(safari.ext, 'm4a');
  const fallback = validateAudioFile({ buffer: Buffer.from('opus-bytes'), mimetype: 'application/octet-stream', originalname: 'voice.opus' });
  assert.equal(fallback.mime, 'audio/ogg');
  assert.equal(fallback.ext, 'ogg');
});

test('transcribeWithElevenLabs retries once on transient 5xx and succeeds', async () => {
  const prevKey = config.elevenlabsApiKey;
  config.elevenlabsApiKey = 'sk_test_retry_key';
  let calls = 0;
  try {
    const out = await transcribeWithElevenLabs(
      { buffer: Buffer.from('audio-bytes'), mimetype: 'audio/webm', originalname: 'clip.webm' },
      {
        fetchImpl: async () => {
          calls += 1;
          if (calls === 1) return new Response('upstream error', { status: 502 });
          return new Response(JSON.stringify({ text: 'Injured cat near park gate.', language_code: 'eng' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    );
    assert.equal(calls, 2);
    assert.equal(out.transcript, 'Injured cat near park gate.');
  } finally {
    config.elevenlabsApiKey = prevKey;
  }
});

test('transcribeWithElevenLabs maps 401/403 to 503 VOICE_AUTH_ERROR and timeout to 504 VOICE_TIMEOUT', async () => {
  const prevKey = config.elevenlabsApiKey;
  config.elevenlabsApiKey = 'sk_test_auth_key';
  try {
    await assert.rejects(
      () => transcribeWithElevenLabs(
        { buffer: Buffer.from('audio-bytes'), mimetype: 'audio/webm' },
        { fetchImpl: async () => new Response(JSON.stringify({ detail: 'missing permission' }), { status: 401 }) },
      ),
      (e) => e.status === 503 && e.code === 'VOICE_AUTH_ERROR',
    );
    await assert.rejects(
      () => transcribeWithElevenLabs(
        { buffer: Buffer.from('audio-bytes'), mimetype: 'audio/webm' },
        {
          fetchImpl: async () => {
            const err = new Error('timed out');
            err.name = 'TimeoutError';
            throw err;
          },
        },
      ),
      (e) => e.status === 504 && e.code === 'VOICE_TIMEOUT',
    );
  } finally {
    config.elevenlabsApiKey = prevKey;
  }
});
