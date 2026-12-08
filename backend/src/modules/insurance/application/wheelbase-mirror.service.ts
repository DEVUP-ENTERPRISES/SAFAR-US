import { BookingModel } from '../../bookings/infrastructure/booking.model';
import { newBookingCode } from '../../bookings/domain/booking-code';
import { availabilityService } from '../../availability/application/availability.service';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { timezoneForState, zonedMidnight } from '../../../shared/utils/us-timezone';
import { uuid } from '../../../shared/utils/uuid';
import { logger } from '../../../infrastructure/logging/logger';
import type { VehicleDoc } from '../../vehicles/infrastructure/vehicle.model';
import type { Money, WbLineItem, WbQuote, WbTotals } from '../infrastructure/wheelbase-api.client';
import { WheelbaseReservationModel, type WheelbaseReservationDoc } from '../infrastructure/wheelbase-reservation.model';

const DEFAULT_TZ = 'America/Chicago';
const DEFAULT_MINUTES = 10 * 60;
const draft = (status?: string) => /draft/i.test(status ?? '');
const cents = (m?: Money | null) => (m && Number.isFinite(m.value) ? Math.round(m.value) : 0);

// Wheelbase sends "10:00", "10:00:00" or "10:00 AM"; anything else falls back to 10:00.
export function minutesOf(t?: { value?: string; display?: string } | string | null): number {
  const raw = (typeof t === 'string' ? t : t?.value || t?.display || '').trim();
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(raw);
  if (!m) return DEFAULT_MINUTES;
  let h = Number(m[1]) % 24;
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
  return h * 60 + Number(m[2]);
}

/** Pickup and return instants for Wheelbase's trip days, at the listing's check-in and check-out times in the car's zone. */
export function tripPeriod(startDay: string, endDay: string, state: string | undefined, quote: WbQuote | null): { start: Date; end: Date } {
  const tz = timezoneForState(state) ?? DEFAULT_TZ;
  const at = (day: string, minutes: number) => new Date(zonedMidnight(day, tz).getTime() + minutes * 60_000);
  return { start: at(startDay, minutesOf(quote?.trip_details?.check_in_time)), end: at(endDay, minutesOf(quote?.trip_details?.check_out_time)) };
}

const ADD_ONS = new Set(['prep_fee', 'mileage', 'generator', 'fuel', 'add_on', 'other']);

/** CatoDrive's price breakdown from what Wheelbase charges; Wheelbase's own fee and protection are not the car's earnings. */
export function breakdownFrom(priced: { currency?: string; line_items?: WbLineItem[]; totals?: WbTotals } | null, days: number) {
  const currency = (priced?.currency ?? 'USD').toUpperCase();
  const money = (amount: number) => ({ amount, currency });
  const lines = priced?.line_items ?? [];
  const sum = (match: (type: string) => boolean) => lines.filter((l) => match(l.type)).reduce((s, l) => s + cents(l.amount), 0);
  const base = sum((t) => t === 'rental');
  const delivery = sum((t) => t === 'delivery');
  const addOns = sum((t) => ADD_ONS.has(t));
  const protection = sum((t) => t === 'service');
  const discount = cents(priced?.totals?.discount);
  return {
    days,
    base: money(base),
    cleaningFee: money(0),
    discount: money(discount),
    addOnsTotal: money(addOns),
    delivery: money(delivery),
    protection: money(protection),
    subtotal: money(cents(priced?.totals?.subtotal)),
    commission: money(0),
    tax: money(cents(priced?.totals?.tax_total)),
    hostEarnings: money(Math.max(0, base + delivery + addOns - discount)),
    total: money(cents(priced?.totals?.total)),
    currency,
    commissionBps: 0,
    commissionSource: 'wheelbase',
  };
}

