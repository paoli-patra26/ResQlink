import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useVerifyTracking } from '@/services/queries';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { normaliseCaseId, rememberTracking } from './tracked';

/** Case ID + tracking code. On success the code is remembered in this browser and the case opens. */
export function TrackForm({ className, tone = 'surface' }: { className?: string; tone?: 'surface' | 'band' }) {
  const navigate = useNavigate();
  const verify = useVerifyTracking();
  const [caseId, setCaseId] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<{ caseId?: string; code?: string; form?: string }>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    const id = normaliseCaseId(caseId);
    const c = code.trim().toUpperCase();
    const next: typeof err = {};
    if (!/^[A-Z0-9-]{4,}$/.test(id)) next.caseId = 'Enter the case ID from your confirmation, e.g. DEMO-RQ-0201';
    if (!/^[A-Z0-9]{6}$/.test(c)) next.code = 'Enter the 6-character tracking code';
    setErr(next);
    if (next.caseId || next.code) return;
    const res = await verify.mutateAsync({ caseId: id, code: c }).catch(() => null);
    if (!res) return setErr({ form: 'We could not check that right now. Please try again in a moment.' });
    if (!res.data) return setErr({ form: 'That case ID and tracking code do not match. Check both and try again.' });
    rememberTracking(id, c);
    navigate(`/cases/${encodeURIComponent(id)}`);
  }

  return (
    <form onSubmit={submit} noValidate className={cn('grid gap-4 sm:grid-cols-[1.2fr_1fr_auto] sm:items-start', className)}>
      <Field label="Case ID" htmlFor="track-case" error={err.caseId}>
        <Input id="track-case" value={caseId} onChange={(e) => setCaseId(e.target.value)} placeholder="DEMO-RQ-0201" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-invalid={Boolean(err.caseId)} />
      </Field>
      <Field label="Tracking code" htmlFor="track-code" error={err.code}>
        <Input id="track-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6 letters or digits" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={6} aria-invalid={Boolean(err.code)} />
      </Field>
      <Button type="submit" size="lg" loading={verify.isPending} iconRight={<ArrowRight className="size-4" aria-hidden />} className={cn('sm:mt-[1.85rem]', tone === 'band' && 'border-2 border-bg')}>
        Track
      </Button>
      {err.form && (
        <p role="alert" className="rounded-xl border-2 border-danger-ink bg-rose/50 px-3 py-2 text-sm font-semibold text-danger-ink sm:col-span-3">
          {err.form}
        </p>
      )}
    </form>
  );
}
