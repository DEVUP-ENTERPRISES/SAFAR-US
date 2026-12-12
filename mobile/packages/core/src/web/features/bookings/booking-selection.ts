// Generated from frontend/src/features/bookings/booking-selection.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
import type { DeliveryMode, QuoteInput } from './types';

/** Everything a guest picks on the car page before booking. Dates are local "YYYY-MM-DDTHH:mm". */
export interface BookingChoices {
  start: string;
  end: string;
  addOnCodes: string[];
  protectionPlan: string;
  payWithWallet: boolean;
  payOther: boolean;
  deliveryMode: DeliveryMode | '';
  deliveryLocationId: string;
  deliveryAddress: string;
  flightNumber: string;
  terminal: string;
  arrivesAt: string;
  /** The promo code that has been applied (not just typed). */
  appliedCoupon: string;
}

export const EMPTY_CHOICES: BookingChoices = {
  start: '',
  end: '',
  addOnCodes: [],
  protectionPlan: 'basic',
  payWithWallet: false,
  payOther: false,
  deliveryMode: '',
  deliveryLocationId: '',
  deliveryAddress: '',
  flightNumber: '',
  terminal: '',
  arrivesAt: '',
  appliedCoupon: '',
};

/** A local date-time as an ISO instant. */
export const localToIso = (local: string): string => new Date(local).toISOString();

/** Delivery needs an address, and an airport delivery a flight number, before a trip can be priced. */
export function deliveryReady(c: Pick<BookingChoices, 'deliveryMode' | 'deliveryAddress' | 'flightNumber'>): boolean {
  return !c.deliveryMode || (c.deliveryAddress.trim().length > 2 && (c.deliveryMode !== 'airport' || c.flightNumber.trim().length >= 3));
}

/** Dates picked and delivery complete: the quote can be asked for. */
export const canQuote = (c: BookingChoices) => !!(c.start && c.end && deliveryReady(c));

const span = (h: number) => (h >= 24 && h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hour${h === 1 ? '' : 's'}`);
const pad = (n: number) => String(n).padStart(2, '0');
const toLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** A trip outside the car's length limits, with the nearest return time that fits; null when the dates are fine. */
export function tripLengthIssue(start: string, end: string, minHours?: number, maxHours?: number): { message: string; fixEnd: string; fixLabel: string } | null {
  if (!start || !end) return null;
  const s = new Date(start).getTime();
  const hours = (new Date(end).getTime() - s) / 3_600_000;
  if (!(hours > 0)) return null;
  const limit = maxHours && hours > maxHours ? maxHours : minHours && hours < minHours ? minHours : null;
  if (!limit) return null;
  const fix = new Date(s + limit * 3_600_000);
  const fixLabel = `Return ${fix.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`;
  const message = limit === maxHours ? `This car can be booked for up to ${span(limit)} at a time.` : `This car needs at least ${span(limit)} per trip.`;
  return { message, fixEnd: toLocal(fix), fixLabel };
}

/** The next length discount the guest is a few days short of, from the car's real weekly and monthly rates. */
export function discountNudge(days: number | undefined, weeklyBps?: number, monthlyBps?: number): { addDays: number; pct: number; kind: 'weekly' | 'monthly' } | null {
  if (!days) return null;
  if (monthlyBps && days >= 21 && days < 28) return { addDays: 28 - days, pct: Math.round(monthlyBps / 100), kind: 'monthly' };
  if (weeklyBps && days >= 4 && days < 7) return { addDays: 7 - days, pct: Math.round(weeklyBps / 100), kind: 'weekly' };
  return null;
}

/** A local date-time moved by whole days. */
export const addDaysLocal = (local: string, n: number) => toLocal(new Date(new Date(local).getTime() + n * 86_400_000));

/** Whole days between two local date-times, at least one. */
export function tripDays(start: string, end: string): number | undefined {
  return start && end ? Math.max(1, Math.ceil((new Date(end).getTime() - new Date(start).getTime()) / 86_400_000)) : undefined;
}

/** The quote and booking request for these choices; the wallet only applies to Instant Book. */
export function bookingInput(vehicleId: string, c: BookingChoices, ctx: { instantBook: boolean; termsVersion?: string; ownInsuranceConfirmed?: boolean }): QuoteInput {
  return {
    vehicleId,
    start: localToIso(c.start),
    end: localToIso(c.end),
    couponCode: c.appliedCoupon.trim() || undefined,
    addOnCodes: c.addOnCodes,
    protectionPlan: c.protectionPlan,
    useWallet: c.payWithWallet && ctx.instantBook,
    payWith: c.payOther ? ('other' as const) : undefined,
    acceptedTermsVersion: ctx.termsVersion,
    ...(ctx.ownInsuranceConfirmed ? { ownInsuranceConfirmed: true } : {}),
    delivery:
      c.deliveryMode && c.deliveryAddress.trim()
        ? {
            mode: c.deliveryMode,
            locationId: c.deliveryLocationId || undefined,
            address: c.deliveryAddress.trim(),
            ...(c.deliveryMode === 'airport'
              ? {
                  flightNumber: c.flightNumber.trim().toUpperCase() || undefined,
                  terminal: c.terminal.trim() || undefined,
                  arrivesAt: c.arrivesAt ? new Date(c.arrivesAt).toISOString() : undefined,
                }
              : {}),
          }
        : undefined,
  };
}

/** When free cancellation ends for a trip starting at `start`, or null once it has passed. */
export function freeCancellationUntil(start: string, fullBeforeHours: number | undefined): Date | null {
  if (!start || fullBeforeHours === undefined) return null;
  const deadline = new Date(new Date(start).getTime() - fullBeforeHours * 3_600_000);
  return deadline.getTime() > Date.now() ? deadline : null;
}
