import { ConflictError, NotFoundError, ValidationError } from '../../../core/errors/app-error';
import { logger } from '../../../infrastructure/logging/logger';
import { storageGateway } from '../../../infrastructure/storage/storage.provider';
import { BookingModel, type BookingDoc } from '../../bookings/infrastructure/booking.model';
import { TERMINAL_STATUSES } from '../../bookings/domain/booking-status';
import { DocumentModel } from '../../documents/infrastructure/document.model';
import { notificationService } from '../../notifications/application/notification.service';
import { paymentService } from '../../payments/application/payment.service';
import { ledgerService } from '../../payments/application/ledger.service';
import { Account } from '../../payments/domain/ledger.accounts';
import { platformConfigService } from '../../platform-config/application/platform-config.service';

type Plan = { id: string; name: string; pricePerDay: { value: number } };
export type OwnInsurance = NonNullable<BookingDoc['ownInsurance']>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// The insurance fallback is only taken from a trip that is really happening.
const LIVE = ['paid', 'confirmed', 'in_progress', 'completed'];
const usd = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

/** What the guest agreed to pay for CatoDrive Insurance if their own card is not accepted. */
export function fallbackCharge(plan: Plan, days: number): { perDayCents: number; totalCents: number } {
  return { perDayCents: plan.pricePerDay.value, totalCents: plan.pricePerDay.value * days };
}

