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
    await BookingModel.updateOne({ _id: bookingId }, { $set: { 'ownInsurance.charge': charge, ...(ok ? { 'ownInsurance.chargedAt': new Date() } : {}) } });
    return { ...b.ownInsurance, charge };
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
