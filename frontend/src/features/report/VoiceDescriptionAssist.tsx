import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Mic, RotateCcw, Sparkles, Square } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/Button';
import { ApiError } from '@/services/http';
import { transcribeVoiceReport, type VoiceTranscribeResult } from '@/services/api/live';
import type { AnimalType, IncidentCategory, TriState } from '@/types/domain';

const MAX_RECORDING_SECONDS = 120;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MIN_AUDIO_BYTES = 512;

type VoiceState =
  | 'idle'
  | 'requesting_permission'
  | 'recording'
  | 'stopped'
  | 'processing'
  | 'success'
  | 'error';

function pickSupportedMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m));
}

function describeMicError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : (err as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission was denied. Allow mic access in your browser settings, upload an audio file, or type manually.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device. You can upload an audio file or type manually.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy in another app. Close it and try again, or type manually.';
  }
  if (name === 'SecurityError') {
    return 'Microphone access requires a secure HTTPS connection. You can upload an audio file or type manually.';
  }
  return 'Could not access the microphone. You can upload an audio file or type the description manually.';
}

function describeTranscribeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'timeout') {
      return 'Transcription timed out on a slow connection. Your recording is preserved — click Retry or type manually.';
    }
    if (err.code === 'network') {
      return 'Could not reach the server. Check your connection and click Retry, or type manually.';
    }
    return err.message;
  }
  return err instanceof Error ? err.message : 'Transcription failed. Your typed text is preserved.';
}

