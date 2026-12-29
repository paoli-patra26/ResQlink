import { ExternalLink } from 'lucide-react';
import { PageHeader } from '@/components/ui/Card';

/** Real Bengaluru charities, each linked to its own donation page (pages checked 2026-12-29). */
const CHARITIES = [
  { name: 'CUPA', about: 'Runs a trauma and rescue centre, a small animal hospital and adoption centres in Bengaluru.', url: 'https://cupabangalore.org/donate/', tone: 'bg-peach' },
  { name: 'Charlie’s Animal Rescue Centre (CARE)', about: 'Rescues, treats and rehabilitates injured animals, and finds homes for them.', url: 'https://www.charlies-care.com/donate', tone: 'bg-pistachio' },
  { name: 'Let’s Live Together', about: 'Helps puppies find foster and adoptive homes.', url: 'https://letslivetogether.org/donate/', tone: 'bg-powder' },
];

export function GiveDirectly() {
  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Support"
        title={
          <>
            Fuel the next <em className="italic-accent">rescue</em>
          </>
        }
        lead="Give straight to a Bengaluru animal charity, on its own website."
      />
      <ul className="grid gap-6 md:grid-cols-3">
        {CHARITIES.map((c) => (
          <li key={c.url} className={`flex flex-col rounded-[var(--radius-card)] border-2 border-ink p-6 ${c.tone}`}>
            <h2 className="text-2xl font-semibold">{c.name}</h2>
            <p className="mt-2 mb-6">{c.about}</p>
            <a
              href={c.url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-auto inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-ink px-5 font-bold text-bg"
            >
              Donate<span className="sr-only"> to {c.name} (opens in a new tab)</span>
              <ExternalLink className="size-4" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-ink-muted">These charities are independent and not partners of ResQLink. ResQLink never collects or handles donations.</p>
    </div>
  );
}
