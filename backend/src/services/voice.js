import { config } from '../config.js';
import { AppError, badRequest } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { ruleBasedHelpTypes } from '../agent/assessment.js';

const ELEVENLABS_STT_URL = 'https://api.elevenlabs.io/v1/speech-to-text';
const ELEVENLABS_TIMEOUT_MS = 45_000;

const ALLOWED_AUDIO_MIMES = new Map([
  ['audio/webm', 'webm'],
  ['video/webm', 'webm'], // some browsers emit video/webm for MediaRecorder audio
  ['audio/ogg', 'ogg'],
  ['audio/opus', 'ogg'],
  ['audio/mp4', 'm4a'],
  ['video/mp4', 'm4a'], // Safari/iOS may emit video/mp4 for audio recordings
  ['audio/m4a', 'm4a'],
  ['audio/x-m4a', 'm4a'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp3', 'mp3'],
  ['audio/x-mpeg', 'mp3'],
  ['audio/mpeg3', 'mp3'],
  ['audio/x-mpeg-3', 'mp3'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/wave', 'wav'],
  ['audio/vnd.wave', 'wav'],
  ['audio/flac', 'flac'],
  ['audio/x-flac', 'flac'],
  ['audio/aac', 'aac'],
  ['audio/x-aac', 'aac'],
  ['audio/aacp', 'aac'],
  ['audio/3gpp', '3gp'],
  ['audio/3gpp2', '3g2'],
  ['audio/amr', 'amr'],
]);

const EXT_TO_MIME = new Map([
  ['webm', 'audio/webm'],
  ['ogg', 'audio/ogg'],
  ['opus', 'audio/ogg'],
  ['m4a', 'audio/mp4'],
  ['mp4', 'audio/mp4'],
  ['mp3', 'audio/mpeg'],
  ['wav', 'audio/wav'],
  ['flac', 'audio/flac'],
  ['aac', 'audio/aac'],
  ['3gp', 'audio/3gpp'],
  ['3g2', 'audio/3gpp2'],
  ['amr', 'audio/amr'],
]);

function normalizeMime(mimetype) {
  return String(mimetype || '').split(';')[0].trim().toLowerCase();
}

function inferExtension(originalname) {
  const m = String(originalname || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return m ? m[1] : '';
}

function hasDisallowedMagicBytes(buf) {
  if (buf.length < 4) return false;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true; // PNG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
  const head4 = buf.subarray(0, 4).toString('latin1');
  if (head4 === '%PDF' || head4 === 'GIF8') return true;
  const textHead = buf.subarray(0, 16).toString('utf8').trimStart().toLowerCase();
  if (textHead.startsWith('<!doctype') || textHead.startsWith('<html')) return true;
  return false;
}

/**
 * Validate uploaded audio buffer without persisting raw audio anywhere.
 */
export function validateAudioFile(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw badRequest('Recorded audio is empty. Please speak clearly and try again.');
  }
  if (file.buffer.length > config.maxAudioBytes) {
    const mb = Math.max(1, Math.round(config.maxAudioBytes / (1024 * 1024)));
    throw badRequest(`Audio recording exceeds the ${mb} MB limit.`);
  }
  let mime = normalizeMime(file.mimetype);
  let ext = ALLOWED_AUDIO_MIMES.get(mime);
  if (!ext && (!mime || mime === 'application/octet-stream')) {
    const nameExt = inferExtension(file.originalname);
    const inferredMime = EXT_TO_MIME.get(nameExt);
    if (inferredMime) {
      mime = inferredMime;
      ext = ALLOWED_AUDIO_MIMES.get(mime);
    }
  }
  if (!ext || hasDisallowedMagicBytes(file.buffer)) {
    throw badRequest('Unsupported audio format. Please record using WebM, OGG, MP4, MP3, WAV, FLAC, or AAC.');
  }
  return { mime, ext };
}

/**
 * Transcribe an in-memory audio buffer via the official ElevenLabs Speech-to-Text API.
 */
export async function transcribeWithElevenLabs(file, { fetchImpl = globalThis.fetch } = {}) {
  const { mime, ext } = validateAudioFile(file);
  if (!config.elevenlabsApiKey) {
    throw new AppError(
      503,
      'VOICE_NOT_CONFIGURED',
      'Voice transcription is not configured on the server. Please type the incident description.',
    );
  }

  const rawName = String(file.originalname || '').trim();
  const filename = /\.[a-z0-9]{2,5}$/i.test(rawName) ? rawName : `voice-report.${ext}`;

  const sendAttempt = async () => {
    const form = new FormData();
    form.append('model_id', config.elevenlabsSttModel || 'scribe_v1');
    form.append('file', new Blob([file.buffer], { type: mime }), filename);
    return fetchImpl(ELEVENLABS_STT_URL, {
      method: 'POST',
      headers: { 'xi-api-key': config.elevenlabsApiKey },
      body: form,
      signal: AbortSignal.timeout(ELEVENLABS_TIMEOUT_MS),
    });
  };

  let res;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      res = await sendAttempt();
      lastErr = null;
      if (res.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      break;
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && err?.name !== 'TimeoutError' && err?.name !== 'AbortError') {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      break;
    }
  }

  if (lastErr || !res) {
    console.error('[voice] ElevenLabs request failed:', lastErr?.message ?? lastErr);
    if (lastErr?.name === 'TimeoutError' || lastErr?.name === 'AbortError') {
      throw new AppError(
        504,
        'VOICE_TIMEOUT',
        'Voice transcription timed out. Please retry or type the incident description.',
      );
    }
    throw new AppError(
      502,
      'ELEVENLABS_UNAVAILABLE',
      'Voice transcription service is temporarily unavailable. Please try again or type your description.',
    );
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    console.error('[voice] ElevenLabs returned status:', res.status);
    if (res.status === 401 || res.status === 403) {
      throw new AppError(
        503,
        'VOICE_AUTH_ERROR',
        'Voice transcription is temporarily unavailable due to a server configuration issue. Please type the incident description.',
      );
    }
    if (res.status === 400 || res.status === 422) {
      throw badRequest('Could not process the audio recording. Please try recording again.');
    }
    if (res.status === 429) {
      throw new AppError(503, 'ELEVENLABS_RATE_LIMITED', 'Voice transcription is busy right now. Please try again shortly.');
    }
    throw new AppError(
      502,
      'ELEVENLABS_ERROR',
      'Voice transcription failed. Please try again or type the incident description.',
    );
  }

  const transcript = String(data?.text ?? '').trim();
  if (!transcript) {
    throw badRequest('No speech was detected in the recording. Please speak clearly and try again.');
  }

  return {
    transcript,
    language: data?.language_code ?? null,
  };
}

function extractLocationMention(transcript) {
  const match = transcript.match(/\b(?:near|at|outside|behind|opposite|in)\s+([A-Za-z0-9][A-Za-z0-9\s,'-]{2,55}?)(?=[.,;!?]|$|\s+(?:and|with|who|that|which)\b)/i);
  return match ? match[1].trim() : null;
}

function extractDeterministicAssessment(transcript) {
  const lower = transcript.toLowerCase();

  let animal_type = 'Unknown';
  if (/\b(puppy|puppies|dog|dogs)\b/.test(lower)) animal_type = 'Dog';
  else if (/\b(kitten|kittens|cat|cats)\b/.test(lower)) animal_type = 'Cat';
  else if (/\b(bird|pigeon|crow|owl|eagle)\b/.test(lower)) animal_type = 'Bird';
  else if (/\b(cow|calf|cattle|bull)\b/.test(lower)) animal_type = 'Cattle';

  let animal_count = null;
  const numMatch = lower.match(/\b(\d+)\s+(?:dog|dogs|puppy|puppies|cat|cats|kitten|kittens|animal|animals|bird|birds)\b/);
  if (numMatch) {
    animal_count = Number(numMatch[1]);
  } else if (/\b(two|couple of)\s+(?:dog|dogs|cat|cats|puppies|kittens|animals)\b/.test(lower)) {
    animal_count = 2;
  } else if (/\b(three)\s+(?:dog|dogs|cat|cats|puppies|kittens|animals)\b/.test(lower)) {
    animal_count = 3;
  } else if (animal_type !== 'Unknown') {
    animal_count = 1;
  }

  let incident_category = 'medical_attention';
  if (/\b(cruelty|beaten|beating|abused|abuse|poisoned|thrown|kicked)\b/.test(lower)) {
    incident_category = 'suspected_cruelty';
  } else if (/\b(abandoned|dumped|lost|missing|stray|found)\b/.test(lower) && !/\b(bleeding|hit by|fracture|unconscious|injured)\b/.test(lower)) {
    incident_category = 'abandonment_lost_found';
  }

  const conditions = [];
  const conditionPatterns = [
    ['bleeding', 'Bleeding reported'],
    ['hit by', 'Possible vehicle impact reported'],
    ['unconscious', 'Unconscious / unresponsive reported'],
    ['unable to walk', 'Unable to walk reported'],
    ['cannot walk', 'Unable to walk reported'],
    ['limping', 'Limping reported'],
    ['injured', 'Injury reported'],
    ['wound', 'Wound reported'],
    ['trapped', 'Animal trapped reported'],
    ['sick', 'Illness reported'],
    ['abandoned', 'Abandonment reported'],
  ];
  for (const [needle, label] of conditionPatterns) {
    if (lower.includes(needle)) {
      conditions.push({ condition: label, evidence: 'reporter_stated' });
    }
  }

  let medical_attention_required = 'unsure';
  if (/\b(bleeding|injured|wound|limping|fracture|broken|hit by|unconscious|unable to walk|cannot walk|sick|seizure)\b/.test(lower)) {
    medical_attention_required = 'yes';
  } else if (/\b(not injured|no injuries|looks healthy|unharmed)\b/.test(lower)) {
    medical_attention_required = 'no';
  }

  let urgency_level = 'uncertain';
  let urgency_reason = 'Insufficient detail from voice transcript; human review recommended.';
  if (/\b(unconscious|not breathing|bleeding heavily|severe bleeding|hit by a car|hit by car|trapped)\b/.test(lower)) {
    urgency_level = 'critical';
    urgency_reason = 'Reporter described an immediate life-threatening or severe situation.';
  } else if (/\b(bleeding|injured|broken|fracture|unable to walk|cannot walk|collapsed)\b/.test(lower)) {
    urgency_level = 'high';
    urgency_reason = 'Reporter described an active injury or mobility impairment requiring urgent care.';
  } else if (/\b(limping|sick|abandoned|wound)\b/.test(lower)) {
    urgency_level = 'medium';
    urgency_reason = 'Reporter described a concern that needs attention without clear immediate life threat.';
  }

  const missing_information = [];
  if (animal_type === 'Unknown') missing_information.push('Animal species/type');
  const location_mentioned = extractLocationMention(transcript);
  if (!location_mentioned) missing_information.push('Exact location or landmark');
  if (medical_attention_required === 'unsure') missing_information.push('Whether immediate medical attention is needed');

  const recommended_help_types = ruleBasedHelpTypes({
    category: incident_category,
    medical_attention_required: medical_attention_required === 'yes' ? 'Yes' : 'Unsure',
  });

  return {
    extracted: {
      incident_category,
      animal_type,
      animal_count,
      medical_attention_required,
      observed_conditions: conditions,
      location_mentioned,
      missing_information,
    },
    severity_preview: {
      urgency_level,
      urgency_reason,
      confidence: null,
      requires_human_review: true,
      recommended_help_types,
    },
  };
}

export async function transcribeAndAssessVoiceReport(actor, file, opts = {}) {
  const { transcript, language } = await transcribeWithElevenLabs(file, opts);
  const analysis = extractDeterministicAssessment(transcript);

  await audit(actor, 'voice.transcribe', 'voice_report', null, {
    language,
    transcript_length: transcript.length,
    urgency_level: analysis.severity_preview.urgency_level,
  });

  return {
    transcript,
    language,
    ...analysis,
  };
}
