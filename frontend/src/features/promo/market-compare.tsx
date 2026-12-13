import { TrendingDown } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { formatMoney } from '@/lib/utils/format';
import { MARKET_LABEL, marketPerDay, marketTripSaving } from './market-price';

type Priced = { marketDaily?: number; pricing: { dailyPrice: number; currency: string } };

/** The car's price against what similar cars rent for nearby: a line on cards, a panel on the car page, a total at checkout. */
export function MarketCompare({ v, variant, days, tripCents, className }: { v: Priced; variant: 'card' | 'page' | 'trip'; days?: number; tripCents?: number; className?: string }) {
  const m = marketPerDay(v);
  if (!m) return null;
  const money = (amount: number) => formatMoney({ amount, currency: v.pricing.currency });

  if (variant === 'card') {
    return (
      <p className={cn('text-xs text-muted-foreground', className)}>
        {MARKET_LABEL} ~{money(m.market)} · <span className="font-semibold text-success">save {money(m.perDay)}/day</span>
      </p>
    );
  }

  if (variant === 'trip') {
    const saving = days && tripCents !== undefined ? marketTripSaving(v, days, tripCents) : null;
    if (!saving) return null;
    return (
      <p className={cn('flex items-center gap-1.5 rounded-lg bg-success/10 px-2.5 py-1.5 text-label font-semibold text-success', className)}>
        <TrendingDown className="h-4 w-4 shrink-0" aria-hidden />
        <span className="tabular-nums">You save {money(saving)} vs the {MARKET_LABEL.toLowerCase()} for {days} {days === 1 ? 'day' : 'days'}</span>
      </p>
    );
  }

  return (
    <div className={cn('rounded-lg border border-success/30 bg-success/10 p-4', className)}>
      <p className="flex items-baseline gap-2">
        <span className="font-display text-xl font-extrabold text-success tabular-nums">Save {money(m.perDay)}/day</span>
        <span className="rounded-full bg-success px-2 py-0.5 text-xs font-bold text-success-foreground tabular-nums">{m.pct}% below</span>
      </p>
      <p className="mt-1 text-sm text-foreground">
        <span className="font-semibold tabular-nums">{money(v.pricing.dailyPrice)}/day</span> here. Similar cars in the Dallas area rent for about{' '}
        <span className="font-semibold tabular-nums">{money(m.market)}/day</span>.
      </p>
    </div>
  );
}
