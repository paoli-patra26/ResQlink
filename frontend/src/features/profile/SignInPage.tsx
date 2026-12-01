import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowRight, FlaskConical, HeartHandshake, LogIn, ShieldCheck, Siren, UserPlus } from 'lucide-react';
import { useAuth, DEMO_PERSONAS } from '@/services/auth';
import { Button } from '@/components/ui/Button';
import { Card, PageHeader } from '@/components/ui/Card';
import { ErrorSummary, Field, Input } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Controls';
import { cn } from '@/lib/cn';

type Mode = 'signin' | 'signup';
type AccountType = 'citizen' | 'worker';
type FieldId = 'name' | 'email' | 'password';

const WORKER_SIGNUP_INTENT_KEY = 'resqlink.signup.worker_intent';

/** Only allow same-origin, app-relative redirects (no protocol-relative "//evil.com"). */
function safeNext(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null;
  return raw;
}

export default function SignInPage() {
  const { isDemo } = useAuth();
  return <div className="wrap max-w-3xl pb-16">{isDemo ? <DemoAccess /> : <LiveAuthForm />}</div>;
}

/* ---------------- Live auth ---------------- */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function LiveAuthForm() {
  const { signIn, signUp, resendConfirmation, user, can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const explicitNext = safeNext(params.get('next'));
  const initialMode: Mode = params.get('mode') === 'signup' ? 'signup' : 'signin';

  // Role-based redirect after authentication.
  useEffect(() => {
    if (!user) return;
    if (explicitNext) {
      navigate(explicitNext, { replace: true });
      return;
    }
    if (user.role === 'admin') {
      navigate('/admin', { replace: true });
      return;
    }
    if (can('rescuer')) {
      navigate('/reports', { replace: true });
      return;
    }
    try {
      if (localStorage.getItem(WORKER_SIGNUP_INTENT_KEY) === '1' && !user.verification) {
        localStorage.removeItem(WORKER_SIGNUP_INTENT_KEY);
        navigate('/rescuers/apply', { replace: true });
        return;
      }
    } catch {
      // ignore storage errors
    }
    navigate('/me', { replace: true });
  }, [user, explicitNext, can, navigate]);

  const [mode, setMode] = useState<Mode>(initialMode);
  const [accountType, setAccountType] = useState<AccountType>('citizen');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Partial<Record<FieldId, string>>>({});
  const [focusKey, setFocusKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resending, setResending] = useState(false);

  function validate() {
    const e: Partial<Record<FieldId, string>> = {};
    if (mode === 'signup' && name.trim().length < 2) e.name = 'Enter your name (at least 2 characters).';
    if (!EMAIL_RE.test(email.trim())) e.email = 'Enter a valid email address, like name@example.com.';
    if (!password) e.password = 'Enter your password.';
    else if (mode === 'signup' && password.length < 8) e.password = 'Use at least 8 characters for your password.';
    return e;
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    setServerError(null);
    setNotice(null);
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      setFocusKey((k) => k + 1);
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signIn(email.trim(), password);
      } else {
        try {
          if (accountType === 'worker') localStorage.setItem(WORKER_SIGNUP_INTENT_KEY, '1');
          else localStorage.removeItem(WORKER_SIGNUP_INTENT_KEY);
        } catch {
          // ignore storage errors
        }
        const res = await signUp(email.trim(), password, name.trim());
        setPassword('');
        if (res.needsEmailConfirmation) {
          setNotice(
            accountType === 'worker'
              ? 'Account created. Confirm your email, sign in, and complete your Animal Welfare Worker verification.'
              : 'Account created. Check your inbox for the confirmation link, then sign in.',
          );
          setMode('signin');
        } else {
          setNotice('Account created. Signing you in…');
        }
      }
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const summary = (Object.entries(errors) as [FieldId, string][]).map(([id, message]) => ({ id: `auth-${id}`, message }));
  const describedBy = (id: FieldId) => (errors[id] ? `auth-${id}-error` : undefined);

  return (
    <>
      <PageHeader
        label="Your account"
        title={
          mode === 'signin' ? (
            <>
              Welcome <em className="italic-accent">back</em>
            </>
          ) : (
            <>
              Join the <em className="italic-accent">rescue</em> network
            </>
          )
        }
        lead="Track your reports, get rescue updates and help animals across Bangalore."
      />
      <Card className="p-5 sm:p-8">
        <Segmented<Mode>
          label="Account action"
          value={mode}
          onChange={(m) => {
            setMode(m);
            setErrors({});
            setServerError(null);
            setNotice(null);
          }}
          options={[
            { value: 'signin', label: 'Sign in', icon: <LogIn className="size-4" aria-hidden /> },
            { value: 'signup', label: 'Create account', icon: <UserPlus className="size-4" aria-hidden /> },
          ]}
        />
        <form className="mt-6 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
          <ErrorSummary errors={summary} focusKey={focusKey} />
          {serverError && (
            <div role="alert" className="rounded-[var(--radius-input)] border-2 border-danger-ink bg-rose/40 p-4 text-sm font-semibold text-danger-ink">
              <p>{serverError}</p>
              {/not confirmed/i.test(serverError) && EMAIL_RE.test(email.trim()) && (
                <button
                  type="button"
                  disabled={resending}
                  onClick={async () => {
                    setResending(true);
                    setServerError(null);
                    try {
                      await resendConfirmation(email.trim());
                      setNotice('Confirmation email sent. Check your inbox.');
                    } catch (err) {
                      setServerError(err instanceof Error ? err.message : 'Could not resend confirmation email.');
                    } finally {
                      setResending(false);
                    }
                  }}
                  className="mt-2 inline-block underline font-bold hover:opacity-80 disabled:opacity-50"
                >
                  {resending ? 'Sending…' : 'Resend confirmation email'}
                </button>
              )}
            </div>
          )}
          {notice && (
            <div role="status" className="rounded-[var(--radius-input)] border-2 border-ink bg-pistachio p-4 text-sm font-semibold">
              {notice}
            </div>
          )}
          {mode === 'signup' && (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-sm font-bold">Account type</span>
                <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Account type">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={accountType === 'citizen'}
                    onClick={() => setAccountType('citizen')}
                    className={cn(
                      'rounded-[var(--radius-input)] border-2 p-3.5 text-left transition-colors',
                      accountType === 'citizen' ? 'border-ink bg-peach' : 'border-line bg-bg hover:border-ink',
                    )}
                  >
                    <div className="font-bold">Ordinary Citizen</div>
                    <p className="mt-0.5 text-xs text-ink-muted">Report incidents, track rescues, adopt or foster pets.</p>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={accountType === 'worker'}
                    onClick={() => setAccountType('worker')}
                    className={cn(
                      'rounded-[var(--radius-input)] border-2 p-3.5 text-left transition-colors',
                      accountType === 'worker' ? 'border-ink bg-pistachio' : 'border-line bg-bg hover:border-ink',
                    )}
                  >
                    <div className="font-bold">Animal Welfare Worker</div>
                    <p className="mt-0.5 text-xs text-ink-muted">Rescuer, vet, or shelter. Requires admin verification.</p>
                  </button>
                </div>
              </div>
              <Field label="Your name" htmlFor="auth-name" error={errors.name}>
                <Input id="auth-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errors.name)} aria-describedby={describedBy('name')} />
              </Field>
            </>
          )}
          <Field label="Email" htmlFor="auth-email" error={errors.email}>
            <Input
              id="auth-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={describedBy('email')}
            />
          </Field>
          <Field label="Password" htmlFor="auth-password" error={errors.password} hint={mode === 'signup' ? 'At least 8 characters.' : undefined}>
            <Input
              id="auth-password"
              type="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={Boolean(errors.password)}
              aria-describedby={[mode === 'signup' ? 'auth-password-hint' : '', describedBy('password') ?? ''].filter(Boolean).join(' ') || undefined}
            />
          </Field>
          <Button type="submit" size="lg" loading={submitting} iconRight={<ArrowRight className="size-4" aria-hidden />} className="w-full sm:w-auto sm:self-start">
            {mode === 'signin' ? 'Sign in' : 'Create account'}
          </Button>
        </form>
      </Card>
    </>
  );
}

/* ---------------- Demo personas ---------------- */

const PERSONAS: { key: 'user' | 'rescuer' | 'admin'; title: string; body: string; to: string; icon: ReactNode; tone: string }[] = [
  {
    key: 'user',
    title: 'Reporter',
    body: 'Report animals in distress, follow your cases and join community requests.',
    to: '/me',
    icon: <Siren className="size-5" aria-hidden />,
    tone: 'bg-peach',
  },
  {
    key: 'rescuer',
    title: 'Verified rescuer',
    body: 'Work the rescue console: review severity, link duplicates, update case status.',
    to: '/console',
    icon: <HeartHandshake className="size-5" aria-hidden />,
    tone: 'bg-pistachio',
  },
  {
    key: 'admin',
    title: 'Admin',
    body: 'Verify rescuers, moderate posts and oversee listings and facilities.',
    to: '/admin',
    icon: <ShieldCheck className="size-5" aria-hidden />,
    tone: 'bg-powder',
  },
];

function DemoAccess() {
  const { switchPersona } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        label={
          <span className="inline-flex items-center gap-1.5">
            <FlaskConical className="size-3.5" aria-hidden /> Demo access
          </span>
        }
        title={
          <>
            Pick a <em className="italic-accent">role</em> to explore
          </>
        }
        lead="Account sign-in isn't connected yet. Explore ResQLink as one of these demo personas — everything you do stays in this browser."
      />
      <ul className="grid gap-4 sm:grid-cols-3">
        {PERSONAS.map((p) => (
          <li key={p.key}>
            <Card className="flex h-full flex-col p-5">
              <span className={cn('grid size-11 place-items-center rounded-xl border-2 border-ink', p.tone)}>{p.icon}</span>
              <h2 className="mt-4 text-xl font-semibold">{p.title}</h2>
              <p className="mt-1 text-sm text-ink-muted">{DEMO_PERSONAS[p.key]?.name}</p>
              <p className="mt-3 flex-1 text-sm">{p.body}</p>
              <Button
                variant={p.key === 'user' ? 'primary' : 'secondary'}
                className="mt-5 w-full"
                iconRight={<ArrowRight className="size-4" aria-hidden />}
                onClick={() => {
                  switchPersona(p.key);
                  navigate(p.to);
                }}
              >
                Continue as {p.title.toLowerCase()}
              </Button>
            </Card>
          </li>
        ))}
      </ul>
      <p className="mt-6 rounded-[var(--radius-input)] border-2 border-dashed border-ink/30 bg-surface p-4 text-sm text-ink-muted">
        Demo personas are for previewing the product only. Real permissions are always checked by the ResQLink server once sign-in is live.
      </p>
    </>
  );
}
