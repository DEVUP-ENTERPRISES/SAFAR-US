import { BookingModel, type BookingDoc, type ChargeRequest } from '../infrastructure/booking.model';
import { incidentalsService, type IncidentalConfig, type IncidentalType } from './incidentals.service';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { paymentGateway } from '../../payments/infrastructure/gateway.provider';
import { PaymentModel } from '../../payments/infrastructure/payment.model';
import { ledgerService } from '../../payments/application/ledger.service';
import { Account } from '../../payments/domain/ledger.accounts';
import { notificationService } from '../../notifications/application/notification.service';
import { notifyHouseFleet } from '../../notifications/application/notify-house-fleet';
import { UserModel } from '../../users/infrastructure/user.model';
import { userRepository } from '../../users/infrastructure/user.repository';
import { ROLES } from '../../../shared/constants/rbac';
import { auditService } from '../../audit/application/audit.service';
import { emit } from '../../../shared/events/event-bus';
import { EVENTS } from '../../../core/events/event-names';
import { ConflictError, NotFoundError } from '../../../core/errors/app-error';
import { logger } from '../../../infrastructure/logging/logger';
import { webLink } from '../../../shared/http/site-links';
import { uuid } from '../../../shared/utils/uuid';

export const CHARGE_REQUEST_KIND = 'booking_charge_request';

export interface ChargeRequestInput {
  type: IncidentalType;
  title: string;
  amount: number;
  note: string;
  evidenceUrl?: string;
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const chicago = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d);

async function alertStaff(templateKey: string, title: string, body: string, bookingId: string): Promise<void> {
  try {
    const staff = await userRepository.findByAnyRole([ROLES.SUPPORT, ROLES.OPS, ROLES.SUPER_ADMIN]);
    await Promise.all(staff.map((u) => notificationService.send({ userId: u._id, templateKey, title, body, data: { bookingId }, priority: 'high' }).catch(() => undefined)));
  } catch (err) {
    logger.warn({ err, templateKey }, 'charge request staff alert failed');
  }
  await notifyHouseFleet({ templateKey, title, body, path: `/bookings/${bookingId}`, data: { bookingId } });
}

export class ChargeRequestService {
  /** Sends the guest a payment link for a post-trip cost; the same rules as a direct charge apply. */
  async request(bookingId: string, input: ChargeRequestInput, byUserId: string): Promise<ChargeRequest> {
    const booking = await BookingModel.findOne({ _id: bookingId }).lean<BookingDoc>();
    if (!booking) throw new NotFoundError('Booking');
    const cfg = (await platformConfigService.get()).incidentals as IncidentalConfig & { payLinkHours?: number };
    const open = (booking.chargeRequests ?? []).filter((r) => ['open', 'charging'].includes(r.status));
    const existing = [...(booking.incidentals ?? []), ...open.map((r) => ({ type: r.type, amount: r.amount, status: 'charged' }))];
    await incidentalsService.assertChargeable(booking, [{ ...input, amount: Math.round(input.amount) }], byUserId, cfg, existing);

    const id = uuid();
    const at = new Date();
    const dueAt = new Date(at.getTime() + (cfg.payLinkHours ?? 12) * 3_600_000);
    const session = await this.createLink(booking, id, input.title, Math.round(input.amount), `chgreq_${id}`);
    const req: ChargeRequest = {
      _id: id, type: input.type, title: input.title, amount: Math.round(input.amount), note: input.note.trim(),
      ...(input.evidenceUrl ? { evidenceUrl: input.evidenceUrl } : {}),
      status: 'open', dueAt, sessionId: session.sessionId, url: session.url, at, by: byUserId,
    };
    await BookingModel.updateOne({ _id: bookingId }, { $push: { chargeRequests: req } });

    await auditService.record({
      actorId: byUserId, actorRoles: ['staff'], action: 'charge_request.created', resourceType: 'booking', resourceId: bookingId,
      after: { requestId: id, type: input.type, amount: req.amount, dueAt }, status: 200,
    }).catch(() => undefined);

    await this.notifyDue(booking, req, session.url, cfg.disputeWindowHours ?? 72);
    logger.info({ bookingId, requestId: id, amount: req.amount }, 'charge request sent');
    return req;
  }

