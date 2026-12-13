// Generated from frontend/src/features/promo/market-price.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
// The server only sends marketDaily while it is above the car's price, within its cap and recently checked.

export const MARKET_LABEL = 'Dallas-area price';
/** Beside the crossed-out area price, so it reads as a comparison, never as our old price. */
export const MARKET_SHORT = 'Dallas-area';

type Priced = { marketDaily?: number; pricing: { dailyPrice: number } };

/** What a guest saves per day against the area price, or null when there is nothing honest to show. */
export function marketPerDay(v: Priced): { market: number; perDay: number; pct: number } | null {
  const market = v.marketDaily;
  const own = v.pricing.dailyPrice;
  if (!market || !own || market <= own) return null;
  return { market, perDay: market - own, pct: Math.round(((market - own) / market) * 100) };
}

/** What this trip saves against renting at the area price for the same days; tripCents is the rental after discounts. */
export function marketTripSaving(v: Priced, days: number, tripCents: number): number | null {
  if (!v.marketDaily || days < 1) return null;
  const saving = v.marketDaily * days - tripCents;
  return saving > 0 ? saving : null;
}

/** The booking box's big saving: against the Dallas-area price when the car has one, else the trip's own discounts. */
export function tripSavingHeadline(v: Priced, days: number, baseCents: number, discountCents: number): { amount: number; pct: number; vsMarket: boolean } | null {
  const vsMarket = marketTripSaving(v, days, baseCents - discountCents);
  if (vsMarket && v.marketDaily) return { amount: vsMarket, pct: Math.round((vsMarket / (v.marketDaily * days)) * 100), vsMarket: true };
  if (discountCents > 0) return { amount: discountCents, pct: Math.round((discountCents / Math.max(1, baseCents)) * 100), vsMarket: false };
  return null;
}
