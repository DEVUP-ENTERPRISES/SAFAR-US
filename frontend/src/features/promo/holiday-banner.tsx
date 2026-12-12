'use client';

import { useEffect, useState } from 'react';
import { Gift, Snowflake } from 'lucide-react';
import { HOLIDAY_SALE, holidaySaleActive, holidaySaleTimeLeft } from './holiday-sale';

/** Site-wide Christmas sale strip with a live countdown; renders nothing outside the sale dates. */
export function HolidayBanner() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (now === null || !holidaySaleActive(now)) return null;
  return (
    <div role="status" className="relative mb-6 overflow-hidden rounded-lg border border-destructive/30 bg-gradient-to-r from-destructive/15 via-card to-success/15 p-3 sm:p-4">
      <Snowflake aria-hidden className="pointer-events-none absolute -right-2 -top-3 h-16 w-16 rotate-12 text-success/20" />
      <Snowflake aria-hidden className="pointer-events-none absolute bottom-[-18px] left-1/3 h-12 w-12 text-destructive/15" />
      <div className="relative flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground">
          <Gift className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display text-base font-bold">🎄 {HOLIDAY_SALE.name}: {HOLIDAY_SALE.pct}% off</p>
          <p className="text-sm text-muted-foreground">
            Taken off automatically at CatoDrive checkout (code <span className="font-semibold text-foreground">{HOLIDAY_SALE.code}</span>). Ends {HOLIDAY_SALE.endsLabel}.
          </p>
        </div>
        <span className="rounded-full bg-success px-3 py-1 text-xs font-bold tabular-nums text-success-foreground">{holidaySaleTimeLeft(now)}</span>
      </div>
    </div>
  );
}