  /** A request whose deadline charge failed gets a fresh link and deadline; paying it settles the same request, never a second one. */
  async resend(bookingId: string, requestId: string, byUserId: string): Promise<ChargeRequest> {
    const booking = await BookingModel.findOne({ _id: bookingId }).lean<BookingDoc>();
    const req = booking?.chargeRequests?.find((r) => r._id === requestId);
    if (!booking || !req) throw new NotFoundError('Payment request');
    if (req.status !== 'failed') throw new ConflictError(`Only an unpaid request whose charge failed can be sent again; this one is ${req.status}.`, 'CHARGE_REQUEST_NOT_FAILED');
    const cfg = (await platformConfigService.get()).incidentals as IncidentalConfig & { payLinkHours?: number };
    const dueAt = new Date(Date.now() + (cfg.payLinkHours ?? 12) * 3_600_000);
    const session = await this.createLink(booking, requestId, req.title, req.amount, `chgreq_${requestId}_${Date.now()}`);
    const reopened = await BookingModel.updateOne(
      { _id: bookingId, chargeRequests: { $elemMatch: { _id: requestId, status: 'failed' } } },
      { $set: { 'chargeRequests.$.status': 'open', 'chargeRequests.$.dueAt': dueAt, 'chargeRequests.$.sessionId': session.sessionId, 'chargeRequests.$.url': session.url }, $unset: { 'chargeRequests.$.settledAt': '' } },
    );
    if (!reopened.modifiedCount) {
      await paymentGateway.expireCheckout(session.sessionId).catch(() => undefined);
      throw new ConflictError('This payment request changed; reload and try again.', 'CHARGE_REQUEST_CLOSED');
    }
    await auditService.record({
      actorId: byUserId, actorRoles: ['staff'], action: 'charge_request.resent', resourceType: 'booking', resourceId: bookingId,
      after: { requestId, amount: req.amount, dueAt }, status: 200,
    }).catch(() => undefined);
    const fresh = { ...req, status: 'open' as const, dueAt, sessionId: session.sessionId, url: session.url };
    await this.notifyDue(booking, fresh, session.url, cfg.disputeWindowHours ?? 72);
    logger.info({ bookingId, requestId, amount: req.amount }, 'charge request sent again');
    return fresh;
  }

  private async createLink(booking: BookingDoc, requestId: string, title: string, amount: number, idempotencyKey: string) {
    const guest = await UserModel.findById(booking.guestId).select('email').lean<{ email?: string }>();
    const tripUrl = webLink(`/bookings/${booking._id}`);
    return paymentGateway.createCheckout({
      lines: [{ name: `${title} (trip ${booking.code})`, amountCents: amount }],
      currency: booking.priceBreakdown.currency,
      description: `CatoDrive trip ${booking.code}: ${title}`,
      customerEmail: guest?.email,
      successUrl: `${tripUrl}?charge=paid`,
      cancelUrl: tripUrl,
      idempotencyKey,
      metadata: { kind: CHARGE_REQUEST_KIND, bookingId: booking._id, requestId },
    });
  }

  private async notifyDue(booking: BookingDoc, req: ChargeRequest, payUrl: string, disputeWindowHours: number): Promise<void> {
    const bookingId = booking._id;
    const due = chicago(req.dueAt);
    const facts = [
      { label: 'Trip', value: booking.code },
      { label: 'Charge', value: req.title },
      { label: 'Amount', value: money(req.amount) },
      { label: 'Details', value: req.note },
      { label: 'Pay by', value: due },
    ];
    const body = `${req.title} from your trip ${booking.code}: ${money(req.amount)}. Please pay by ${due}. ` +
      'If it is not paid by then, we will charge the card on your account or your security deposit. ' +
      `If you think this is wrong, reply to this email or open the trip within ${disputeWindowHours} hours.`;
    await notificationService.send({
      userId: booking.guestId, channel: 'email', priority: 'critical', templateKey: 'booking.charge_request',
      title: `Payment due for trip ${booking.code}: ${money(req.amount)}`, body, deepLink: payUrl,
      actionLabel: `Pay ${money(req.amount)}`, facts, data: { bookingId, requestId: req._id },
    }).catch((err) => logger.warn({ err, bookingId }, 'charge request email failed'));
    await notificationService.send({
      userId: booking.guestId, channel: 'push', priority: 'critical', templateKey: 'booking.charge_request',
      title: `Payment due: ${money(req.amount)}`, body: `${req.title} from trip ${booking.code}. Pay by ${due}.`,
      deepLink: `/bookings/${bookingId}`, data: { bookingId, requestId: req._id },
    }).catch(() => undefined);
    await alertStaff('booking.charge_request', 'Payment link sent to guest',
      `Trip ${booking.code}: ${req.title} ${money(req.amount)} sent to the guest, due ${due}. Card or deposit is charged if unpaid.`, bookingId);
  }

