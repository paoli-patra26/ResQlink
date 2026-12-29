import { useState, type FormEvent } from 'react';
import { Navigate, useParams } from 'react-router';
import { AlertCircle, CalendarClock, Heart, Lock, ShieldCheck, Users } from 'lucide-react';
import { useCampaign, useStartCheckout } from '@/services/queries';
import { dateOnly, number, rupees } from '@/lib/format';
import { cn } from '@/lib/cn';
import { Badge, DemoBadge, VerifiedBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { SectionLabel } from '@/components/ui/Card';
import { Input } from '@/components/ui/Field';
import { ErrorState, ProgressBar } from '@/components/ui/States';
import { Photo } from '@/components/ui/Photo';
import { Counter } from '@/components/motion';
import { PawOutline, PawPrint } from '@/design/paws';
import { BackLink, DetailSkeleton, FilterChip } from '@/features/community/kit';
import type { Campaign } from '@/types/domain';
import { env } from '@/config/env';
import { causeTone, daysLeft, daysLeftLabel, pctRaised } from './meta';

const PRESETS = [250, 500, 1000, 2500];
const MIN = 10;
const MAX = 500_000;

export default function CampaignPage() {
  return env.dataMode === 'demo' ? <DemoCampaign /> : <Navigate to="/support" replace />;
}

function DemoCampaign() {
  const { id } = useParams();
  const q = useCampaign(id);

  if (q.isPending) return <DetailSkeleton />;
  if (q.isError)
    return (
      <div className="wrap py-10">
        <BackLink to="/support">Back to campaigns</BackLink>
        <ErrorState className="mt-4" error={q.error} onRetry={q.refetch} />
      </div>
    );

  const c = q.data.data;
  const pct = pctRaised(c);
  const updates = [...c.updates].sort((a, b) => +new Date(b.at) - +new Date(a.at));

  return (
    <div className="wrap pt-6 pb-16">
      <BackLink to="/support">Back to campaigns</BackLink>

      <div className="mt-4 grid gap-10 lg:grid-cols-[1.35fr_1fr] lg:gap-12">
        <div>
          <Photo photo={c.photo} priority className="aspect-[4/3] rounded-[var(--radius-card)] border-2 border-ink" sizes="(min-width: 1024px) 60vw, 100vw" />
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <Badge tone={causeTone(c.cause)}>{c.cause}</Badge>
            <DemoBadge source={q.data.source} />
          </div>
          <h1 className="mt-3 text-4xl font-semibold md:text-5xl">{c.title}</h1>
          <p className="mt-5 text-lg leading-relaxed whitespace-pre-line">{c.description}</p>

          <section aria-labelledby="org-heading" className="mt-8 flex gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
            <span className="grid size-12 shrink-0 place-items-center rounded-2xl border-2 border-ink bg-pistachio" aria-hidden>
              <PawPrint className="size-6" />
            </span>
            <div className="min-w-0">
              <p className="label-caps text-ink-muted">Run by</p>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <h2 id="org-heading" className="font-sans text-lg font-extrabold">
                  {c.org.name}
                </h2>
                <VerifiedBadge verified={c.org.verified} />
              </div>
              {c.org.about && <p className="mt-2 text-ink-muted">{c.org.about}</p>}
              {!c.org.verified && <p className="mt-2 text-sm text-ink-muted">The ResQLink team hasn't verified this organisation yet. Please give only if you know and trust them.</p>}
            </div>
          </section>

          <section aria-labelledby="updates-heading" className="mt-10">
            <SectionLabel>Updates</SectionLabel>
            <h2 id="updates-heading" className="mt-2 text-3xl font-semibold">
              Where your <em className="italic-accent">money</em> goes
            </h2>
            {updates.length === 0 ? (
              <p className="mt-4 text-ink-muted">No updates yet. The organisation will post progress here as the campaign moves forward.</p>
            ) : (
              <ol className="relative mt-6 flex flex-col gap-6 border-l-2 border-dashed border-ink/30 pl-7">
                {updates.map((u, i) => (
                  <li key={`${u.at}-${i}`} className="relative">
                    <span className={cn('absolute top-0.5 -left-[43px] grid size-7 place-items-center rounded-full border-2 border-ink', i === 0 ? 'bg-apricot' : 'bg-surface')} aria-hidden>
                      {i === 0 ? <PawPrint className="size-3.5" /> : <PawOutline className="size-3.5" />}
                    </span>
                    <time dateTime={u.at} className="label-caps text-ink-muted">
                      {dateOnly(u.at)}
                    </time>
                    <p className="mt-1">{u.text}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-[var(--radius-card)] border-2 border-ink bg-surface p-6 shadow-[var(--shadow-pop-lg)]">
            <p className="font-display text-4xl font-semibold md:text-5xl">
              <Counter value={c.raisedAmount} format={rupees} />
            </p>
            <p className="mt-1 text-ink-muted">raised of {rupees(c.targetAmount)} goal</p>
            <ProgressBar value={c.raisedAmount} max={c.targetAmount} label={`${pct}% of ${rupees(c.targetAmount)} raised`} className="mt-4 h-4" />
            <div className="mt-3 flex flex-wrap justify-between gap-2 text-sm font-semibold">
              <span>{pct}% funded</span>
              {c.donorCount !== undefined && (
                <span className="inline-flex items-center gap-1">
                  <Users className="size-4" aria-hidden />
                  {number(c.donorCount)} donors
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="size-4" aria-hidden />
                {daysLeftLabel(c)}
              </span>
            </div>
            <DonationBox campaign={c} />
          </div>
        </aside>
      </div>
    </div>
  );
}

function DonationBox({ campaign: c }: { campaign: Campaign }) {
  const checkout = useStartCheckout();
  const [preset, setPreset] = useState<number | null>(500);
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ended = (daysLeft(c) ?? 1) <= 0;

  const amount = preset ?? (custom.trim() === '' ? NaN : Number(custom));
  const valid = Number.isInteger(amount) && amount >= MIN && amount <= MAX;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) {
      setError(`Enter a whole amount between ${rupees(MIN)} and ${rupees(MAX)}.`);
      return;
    }
    setError(null);
    checkout.mutate(
      { id: c.id, amount },
      {
        onSuccess: (res) => {
          let url: URL | null = null;
          try {
            url = new URL(res.data.checkoutUrl);
          } catch {
            url = null;
          }
          if (!url || url.protocol !== 'https:') {
            setError('The payment page could not be opened. No money has been taken.');
            return;
          }
          window.location.assign(url.toString());
        },
      },
    );
  };

  if (ended) {
    return <p className="mt-6 rounded-xl bg-bg p-4 text-sm font-semibold">This campaign has ended and is no longer accepting donations. Thank you to everyone who gave.</p>;
  }

  const serverError = checkout.isError ? (checkout.error instanceof Error ? checkout.error.message : 'We could not start the payment. No money has been taken.') : null;
  const message = error ?? serverError;

  return (
    <form onSubmit={submit} noValidate className="mt-6 border-t border-line pt-6">
      <fieldset>
        <legend className="font-sans text-base font-extrabold">Choose an amount</legend>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {PRESETS.map((p) => (
            <FilterChip
              key={p}
              selected={preset === p}
              onClick={() => {
                setPreset(p);
                setCustom('');
                setError(null);
                checkout.reset();
              }}
              className="justify-center"
            >
              {rupees(p)}
            </FilterChip>
          ))}
        </div>
        <label htmlFor="donation-custom" className="mt-4 block text-sm font-bold">
          Or enter your own amount
        </label>
        <div className="relative mt-1.5">
          <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-bold text-ink-muted" aria-hidden>
            ₹
          </span>
          <Input
            id="donation-custom"
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="Other amount"
            className="pl-8"
            value={custom}
            aria-invalid={Boolean(error)}
            aria-describedby={message ? 'donation-error' : 'donation-help'}
            onFocus={() => setPreset(null)}
            onChange={(e) => {
              setCustom(e.target.value.replace(/[^\d]/g, ''));
              setPreset(null);
              setError(null);
              checkout.reset();
            }}
          />
        </div>
      </fieldset>

      {message && (
        <p id="donation-error" role="alert" className="mt-4 flex gap-2 rounded-[var(--radius-input)] border-2 border-danger-ink bg-rose/40 p-3 text-sm font-semibold text-danger-ink">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {message}
        </p>
      )}

      <Button type="submit" size="lg" className="mt-5 w-full" loading={checkout.isPending} icon={<Heart className="size-5" aria-hidden />}>
        {valid ? `Donate ${rupees(amount)}` : 'Donate'}
      </Button>
      <p id="donation-help" className="mt-3 flex gap-2 text-xs text-ink-muted">
        <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Payments are processed by our payment partner. ResQLink never stores card details.
      </p>
      {c.org.verified && (
        <p className="mt-2 flex gap-2 text-xs text-ink-muted">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Funds go to {c.org.name}, verified by the ResQLink team.
        </p>
      )}
    </form>
  );
}
