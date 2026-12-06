import { ConflictError, NotFoundError } from '../../../core/errors/app-error';
import { logger } from '../../../infrastructure/logging/logger';
import { HostModel } from '../../hosts/infrastructure/host.model';
import { notificationService } from '../../notifications/application/notification.service';
import { WheelbaseReservationModel, type ClaimStatus, type WheelbaseReservationDoc } from '../infrastructure/wheelbase-reservation.model';

// Wheelbase's insurer wants a claim filed within 48 hours of the trip ending; the host is reminded with a day to go.
const FILE_WITHIN_MS = 48 * 3_600_000;
const REMIND_BEFORE_MS = 24 * 3_600_000;

export async function tellHost(hostId: string | undefined, title: string, body: string, reservationId: string, templateKey = 'host.wheelbase_claim'): Promise<void> {
  if (!hostId) return;
  const host = await HostModel.findById(hostId).select('userId').lean<{ userId?: string }>();
  if (!host?.userId) return;
  await notificationService
    .send({ userId: host.userId, templateKey, title, body, data: { reservationId }, priority: 'high', deepLink: '/host/trips' })
    .catch((err: Error) => logger.warn({ err: err.message, templateKey }, 'wheelbase host notice failed'));
}

// An extended trip ends when the car comes back at the end of its last extension.
async function returnedAt(r: Pick<WheelbaseReservationDoc, 'period' | 'extension'>): Promise<Date> {
  const ext = r.extension;
  if (ext?.status !== 'done') return new Date(r.period.end);
  const later = ext.bookingId ? (await WheelbaseReservationModel.findById(ext.bookingId).select('period').lean<Pick<WheelbaseReservationDoc, 'period'>>())?.period.end : ext.end;
  return new Date(Math.max(new Date(r.period.end).getTime(), later ? new Date(later).getTime() : 0));
}

const deadlineText = (d: Date) => d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }) + ' Central';

/** Damage claims on Wheelbase trips, recorded by the host whose car it is. */
export const wheelbaseClaimService = {
  /** The host records damage on one of their own trips; the clock runs 48 hours from the trip's end. */
  async report(hostId: string, reservationId: string, userId: string, description: string, now = new Date()) {
    const r = await WheelbaseReservationModel.findOne({ _id: reservationId, hostId }).lean<WheelbaseReservationDoc>();
    if (!r) throw new NotFoundError('Booking');
    if (r.state !== 'active' && r.state !== 'completed') throw new ConflictError('Damage can only be reported on a trip that went ahead.', 'NOT_A_TRIP');
    if (r.claim?.status && r.claim.status !== 'closed') throw new ConflictError('This trip already has an open claim.', 'CLAIM_OPEN');
    // Wheelbase counts from the trip's end, so reporting late never buys more time.
    const deadline = new Date((await returnedAt(r)).getTime() + FILE_WITHIN_MS);
    const claim = { status: 'reported' as const, description, reportedAt: now, reportedBy: userId, deadline, history: [{ status: 'reported' as const, at: now, by: userId, note: description }] };
    await WheelbaseReservationModel.updateOne({ _id: reservationId }, { $set: { claim } });
    await tellHost(hostId, 'Damage reported: file the claim in Wheelbase', `Booking #${reservationId}. File the insurance claim in the Wheelbase dashboard by ${deadlineText(deadline)}, with the pickup and return photos.`, reservationId);
    return claim;
  },

  /** The host moves the claim along and records the Wheelbase claim number once filed. */
  async update(hostId: string, reservationId: string, userId: string, patch: { status?: ClaimStatus; wheelbaseClaimNumber?: string; note?: string }, now = new Date()) {
    const r = await WheelbaseReservationModel.findOne({ _id: reservationId, hostId }).lean<WheelbaseReservationDoc>();
    if (!r?.claim?.status) throw new NotFoundError('Claim');
    const status = patch.status ?? r.claim.status;
    if (status === 'filed' && !(patch.wheelbaseClaimNumber ?? r.claim.wheelbaseClaimNumber)) {
      throw new ConflictError('Add the claim number Wheelbase gave you when you filed it.', 'CLAIM_NUMBER_REQUIRED');
    }
    const $set: Record<string, unknown> = { 'claim.status': status };
    if (patch.wheelbaseClaimNumber) $set['claim.wheelbaseClaimNumber'] = patch.wheelbaseClaimNumber;
    await WheelbaseReservationModel.updateOne(
      { _id: reservationId },
      { $set, $push: { 'claim.history': { status, at: now, by: userId, ...(patch.note ? { note: patch.note } : {}) } } },
    );
    return { status, wheelbaseClaimNumber: patch.wheelbaseClaimNumber ?? r.claim.wheelbaseClaimNumber };
  },

  /** Claims still not filed with a day or less to go get one reminder to the host; run with every Wheelbase read. */
  async remindDue(now = new Date()): Promise<number> {
    const due = await WheelbaseReservationModel.find({
      'claim.status': 'reported',
      'claim.remindedAt': { $exists: false },
      'claim.deadline': { $lte: new Date(now.getTime() + REMIND_BEFORE_MS) },
    })
      .select('_id hostId claim.deadline')
      .limit(200)
      .lean<Pick<WheelbaseReservationDoc, '_id' | 'hostId' | 'claim'>[]>();
    for (const r of due) {
      const deadline = new Date(r.claim!.deadline);
      const late = deadline.getTime() <= now.getTime();
      await tellHost(r.hostId, late ? 'Claim deadline passed' : 'Claim due within 24 hours', `Booking #${r._id}: ${late ? 'the 48-hour window to file in Wheelbase has passed; file it now and tell Wheelbase why it is late' : `file the claim in Wheelbase by ${deadlineText(deadline)}`}.`, r._id);
      await WheelbaseReservationModel.updateOne({ _id: r._id }, { $set: { 'claim.remindedAt': now } });
    }
    return due.length;
  },
};