  /** From the Stripe webhook or the sweep: the guest paid on the link. Recorded once. */
  async onCheckoutCompleted(sessionId: string): Promise<void> {
    const state = await paymentGateway.retrieveCheckout(sessionId);
    if (state.metadata.kind !== CHARGE_REQUEST_KIND || !state.paid) return;
    const { bookingId, requestId } = state.metadata;
    if (!bookingId || !requestId) return;
    const now = new Date();
    const booking = await BookingModel.findOneAndUpdate(
      { _id: bookingId, chargeRequests: { $elemMatch: { _id: requestId, status: { $in: ['open', 'charging'] } } } },
      { $set: { 'chargeRequests.$.status': 'paid', 'chargeRequests.$.collectedVia': 'link', 'chargeRequests.$.settledAt': now } },
      { new: true },
    ).lean<BookingDoc>();
    if (!booking) return;
    const req = (booking.chargeRequests ?? []).find((r) => r._id === requestId)!;
    const currency = booking.priceBreakdown.currency;

    // Stored as the card charge for this item so a dispute refund finds it like any other.
    await PaymentModel.updateOne(
      { idempotencyKey: `charge_${requestId}` },
      { $setOnInsert: { bookingId, userId: booking.guestId, type: 'charge', intentId: state.intentId, amount: state.amountTotal, currency, capturedAmount: state.amountTotal, status: 'succeeded', idempotencyKey: `charge_${requestId}` } },
      { upsert: true },
    );
    await ledgerService.post({
      txnId: `charge_${requestId}`, refType: 'incidental', refId: bookingId, currency, description: `Incidental: ${req.type} (payment link)`,
      legs: [
        { account: Account.gatewayClearing(), direction: 'credit', amount: req.amount },
        { account: Account.hostPayable(booking.hostId), direction: 'debit', amount: req.amount },
      ],
    });
    await this.recordIncidental(bookingId, req, 'card');
    emit(EVENTS.BOOKING_CHARGE_COLLECTED, bookingId, { bookingId, hostId: booking.hostId, amount: req.amount, currency, key: requestId });

    await notificationService.send({
      userId: booking.guestId, priority: 'normal', templateKey: 'booking.charge_request_paid',
      title: 'Payment received', body: `Thanks, we received ${money(req.amount)} for ${req.title} (trip ${booking.code}).`,
      deepLink: `/bookings/${bookingId}`, data: { bookingId, requestId },
    }).catch(() => undefined);
    await alertStaff('booking.charge_request_paid', 'Guest paid the payment link', `Trip ${booking.code}: ${req.title} ${money(req.amount)} paid by the guest.`, bookingId);
    logger.info({ bookingId, requestId }, 'charge request paid by link');
  }

  /** Staff withdraw a request before it is paid; the link stops working. */
  async cancel(bookingId: string, requestId: string, byUserId: string, reason: string): Promise<void> {
    const booking = await BookingModel.findOne({ _id: bookingId }).lean<BookingDoc>();
    const req = booking?.chargeRequests?.find((r) => r._id === requestId);
    if (!booking || !req) throw new NotFoundError('Payment request');
    if (req.status !== 'open') throw new ConflictError(`This payment request is already ${req.status}.`, 'CHARGE_REQUEST_CLOSED');
    if (req.sessionId && !(await this.closeLink(req.sessionId))) {
      await this.onCheckoutCompleted(req.sessionId);
      throw new ConflictError('The guest has already paid this request.', 'CHARGE_REQUEST_PAID');
    }
    const done = await BookingModel.updateOne(
      { _id: bookingId, chargeRequests: { $elemMatch: { _id: requestId, status: 'open' } } },
      { $set: { 'chargeRequests.$.status': 'cancelled', 'chargeRequests.$.settledAt': new Date() } },
    );
    if (!done.modifiedCount) throw new ConflictError('This payment request changed; reload and try again.', 'CHARGE_REQUEST_CLOSED');
    await auditService.record({
      actorId: byUserId, actorRoles: ['staff'], action: 'charge_request.cancelled', resourceType: 'booking', resourceId: bookingId,
      reason, after: { requestId, amount: req.amount }, status: 200,
    }).catch(() => undefined);
    await notificationService.send({
      userId: booking.guestId, priority: 'high', templateKey: 'booking.charge_request_cancelled',
      title: 'Payment request withdrawn', body: `You no longer need to pay ${money(req.amount)} for ${req.title} (trip ${booking.code}).`,
      deepLink: `/bookings/${bookingId}`, data: { bookingId, requestId },
    }).catch(() => undefined);
  }

