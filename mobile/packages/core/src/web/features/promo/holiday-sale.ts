// Generated from frontend/src/features/promo/holiday-sale.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
/** The Christmas sale: a real promo code, applied automatically at CatoDrive checkout while it runs. */
export const HOLIDAY_SALE = {
  name: 'Christmas Sale',
  code: 'XMAS12',
  pct: 12,
  startsAt: '2026-12-13T00:00:00Z',
  // Dec 26, 11:59 PM Dallas time.
  endsAt: '2026-12-27T05:59:59Z',
  endsLabel: 'Dec 26',
  // Cars priced by hand for the season stay at their own price (Lincoln Nautilus).
  excludedVehicleIds: ['01a26c99-36c4-765e-9ac5-058231c0c8d7'] as readonly string[],
} as const;

export const holidaySaleActive = (now = Date.now()) => now >= Date.parse(HOLIDAY_SALE.startsAt) && now <= Date.parse(HOLIDAY_SALE.endsAt);

/** The sale is running and this car takes part in it. */
export const holidaySaleOn = (vehicleId: string, now = Date.now()) => holidaySaleActive(now) && !HOLIDAY_SALE.excludedVehicleIds.includes(vehicleId);

/** The daily price with the sale taken off, in minor units. */
export const holidaySalePrice = (amount: number) => Math.round((amount * (100 - HOLIDAY_SALE.pct)) / 100);

/** "2 days 4 h left", "5 h 12 min left" or "12 min left". */
export function holidaySaleTimeLeft(now = Date.now()): string {
  const mins = Math.max(0, Math.floor((Date.parse(HOLIDAY_SALE.endsAt) - now) / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return `${d} day${d === 1 ? '' : 's'} ${h} h left`;
  if (h > 0) return `${h} h ${m} min left`;
  return `${m} min left`;
}
