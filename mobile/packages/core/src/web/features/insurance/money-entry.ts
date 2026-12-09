// Generated from frontend/src/features/insurance/money-entry.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
export interface MoneyEntryView {
  id: number;
  kind: 'charge' | 'refund' | 'deposit_hold' | 'deposit_release' | 'payout' | 'other';
  type: string;
  label: string;
  status: string;
  scheduled: boolean;
  amountCents: number;
  refundedCents?: number;
  dueAt?: string;
  at?: string;
  expectedAt?: string;
  card?: string;
}

export const usd = (cents: number, currency = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
const day = (d?: string) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const failed = (s: string) => /fail|declin|error|void/i.test(s);
const done = (s: string) => /complete|succeed|settled|paid|deposited|released/i.test(s);

/** What happened to one entry, or what will, in plain words. */
export function moneyStatus(e: MoneyEntryView, currency = 'USD'): { text: string; tone: 'muted' | 'success' | 'warning' | 'destructive' } {
  if (failed(e.status)) return { text: `Failed${e.at ? ` ${day(e.at)}` : ''}`, tone: 'destructive' };
  switch (e.kind) {
    case 'deposit_hold':
      if (e.scheduled) return { text: `Will be held ${day(e.dueAt)}`.trim(), tone: 'warning' };
      return e.refundedCents ? { text: `Held, then ${usd(e.refundedCents, currency)} released`, tone: 'success' } : { text: `Held${e.at ? ` ${day(e.at)}` : ''}`, tone: 'muted' };
    case 'deposit_release':
      return { text: `Released to the card${e.at ? ` ${day(e.at)}` : ''}`, tone: 'success' };
    case 'refund':
      return done(e.status) && !e.scheduled ? { text: `Refunded${e.at ? ` ${day(e.at)}` : ''}`, tone: 'success' } : { text: 'Refund on its way', tone: 'warning' };
    case 'payout':
      return e.at ? { text: `Paid to the bank ${day(e.at)}`, tone: 'success' } : { text: e.expectedAt ? `Expected in the bank ${day(e.expectedAt)}` : 'Being paid out', tone: 'warning' };
    default:
      if (e.scheduled) return { text: `Will be charged ${day(e.dueAt)}`.trim(), tone: 'warning' };
      return { text: `Charged${e.at ? ` ${day(e.at)}` : ''}${e.refundedCents ? ` · ${usd(e.refundedCents, currency)} refunded` : ''}`, tone: e.refundedCents ? 'success' : 'muted' };
  }
}

/** One line for lists: what is still to be charged, refunded and released. */
export function moneySummary(entries: MoneyEntryView[] | undefined, currency = 'USD'): string {
  if (!entries?.length) return '';
  const later = entries.filter((e) => e.scheduled && e.kind === 'charge');
  const refunded = entries.filter((e) => e.kind === 'charge').reduce((s, e) => s + (e.refundedCents ?? 0), 0) + entries.filter((e) => e.kind === 'refund' && done(e.status)).reduce((s, e) => s + e.amountCents, 0);
  const released = entries.filter((e) => e.kind === 'deposit_release').reduce((s, e) => s + e.amountCents, 0);
  const next = later.map((e) => e.dueAt).filter(Boolean).sort()[0];
  return [
    later.length ? `${usd(later.reduce((s, e) => s + e.amountCents, 0), currency)} still to be charged${next ? ` on ${day(next)}` : ''}` : '',
    refunded ? `${usd(refunded, currency)} refunded` : '',
    released ? `${usd(released, currency)} deposit released` : '',
  ].filter(Boolean).join(' · ');
}