  /** Job: links past their deadline are closed, then the card on file or the deposit is charged. */
  async sweep(now = new Date()): Promise<number> {
    const due = await BookingModel.find(
      { chargeRequests: { $elemMatch: { status: 'open', dueAt: { $lte: now } } } },
    ).select('_id code guestId hostId priceBreakdown chargeRequests').limit(50).lean<BookingDoc[]>();
    let n = 0;
    for (const b of due) {
      for (const r of (b.chargeRequests ?? []).filter((x) => x.status === 'open' && x.dueAt <= now)) {
        try {
          if (await this.settleOverdue(b, r)) n += 1;
        } catch (err) {
          logger.error({ err, bookingId: b._id, requestId: r._id }, 'charge request settle failed');
        }
      }
    }
    return n;
  }

  private async settleOverdue(b: BookingDoc, r: ChargeRequest): Promise<boolean> {
    if (r.sessionId && !(await this.closeLink(r.sessionId))) {
      await this.onCheckoutCompleted(r.sessionId);
      return false;
    }
    const claimed = await BookingModel.updateOne(
      { _id: b._id, chargeRequests: { $elemMatch: { _id: r._id, status: 'open' } } },
      { $set: { 'chargeRequests.$.status': 'charging' } },
    );
    if (!claimed.modifiedCount) return false;
    const via = await incidentalsService.collect(b, r.amount, b.priceBreakdown.currency, r._id, `Incidental: ${r.type}`);
    await BookingModel.updateOne(
      { _id: b._id, 'chargeRequests._id': r._id },
      { $set: { 'chargeRequests.$.status': via ? 'charged' : 'failed', ...(via ? { 'chargeRequests.$.collectedVia': via } : {}), 'chargeRequests.$.settledAt': new Date() } },
    );
    await this.recordIncidental(b._id, r, via ?? undefined);
    if (via) {
      await notificationService.send({
        userId: b.guestId, priority: 'high', templateKey: 'booking.charge_request_charged',
        title: `We charged ${money(r.amount)}`, body: `${r.title} (trip ${b.code}) was not paid by the deadline, so we charged your ${via === 'card' ? 'card on file' : 'security deposit'}.`,
        deepLink: `/bookings/${b._id}`, data: { bookingId: b._id, requestId: r._id },
      }).catch(() => undefined);
      await alertStaff('booking.charge_request_charged', 'Unpaid link charged automatically', `Trip ${b.code}: ${r.title} ${money(r.amount)} charged to the guest's ${via}.`, b._id);
    } else {
      await alertStaff('booking.charge_request_failed', 'Payment link unpaid and charge failed', `Trip ${b.code}: ${r.title} ${money(r.amount)} is unpaid and the card and deposit could not be charged. Follow up with the guest.`, b._id);
    }
    return !!via;
  }

  /** True when the link is closed and can no longer be paid; false when it was already paid. */
  private async closeLink(sessionId: string): Promise<boolean> {
    await paymentGateway.expireCheckout(sessionId).catch(() => undefined);
    const state = await paymentGateway.retrieveCheckout(sessionId);
    if (state.status === 'open') throw new Error('payment link could not be closed');
    return !state.paid;
  }

  private async recordIncidental(bookingId: string, r: ChargeRequest, via?: 'card' | 'deposit'): Promise<void> {
    // A resent request already has its uncollected line; paying it marks that line collected instead of adding a second.
    if (via) {
      await BookingModel.updateOne(
        { _id: bookingId, incidentals: { $elemMatch: { _id: r._id, collectedVia: { $exists: false } } } },
        { $set: { 'incidentals.$.collectedVia': via } },
      );
    }
    await BookingModel.updateOne(
      { _id: bookingId, 'incidentals._id': { $ne: r._id } },
      { $push: { incidentals: { _id: r._id, type: r.type, amount: r.amount, note: `${r.title}: ${r.note}`, evidenceUrl: r.evidenceUrl, status: 'charged', ...(via ? { collectedVia: via } : {}), at: new Date(), by: r.by } } },
    );
  }
}

export const chargeRequestService = new ChargeRequestService();
