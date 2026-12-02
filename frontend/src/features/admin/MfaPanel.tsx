import { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { supabase } from '@/services/api/supabase';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';

type Factor = { id: string; status: string; friendly_name?: string };

/**
 * Admin actions on the server need a two-factor (TOTP, "aal2") session. This panel enrols an
 * authenticator app the first time and verifies a 6-digit code to step up the session.
 */
export function MfaPanel({ onVerified }: { onVerified?: () => void }) {
  const [level, setLevel] = useState<{ current: string | null; next: string | null } | null>(null);
  const [factor, setFactor] = useState<Factor | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    if (!supabase) return;
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    setLevel({ current: data?.currentLevel ?? null, next: data?.nextLevel ?? null });
    const f = await supabase.auth.mfa.listFactors();
    setFactor((f.data?.totp?.find((x) => x.status === 'verified') as Factor | undefined) ?? null);
  }
  useEffect(() => {
    void refresh();
  }, []);

  if (!supabase || !level || level.current === 'aal2') return null;

  async function enrol() {
    setBusy(true);
    setErr(null);
    const all = await supabase!.auth.mfa.listFactors();
    for (const f of all.data?.all ?? []) if (f.factor_type === 'totp' && f.status !== 'verified') await supabase!.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase!.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'ResQLink admin' });
    setBusy(false);
    if (error) return setErr(error.message);
    setFactor({ id: data.id, status: 'unverified' });
    setQr(data.totp.qr_code);
    setSecret(data.totp.secret);
  }

  async function verify() {
    if (!factor) return;
    setBusy(true);
    setErr(null);
    const ch = await supabase!.auth.mfa.challenge({ factorId: factor.id });
    if (ch.error) {
      setBusy(false);
      return setErr(ch.error.message);
    }
    const v = await supabase!.auth.mfa.verify({ factorId: factor.id, challengeId: ch.data.id, code: code.trim() });
    setBusy(false);
    if (v.error) return setErr('That code did not work. Check the time on your phone and try the newest code.');
    setCode('');
    await refresh();
    onVerified?.();
  }

  return (
    <section aria-labelledby="mfa-h" className="mb-8 rounded-[var(--radius-card)] border-2 border-ink bg-butter/60 p-5 md:p-6">
      <h2 id="mfa-h" className="flex items-center gap-2 font-sans text-lg font-extrabold">
        <ShieldCheck className="size-5" aria-hidden /> Two-factor check needed for admin actions
      </h2>
      <p className="mt-1 max-w-2xl text-sm">
        The server only accepts admin changes (approving rescuers, editing facilities) from a two-factor session. {factor ? 'Enter the current code from your authenticator app.' : 'Set up an authenticator app once (Google Authenticator, 1Password, Authy…).'}
      </p>
      {!factor && !qr && (
        <Button className="mt-4" loading={busy} icon={<KeyRound className="size-4" aria-hidden />} onClick={enrol}>
          Set up an authenticator app
        </Button>
      )}
      {qr && (
        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start">
          <img src={qr} alt="QR code for your authenticator app" width={180} height={180} className="rounded-xl border-2 border-ink bg-white p-2" />
          <p className="text-sm">
            Scan this with your authenticator app, or enter the key manually:
            <code className="mt-1 block font-mono text-xs break-all">{secret}</code>
          </p>
        </div>
      )}
      {factor && (
        <form
          className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void verify();
          }}
        >
          <Field label="6-digit code" htmlFor="mfa-code" error={err ?? undefined}>
            <Input id="mfa-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="sm:w-40" />
          </Field>
          <Button type="submit" loading={busy} disabled={code.length !== 6}>
            Verify
          </Button>
        </form>
      )}
      {!factor && err && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-ink">
          {err}
        </p>
      )}
    </section>
  );
}