export function VoiceDescriptionAssist({
  disabled,
  onTranscript,
  onApplyExtracted,
}: {
  disabled?: boolean;
  onTranscript: (text: string) => void;
  onApplyExtracted?: (patch: {
    animalType?: AnimalType;
    animalCount?: number;
    needsMedical?: TriState;
    category?: IncidentCategory;
    locationHint?: string;
  }) => void;
}) {
  const [state, setState] = useState<VoiceState>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [result, setResult] = useState<VoiceTranscribeResult | null>(null);

  const mountedRef = useRef(true);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef(false);
  const isStoppingRef = useRef(false);
  const discardOnStopRef = useRef(false);
  const lastAudioRef = useRef<Blob | null>(null);

  function cleanupStream() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      discardOnStopRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
      cleanupStream();
    };
  }, []);

  async function processAudioBlob(blob: Blob) {
    if (inFlightRef.current || !mountedRef.current) return;

    if (blob.size < MIN_AUDIO_BYTES) {
      lastAudioRef.current = null;
      setCanRetry(false);
      setState('error');
      setError('Recording was empty. Please speak clearly for at least a second, or type manually.');
      return;
    }
    if (blob.size > MAX_AUDIO_BYTES) {
      lastAudioRef.current = null;
      setCanRetry(false);
      setState('error');
      setError('Recording exceeded the 10 MB limit. Please record a shorter message.');
      return;
    }

    lastAudioRef.current = blob;
    inFlightRef.current = true;
    setError(null);
    setCanRetry(false);
    setState('processing');

    try {
      const data = await transcribeVoiceReport(blob);
      if (!mountedRef.current) return;
      if (!data.transcript?.trim()) {
        setState('error');
        setCanRetry(true);
        setError('No speech was detected in the recording. You can retry, record again, or type manually.');
        return;
      }
      lastAudioRef.current = null;
      setResult(data);
      setState('success');
      onTranscript(data.transcript.trim());
    } catch (err) {
      if (!mountedRef.current) return;
      setState('error');
      setCanRetry(true);
      setError(describeTranscribeError(err));
    } finally {
      inFlightRef.current = false;
    }
  }

  async function startRecording() {
    if (
      disabled ||
      inFlightRef.current ||
      state === 'requesting_permission' ||
      state === 'recording' ||
      state === 'stopped' ||
      state === 'processing'
    ) {
      return;
    }

    setError(null);
    setCanRetry(false);
    lastAudioRef.current = null;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setState('error');
      setError(
        window.isSecureContext
          ? 'Live microphone recording is not supported in this browser. You can upload an audio file or type manually.'
          : 'Microphone access requires HTTPS or localhost. Use "Upload audio" or type manually.',
      );
      return;
    }

    setState('requesting_permission');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      cleanupStream();
      if (!mountedRef.current) return;
      setState('error');
      setError(describeMicError(err));
      return;
    }

    if (!mountedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    try {
      streamRef.current = stream;
      chunksRef.current = [];
      isStoppingRef.current = false;
      discardOnStopRef.current = false;

      const preferredMime = pickSupportedMime();
      const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onerror = () => {
        cleanupStream();
        isStoppingRef.current = false;
        if (!mountedRef.current) return;
        setState('error');
        setError('Microphone recording encountered an error. Please try again or type manually.');
      };

      recorder.onstop = async () => {
        cleanupStream();
        isStoppingRef.current = false;
        if (discardOnStopRef.current || !mountedRef.current) return;

        const firstChunkType = chunksRef.current.find((c) => c.type)?.type;
        const resolvedMime = recorder.mimeType || preferredMime || firstChunkType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: resolvedMime });
        chunksRef.current = [];
        await processAudioBlob(blob);
      };

      recorder.start(250);
      setSeconds(0);
      setState('recording');
      timerRef.current = window.setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= MAX_RECORDING_SECONDS) {
            stopRecording();
            return MAX_RECORDING_SECONDS;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      cleanupStream();
      if (!mountedRef.current) return;
      setState('error');
      setError(describeMicError(err));
    }
  }

  function stopRecording() {
    if (isStoppingRef.current) return;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      isStoppingRef.current = true;
      setState('stopped');
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      try {
        if (recorder.state === 'recording') recorder.requestData();
      } catch {
        // Some browsers do not support requestData() right before stop(); onstop still flushes buffered data.
      }
      recorder.stop();
    } else {
      cleanupStream();
      setState('idle');
    }
  }

  function retryLastRecording() {
    const blob = lastAudioRef.current;
    if (!blob || inFlightRef.current) return;
    void processAudioBlob(blob);
  }

  function applySuggested() {
    if (!result?.extracted || !onApplyExtracted) return;
    const ex = result.extracted;
    const animalRaw = (ex.animal_type || '').toLowerCase();
    const animalType: AnimalType | undefined = animalRaw.includes('dog')
      ? 'dog'
      : animalRaw.includes('cat')
        ? 'cat'
        : undefined;
    const needsMedical: TriState | undefined =
      ex.medical_attention_required === 'yes'
        ? 'yes'
        : ex.medical_attention_required === 'no'
          ? 'no'
          : ex.medical_attention_required === 'unsure'
            ? 'unsure'
            : undefined;
    const category: IncidentCategory | undefined =
      ex.incident_category === 'suspected_cruelty'
        ? 'cruelty'
        : ex.incident_category === 'abandonment_lost_found'
          ? 'abandoned'
          : ex.incident_category === 'medical_attention'
            ? 'injured'
            : undefined;

    onApplyExtracted({
      animalType,
      animalCount: ex.animal_count ?? undefined,
      needsMedical,
      category,
      locationHint: ex.location_mentioned ?? undefined,
    });
  }

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  const isBusy = state === 'requesting_permission' || state === 'stopped' || state === 'processing';

  return (
    <div className="mb-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {state !== 'recording' ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled || isBusy}
            onClick={startRecording}
            icon={<Mic className="size-4" aria-hidden />}
          >
            {state === 'requesting_permission'
              ? 'Allow microphone…'
              : state === 'processing' || state === 'stopped'
                ? 'Transcribing…'
                : 'Speak description'}
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={stopRecording}
            icon={<Square className="size-4" aria-hidden />}
            className="bg-danger-ink text-bg"
          >
            Stop recording ({mm}:{ss})
          </Button>
        )}

        {state !== 'recording' && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void processAudioBlob(file);
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || isBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              Upload audio
            </Button>
          </>
        )}

        {state === 'requesting_permission' && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted" role="status">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Waiting for microphone permission…
          </span>
        )}
        {state === 'recording' && (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-danger-ink" role="status">
            <span className="size-2.5 animate-pulse rounded-full bg-danger-ink" />
            Listening… speak naturally
          </span>
        )}
        {state === 'stopped' && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted" role="status">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Recording stopped, preparing audio…
          </span>
        )}
        {state === 'processing' && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted" role="status">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Converting speech to text &amp; extracting details…
          </span>
        )}
        {state === 'success' && (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ok-ink" role="status">
            <CheckCircle2 className="size-3.5" aria-hidden />
            Transcript added below — please review or edit.
          </span>
        )}
      </div>

      {state === 'error' && error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger-ink/40 bg-rose/30 px-3 py-2 text-xs font-semibold text-danger-ink"
        >
          <span>{error}</span>
          {canRetry && lastAudioRef.current && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled || isBusy}
              onClick={retryLastRecording}
              icon={<RotateCcw className="size-3.5" aria-hidden />}
            >
              Retry
            </Button>
          )}
        </div>
      )}

      {result && (
        <div className="rounded-2xl border-2 border-ink/20 bg-surface p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-extrabold">
              <Sparkles className="size-3.5 text-terracotta" aria-hidden />
              Extracted details &amp; provisional triage
            </span>
            {onApplyExtracted && (
              <button type="button" onClick={applySuggested} className="font-bold underline underline-offset-2 hover:opacity-80">
                Apply to form
              </button>
            )}
          </div>

          <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
            <p>
              <strong>Animal:</strong> {result.extracted.animal_type || 'Unknown'}
              {result.extracted.animal_count != null ? ` (${result.extracted.animal_count})` : ''}
            </p>
            <p>
              <strong>Medical attention:</strong> {result.extracted.medical_attention_required}
            </p>
            {result.extracted.location_mentioned && (
              <p className="sm:col-span-2">
                <strong>Location mentioned:</strong> {result.extracted.location_mentioned}
              </p>
            )}
          </div>

          {result.extracted.observed_conditions.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {result.extracted.observed_conditions.map((c, idx) => (
                <li
                  key={idx}
                  className={cn(
                    'rounded-full border px-2.5 py-0.5 font-semibold',
                    c.evidence === 'reporter_stated' ? 'border-ink/30 bg-peach/50' : 'border-ink/20 bg-butter/60',
                  )}
                >
                  {c.condition} ({c.evidence === 'reporter_stated' ? 'stated' : 'AI inference'})
                </li>
              ))}
            </ul>
          )}

          <div className="mt-2.5 rounded-xl bg-butter/40 p-2.5">
            <p className="font-bold">
              Provisional urgency: <span className="uppercase">{result.severity_preview.urgency_level}</span>
            </p>
            <p className="mt-0.5 text-ink-muted">{result.severity_preview.urgency_reason}</p>
            <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-ink-muted">
              <AlertTriangle className="size-3 shrink-0" aria-hidden />
              Initial triage recommendation only — not a veterinary diagnosis.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
