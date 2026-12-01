import type { Tone } from '@/config/status';
import type { Campaign } from '@/types/domain';

/** Whole days until the campaign ends; null when there is no end date. */
export function daysLeft(c: Campaign, now = Date.now()): number | null {
  if (!c.endsAt) return null;
  return Math.ceil((new Date(c.endsAt).getTime() - now) / 86_400_000);
}

export function daysLeftLabel(c: Campaign) {
  const d = daysLeft(c);
  if (d === null) return 'Ongoing';
  if (d <= 0) return 'Ended';
  return d === 1 ? '1 day left' : `${d} days left`;
}

export const pctRaised = (c: Campaign) => (c.targetAmount > 0 ? Math.min(100, Math.round((c.raisedAmount / c.targetAmount) * 100)) : 0);

const CAUSE_TONES: Tone[] = ['peach', 'info', 'ok', 'warn', 'danger'];
export function causeTone(cause: string): Tone {
  const known: Record<string, Tone> = { medical: 'danger', shelter: 'peach', community: 'ok', equipment: 'info', food: 'warn' };
  return known[cause.toLowerCase()] ?? CAUSE_TONES[[...cause].reduce((n, ch) => n + ch.charCodeAt(0), 0) % CAUSE_TONES.length];
}
