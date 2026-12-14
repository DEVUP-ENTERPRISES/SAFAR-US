'use client';

import { BadgePercent, PartyPopper } from 'lucide-react';
import { formatMoney } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';

type Money = { amount: number; currency: string };

const SPARKS = Array.from({ length: 14 }, (_, i) => {
  const angle = (i / 14) * Math.PI * 2;
  const dist = 70 + (i % 3) * 22;
  return { dx: `${Math.round(Math.cos(angle) * dist)}px`, dy: `${Math.round(Math.sin(angle) * dist * 0.6)}px`, delay: `${(i % 4) * 40}ms`, tone: i % 3 };
});

/** The moment a promo code lands: a ticket that pops in with a burst, the saving in big type, and the new total. */
export function PromoApplied({ code, saved, before, after, label }: { code: string; saved: Money; before?: Money; after?: Money; label?: string }) {
  return (
    <div key={code} role="status" aria-live="polite" className="relative isolate motion-safe:animate-promo-pop">
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 -z-10">
        {SPARKS.map((s, i) => (
          <span
            key={i}
            style={{ ['--dx' as string]: s.dx, ['--dy' as string]: s.dy, animationDelay: s.delay }}
            className={cn(
              'absolute h-2 w-2 rounded-full opacity-0 motion-safe:animate-promo-burst',
              s.tone === 0 ? 'bg-success' : s.tone === 1 ? 'bg-primary' : 'bg-warning',
            )}
          />
        ))}
      </div>

      <div className="relative overflow-hidden rounded-lg border-2 border-dashed border-success bg-success/10 px-4 py-3">
        <span aria-hidden className="absolute -left-2.5 top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border-2 border-dashed border-success bg-card" />
        <span aria-hidden className="absolute -right-2.5 top-1/2 h-5 w-5 -translate-y-1/2 rounded-full border-2 border-dashed border-success bg-card" />

        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-success px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-success-foreground">
            <BadgePercent className="h-3.5 w-3.5" aria-hidden /> {code}
          </span>
          <PartyPopper className="h-5 w-5 text-success" aria-hidden />
        </div>

        <p className="mt-2 text-sm font-semibold text-success">Code applied. You just saved</p>
        <p className="font-display text-3xl font-black tabular-nums text-success motion-safe:animate-promo-count">{formatMoney(saved)}</p>
        {label && <p className="text-xs text-muted-foreground">{label}</p>}

        {before && after && before.amount > after.amount && (
          <p className="mt-2 flex items-baseline gap-2 border-t border-dashed border-success/50 pt-2 text-sm">
            <span className="text-muted-foreground">New total</span>
            <span className="tabular-nums text-muted-foreground line-through">{formatMoney(before)}</span>
            <span className="ms-auto text-base font-bold tabular-nums text-foreground">{formatMoney(after)}</span>
          </p>
        )}
      </div>
    </div>
  );
}
