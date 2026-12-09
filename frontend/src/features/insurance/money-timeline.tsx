import { cn } from '@/lib/utils/cn';

export { moneyStatus, moneySummary, type MoneyEntryView } from './money-entry';
import { moneyStatus, usd, type MoneyEntryView } from './money-entry';

const TONE = { muted: 'text-muted-foreground', success: 'text-success', warning: 'text-warning', destructive: 'text-destructive' };
const giveBack = (k: MoneyEntryView['kind']) => k === 'refund' || k === 'deposit_release';

/** Every charge, scheduled charge, deposit, refund and payout on a booking, newest first. */
export function MoneyTimeline({ entries, currency = 'USD', className }: { entries: MoneyEntryView[]; currency?: string; className?: string }) {
  if (!entries.length) return <p className={cn('text-sm text-muted-foreground', className)}>No payments recorded yet. They appear here once Wheelbase takes the first payment.</p>;
  return (
    <ul className={cn('divide-y divide-border rounded-md border border-border text-sm', className)}>
      {entries.map((e) => {
        const s = moneyStatus(e, currency);
        return (
          <li key={`${e.kind}-${e.id}`} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="block font-medium">{e.label}</span>
              <span className={cn('block text-xs', TONE[s.tone])}>{s.text}{e.card ? <span className="text-muted-foreground"> · {e.card}</span> : null}</span>
            </span>
            <span className={cn('shrink-0 tabular-nums font-medium', giveBack(e.kind) && 'text-success', e.scheduled && 'text-muted-foreground')}>
              {giveBack(e.kind) ? '↩ ' : ''}{usd(e.amountCents, currency)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