/** Keeps the CatoDrive booking behind each Wheelbase booking in step, so every trip feature, email and screen works the same. */
export const wheelbaseMirrorService = {
  /** Opens the CatoDrive booking for a Wheelbase booking the guest is about to pay for; it stays quiet until checkout completes. */
  async open(input: {
    reservationId: string;
    guestId: string;
    car: Pick<VehicleDoc, '_id' | 'hostId' | 'listing'>;
    startDay: string;
    endDay: string;
    quote: WbQuote | null;
    /** The booking Wheelbase created: its totals are what the guest is charged. */
    priced: { line_items?: WbLineItem[]; totals?: WbTotals };
    holdId: string;
    period: { start: Date; end: Date };
    terms: { version: string; acceptedAt: Date; ip?: string };
    insurance?: Record<string, unknown>;
  }): Promise<string> {
    const now = new Date();
    const { booking } = await platformConfigService.get();
    const id = uuid();
    const days = Math.max(1, Math.round((Date.parse(`${input.endDay}T12:00:00Z`) - Date.parse(`${input.startDay}T12:00:00Z`)) / 86_400_000));
    await BookingModel.create({
      _id: id,
      code: newBookingCode(),
      guestId: input.guestId,
      hostId: input.car.hostId,
      vehicleId: input.car._id,
      period: input.period,
      priceBreakdown: breakdownFrom({ currency: input.quote?.currency, line_items: input.priced.line_items?.length ? input.priced.line_items : input.quote?.line_items, totals: input.priced.totals ?? input.quote?.totals }, days),
      cancellationPolicy: input.car.listing?.cancellationPolicy ?? 'moderate',
      terms: input.terms,
      insurance: input.insurance,
      status: 'pending_payment',
      statusHistory: [{ from: null, to: 'pending_payment', at: now, by: input.guestId, reason: 'Checkout opened on Wheelbase' }],
      holdId: input.holdId,
      instantBook: true,
      paymentProvider: 'wheelbase',
      wheelbaseReservationId: input.reservationId,
    });
    // The car is held while the guest pays; the payment window then lets it go and the Wheelbase checkout is closed.
    await availabilityService.extendHold(input.holdId, new Date(now.getTime() + booking.paymentPendingMinutes * 60_000));
    return id;
  },

  /** Brings the CatoDrive booking to where Wheelbase's booking now stands. Safe to call on every read. */
  async onReservation(r: Pick<WheelbaseReservationDoc, '_id' | 'bookingId' | 'state' | 'status' | 'instantTriedAt' | 'money'>): Promise<void> {
    if (!r.bookingId) return;
    const { bookingService } = await import('../../bookings/application/booking.service');
    const b = await BookingModel.findById(r.bookingId).select('status').lean<{ status: string }>();
    if (!b) return;

    if (r.state === 'active') {
      if (await bookingService.settleExternal(r.bookingId, 'paid', 'Paid on Wheelbase checkout')) return;
      // Still open but the days could not be held: someone else took them after the hold lapsed, so the trip closes here and the event cancels it in Wheelbase.
      if (b.status === 'pending_payment' || b.status === 'pending_approval') {
        logger.warn({ reservationId: r._id, bookingId: r.bookingId }, 'wheelbase trip paid but its dates are taken on CatoDrive; closing it');
        await bookingService.settleExternal(r.bookingId, b.status === 'pending_payment' ? 'expired' : 'declined', 'The dates were taken before payment arrived');
        return;
      }
      // Paid in Wheelbase after CatoDrive let the trip go (the hold lapsed or the dates were taken): give the money back.
      if (['expired', 'cancelled_system', 'declined', 'cancelled_guest', 'cancelled_host', 'cancelled'].includes(b.status)) {
        logger.warn({ reservationId: r._id, bookingId: r.bookingId, status: b.status }, 'wheelbase trip paid after the CatoDrive booking closed; cancelling it in Wheelbase');
        const { wheelbaseBookingService } = await import('./wheelbase-booking.service');
        await wheelbaseBookingService.act(r._id, 'cancel', 'The dates were no longer available').catch((err: Error) => logger.error({ reservationId: r._id, err: err.message }, 'CRITICAL: paid Wheelbase trip could not be cancelled; refund it in Wheelbase'));
      }
      return;
    }
    if (r.state === 'pending') {
      const { insurance } = await platformConfigService.get();
      // Submitted and not confirmed by instant approval: it waits for the host's answer like any request.
      if (!draft(r.status) && (!insurance.instantBook || r.instantTriedAt)) await bookingService.settleExternal(r.bookingId, 'pending_approval', 'Waiting for the host');
      return;
    }
    if (r.state === 'completed') {
      // Wheelbase runs the handover, so its return is what ends the trip here and starts reviews and trip history.
      if (b.status === 'pending_payment' || b.status === 'pending_approval') await bookingService.settleExternal(r.bookingId, 'paid', 'Paid on Wheelbase checkout');
      const now = await BookingModel.findById(r.bookingId).select('status paymentProvider tripId').lean<{ status: string; paymentProvider?: string; tripId?: string }>();
      // A trip handed over in asset-ioc is ended there, with the host's readings and return photos.
      if (now?.paymentProvider !== 'wheelbase' || now.tripId) return;
      if (now.status === 'paid') await bookingService.markInProgress(r.bookingId);
      if (now.status === 'paid' || now.status === 'in_progress') await bookingService.markCompleted(r.bookingId);
      return;
    }
    if (r.state === 'cancelled') {
      const to = b.status === 'pending_payment' ? 'expired' : b.status === 'pending_approval' ? 'declined' : 'cancelled_system';
      await bookingService.settleExternal(r.bookingId, to, 'Closed in Wheelbase', r.money?.refundedCents ?? 0);
    }
  },

  /** An extension Wheelbase confirmed moves the CatoDrive return too, so late-return checks and the trip page use the real date. */
  async moveEnd(reservationId: string, newEnd: Date): Promise<boolean> {
    const b = await BookingModel.findOne({ wheelbaseReservationId: reservationId }).select('_id guestId hostId vehicleId period status').lean<{ _id: string; guestId: string; hostId: string; vehicleId: string; period: { start: Date; end: Date }; status: string }>();
    if (!b || !['paid', 'confirmed', 'in_progress'].includes(b.status)) return false;
    const end = new Date(b.period.end);
    const days = Math.round((Date.parse(newEnd.toISOString().slice(0, 10)) - Date.parse(end.toISOString().slice(0, 10))) / 86_400_000);
    if (days <= 0) return false;
    const to = new Date(end.getTime() + days * 86_400_000);
    try {
      const holdId = await availabilityService.placeHold(b.vehicleId, end, to);
      await availabilityService.confirmHold(holdId, b._id);
    } catch (err) {
      logger.warn({ bookingId: b._id, err: (err as Error).message }, 'extension days already taken on the CatoDrive calendar; Wheelbase holds them');
    }
    await BookingModel.updateOne({ _id: b._id }, { $set: { 'period.end': to }, $unset: { returnSoonSentAt: 1, returnRemindersSent: 1 } });
    const { emit } = await import('../../../shared/events/event-bus');
    const { EVENTS } = await import('../../../core/events/event-names');
    emit(EVENTS.BOOKING_EXTENDED, b._id, { bookingId: b._id, guestId: b.guestId, hostId: b.hostId, newEnd: to, days });
    return true;
  },

  /** A CatoDrive cancellation, decline or expiry closes the Wheelbase booking too; already closed ones are left alone. */
  async closeInWheelbase(bookingId: string, reason: string): Promise<void> {
    const b = await BookingModel.findById(bookingId).select('paymentProvider wheelbaseReservationId').lean<{ paymentProvider?: string; wheelbaseReservationId?: string }>();
    if (b?.paymentProvider !== 'wheelbase' || !b.wheelbaseReservationId) return;
    const r = await WheelbaseReservationModel.findById(b.wheelbaseReservationId).select('state').lean<{ state: string }>();
    if (!r || r.state === 'cancelled' || r.state === 'completed') return;
    const { wheelbaseBookingService } = await import('./wheelbase-booking.service');
    await wheelbaseBookingService.act(b.wheelbaseReservationId, 'cancel', reason);
  },
};