export const ownInsuranceService = {
  /** Checks the card the guest uploaded for this trip and returns what to record on the booking. */
  async prepare(userId: string, input: { documentId?: string; expiresOn?: string; endDay: string; nights: number }, plan: Plan): Promise<OwnInsurance> {
    if (!input.documentId) throw new ValidationError('Upload a photo of your insurance card.');
    if (!input.expiresOn || !DAY.test(input.expiresOn)) throw new ValidationError('Add the date your insurance policy ends.');
    if (input.expiresOn < input.endDay) throw new ValidationError('Your insurance ends before this trip does. Choose CatoDrive Insurance or upload a current card.');
    const doc = await DocumentModel.findOne({ _id: input.documentId, ownerId: userId, category: 'insurance', vehicleId: { $exists: false }, deletedAt: null }).select('_id').lean();
    if (!doc) throw new ValidationError('Upload a photo of your insurance card.');
    return { documentId: input.documentId, status: 'pending', expiresOn: input.expiresOn, planName: plan.name, ...fallbackCharge(plan, Math.max(1, input.nights)) };
  },

  /** A two-minute link to the guest's card, for staff checking it. */
  async cardUrl(bookingId: string): Promise<string> {
    const b = await BookingModel.findById(bookingId).select('ownInsurance').lean<BookingDoc>();
    if (!b?.ownInsurance) throw new NotFoundError('Insurance card');
    const doc = await DocumentModel.findById(b.ownInsurance.documentId).select('key url').lean<{ key?: string; url: string }>();
    if (!doc) throw new NotFoundError('Insurance card');
    return doc.key ? storageGateway.createDownloadUrl(doc.key) : doc.url;
  },

  /** Staff (or the deadline) accept or reject the card once; a rejection charges the CatoDrive Insurance the guest agreed to. */
  async review(reviewerId: string, bookingId: string, decision: 'approved' | 'rejected', reason?: string): Promise<OwnInsurance> {
    const why = reason?.trim();
    if (decision === 'rejected' && !why) throw new ValidationError('Say why the card can’t be accepted. The guest sees this.');
    const b = await BookingModel.findOneAndUpdate(
      { _id: bookingId, 'ownInsurance.status': 'pending' },
      { $set: { 'ownInsurance.status': decision, 'ownInsurance.reviewedBy': reviewerId, 'ownInsurance.reviewedAt': new Date(), ...(decision === 'rejected' ? { 'ownInsurance.reason': why, 'ownInsurance.charge': 'due' } : {}) } },
      { new: true },
    ).lean<BookingDoc>();
    if (!b?.ownInsurance) throw new ConflictError('This card was already checked, or the trip has no card to check.', 'ALREADY_REVIEWED');
    const own = b.ownInsurance;
    await DocumentModel.updateOne({ _id: own.documentId }, { $set: { verification: decision === 'approved' ? { status: 'verified', verifiedAt: new Date() } : { status: 'rejected', reason: why } } });
    const send = decision === 'approved'
      ? { title: 'Your insurance is accepted', body: 'We checked your insurance card. You’re covered by your own insurance on this trip, with no CatoDrive Insurance charge.' }
      : { title: 'Your insurance card wasn’t accepted', body: `${why} As you agreed at booking, CatoDrive Insurance is added to your trip: ${usd(own.perDayCents)}/day, ${usd(own.totalCents)} in total, charged to your card on file.` };
    await notificationService.send({ userId: b.guestId, priority: 'high', templateKey: `booking.own_insurance_${decision}`, ...send, deepLink: `/bookings/${b._id}`, data: { bookingId: b._id } }).catch((err: Error) => logger.warn({ bookingId, err: err.message }, 'own insurance notice failed'));
    if (decision === 'rejected') return (await this.settle(bookingId)) ?? own;
    return own;
  },

  /** Takes a due CatoDrive Insurance charge once the trip is live; a cancelled trip owes nothing. Safe to repeat. */
  async settle(bookingId: string): Promise<OwnInsurance | null> {
    const b = await BookingModel.findOne({ _id: bookingId, 'ownInsurance.charge': 'due' }).lean<BookingDoc>();
    if (!b?.ownInsurance) return null;
    if (TERMINAL_STATUSES.includes(b.status as never)) {
      await BookingModel.updateOne({ _id: bookingId, 'ownInsurance.charge': 'due' }, { $set: { 'ownInsurance.charge': 'waived' } });
      return { ...b.ownInsurance, charge: 'waived' };
    }
    if (!LIVE.includes(b.status)) return b.ownInsurance;
    const currency = b.priceBreakdown?.currency ?? 'USD';
    const key = `own_insurance_${bookingId}`;
    const ok = await paymentService.chargeGuest({ bookingId, guestId: b.guestId, amount: b.ownInsurance.totalCents, currency, idempotencyKey: `charge_${key}` }).catch(() => false);
    if (ok) {
      await ledgerService.post({
        txnId: `charge_${key}`,
        refType: 'insurance',
        refId: bookingId,
        currency,
        description: 'CatoDrive Insurance (own insurance not accepted)',
        legs: [
          { account: Account.gatewayClearing(), direction: 'credit', amount: b.ownInsurance.totalCents },
          { account: Account.platformRevenue(), direction: 'debit', amount: b.ownInsurance.totalCents },
        ],
      }).catch((err: Error) => logger.error({ bookingId, err: err.message }, 'own insurance charge not booked to ledger'));
    } else {
      logger.warn({ bookingId }, 'own insurance charge failed; staff collect it');
    }
    const charge = ok ? 'charged' : 'failed';
    const kept = await BookingModel.updateOne({ _id: bookingId, 'ownInsurance.charge': 'due' }, { $set: { 'ownInsurance.charge': charge, ...(ok ? { 'ownInsurance.chargedAt': new Date() } : {}) } });
    // Staff accepted the card while this charge was in flight: give it straight back.
    if (ok && kept.modifiedCount === 0) {
      const back = await this.refund(bookingId, b.ownInsurance.totalCents, currency).then(() => true, (err: Error) => { logger.error({ bookingId, err: err.message }, 'own insurance late charge not refunded; refund it by hand'); return false; });
      await BookingModel.updateOne({ _id: bookingId }, { $set: back ? { 'ownInsurance.charge': 'refunded', 'ownInsurance.refundedAt': new Date() } : { 'ownInsurance.charge': 'charged', 'ownInsurance.chargedAt': new Date() } });
      return { ...b.ownInsurance, charge: back ? 'refunded' : 'charged' };
    }
    return { ...b.ownInsurance, charge };
  },

  async refund(bookingId: string, amount: number, currency: string): Promise<void> {
    const key = `own_insurance_${bookingId}`;
    await paymentService.refundCharge(bookingId, key, 'card', amount);
    await ledgerService.post({
      txnId: `refund_${key}`,
      refType: 'insurance',
      refId: bookingId,
      currency,
      description: 'CatoDrive Insurance refunded (own insurance accepted)',
      legs: [
        { account: Account.gatewayClearing(), direction: 'debit', amount },
        { account: Account.platformRevenue(), direction: 'credit', amount },
      ],
    }).catch((err: Error) => logger.error({ bookingId, err: err.message }, 'own insurance refund not booked to ledger'));
  },

  /** Staff accept a card after it was rejected (often by the deadline); any CatoDrive Insurance already taken goes back to the guest. */
  async reinstate(reviewerId: string, bookingId: string): Promise<OwnInsurance> {
    const before = await BookingModel.findOne({ _id: bookingId, 'ownInsurance.status': 'rejected' }).select('guestId ownInsurance priceBreakdown').lean<BookingDoc>();
    if (!before?.ownInsurance) throw new ConflictError('Only a rejected card can be accepted again.', 'NOT_REJECTED');
    const was = before.ownInsurance.charge;
    const refunding = was === 'charged';
    const next = refunding ? 'refunded' : 'waived';
    const b = await BookingModel.findOneAndUpdate(
      { _id: bookingId, 'ownInsurance.status': 'rejected', 'ownInsurance.charge': was ?? { $exists: false } },
      { $set: { 'ownInsurance.status': 'approved', 'ownInsurance.reviewedBy': reviewerId, 'ownInsurance.reviewedAt': new Date(), 'ownInsurance.charge': next, ...(refunding ? { 'ownInsurance.refundedAt': new Date() } : {}) }, $unset: { 'ownInsurance.reason': 1 } },
      { new: true },
    ).lean<BookingDoc>();
    if (!b?.ownInsurance) throw new ConflictError('This card changed while you were looking. Refresh and try again.', 'ALREADY_REVIEWED');
    const own = b.ownInsurance;
    if (refunding) {
      try {
        await this.refund(bookingId, own.totalCents, b.priceBreakdown?.currency ?? 'USD');
      } catch (err) {
        logger.error({ bookingId, err: (err as Error).message }, 'own insurance refund failed; card left rejected');
        await BookingModel.updateOne({ _id: bookingId, 'ownInsurance.status': 'approved' }, { $set: { 'ownInsurance.status': 'rejected', 'ownInsurance.charge': 'charged', 'ownInsurance.reason': before.ownInsurance.reason }, $unset: { 'ownInsurance.refundedAt': 1 } });
        throw new ConflictError('The refund didn’t go through, so the card is still rejected. Try again in a minute.', 'REFUND_FAILED');
      }
    }
    await DocumentModel.updateOne({ _id: own.documentId }, { $set: { verification: { status: 'verified', verifiedAt: new Date() } } });
    const body = refunding
      ? `We took another look at your insurance card and accepted it. You’re covered by your own insurance on this trip, and the ${usd(own.totalCents)} CatoDrive Insurance charge is refunded to your card. Refunds usually show in 5 to 10 business days.`
      : 'We took another look at your insurance card and accepted it. You’re covered by your own insurance on this trip, with no CatoDrive Insurance charge.';
    await notificationService.send({ userId: b.guestId, priority: 'high', templateKey: 'booking.own_insurance_approved', title: 'Your insurance is accepted', body, deepLink: `/bookings/${b._id}`, data: { bookingId: b._id } }).catch((err: Error) => logger.warn({ bookingId, err: err.message }, 'own insurance notice failed'));
    return own;
  },

  /** The deadline: cards nobody accepted in time are charged as agreed, and charges waiting for a confirmed trip are taken. */
  async sweep(now = new Date()): Promise<number> {
    const { reviewHours } = (await platformConfigService.get()).insurance.catodrivePlan;
    const late = await BookingModel.find({ 'ownInsurance.status': 'pending', createdAt: { $lt: new Date(now.getTime() - reviewHours * 3_600_000) }, status: { $nin: TERMINAL_STATUSES } }).select('_id').limit(100).lean();
    let n = 0;
    for (const { _id } of late) {
      await this.review('system', String(_id), 'rejected', `We couldn’t confirm your insurance within ${reviewHours} hours of booking.`).then(() => n++).catch((err: Error) => logger.warn({ bookingId: _id, err: err.message }, 'own insurance deadline failed'));
    }
    const due = await BookingModel.find({ 'ownInsurance.charge': 'due' }).select('_id').limit(100).lean();
    for (const { _id } of due) await this.settle(String(_id)).catch(() => undefined);
    return n;
  },
};
