import { BookingModel, type BookingDoc } from '../infrastructure/booking.model';
import { notificationService } from '../../notifications/application/notification.service';
import { notifyHouseFleet } from '../../notifications/application/notify-house-fleet';
import { userRepository } from '../../users/infrastructure/user.repository';
import { ROLES } from '../../../shared/constants/rbac';
import { logger } from '../../../infrastructure/logging/logger';

const LIVE = ['paid', 'confirmed', 'in_progress'];
const LEAD_MS = 3 * 3_600_000;

const when = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d);

type Trip = Pick<BookingDoc, '_id' | 'code' | 'period' | 'delivery' | 'status'>;

async function alert(templateKey: string, title: string, body: string, bookingId: string): Promise<void> {
  try {
    const staff = await userRepository.findByAnyRole([ROLES.OPS, ROLES.SUPER_ADMIN]);
    await Promise.all(staff.map((u) => notificationService.send({ userId: u._id, templateKey, title, body, data: { bookingId }, priority: 'high' }).catch(() => undefined)));
  } catch (err) {
    logger.warn({ err, templateKey }, 'delivery alert failed');
  }
  await notifyHouseFleet({ templateKey, title, body, path: `/bookings/${bookingId}`, data: { bookingId } });
}

export function deliveryPlan(b: Trip): string {
  const d = b.delivery!;
  const back = d.returnAddress && d.returnAddress !== d.address ? d.returnAddress : 'the same address';
  return `Drop off ${when(new Date(b.period.start))} at ${d.address}. Pick up ${when(new Date(b.period.end))} from ${back}.` +
    (d.addressUnchecked ? ' The map could not place this address: call the guest to confirm it.' : '');
}

export const deliveryAlertsService = {
  /** A delivery trip was booked: the team gets the whole job at once. */
  async onConfirmed(bookingId: string): Promise<void> {
    const b = await BookingModel.findById(bookingId).select('code period delivery status').lean<Trip>();
    if (!b?.delivery?.address) return;
    await alert('booking.delivery_booked', `Delivery booked: ${b.code}`, deliveryPlan(b), b._id);
  },

  /** Job: about 3 hours before each leg, remind the team once. */
  async sweep(now = new Date()): Promise<number> {
    const soon = new Date(now.getTime() + LEAD_MS);
    let n = 0;
    const drops = await BookingModel.find({ status: { $in: LIVE }, 'delivery.address': { $exists: true }, 'delivery.dropAlertAt': { $exists: false }, 'period.start': { $gte: now, $lte: soon } })
      .select('code period delivery status').limit(50).lean<Trip[]>();
    for (const b of drops) {
      const claimed = await BookingModel.updateOne({ _id: b._id, 'delivery.dropAlertAt': { $exists: false } }, { $set: { 'delivery.dropAlertAt': now } });
      if (!claimed.modifiedCount) continue;
      await alert('booking.delivery_drop_soon', `Drop off ${b.code} at ${when(new Date(b.period.start))}`, `Take the car to ${b.delivery!.address}.${b.delivery!.addressUnchecked ? ' Confirm the address with the guest first.' : ''}`, b._id);
      n += 1;
    }
    const collects = await BookingModel.find({ status: { $in: LIVE }, 'delivery.returnAddress': { $exists: true }, 'delivery.collectAlertAt': { $exists: false }, 'period.end': { $gte: now, $lte: soon } })
      .select('code period delivery status').limit(50).lean<Trip[]>();
    for (const b of collects) {
      const claimed = await BookingModel.updateOne({ _id: b._id, 'delivery.collectAlertAt': { $exists: false } }, { $set: { 'delivery.collectAlertAt': now } });
      if (!claimed.modifiedCount) continue;
      await alert('booking.delivery_collect_soon', `Pick up ${b.code} at ${when(new Date(b.period.end))}`, `Collect the car from ${b.delivery!.returnAddress} after the trip ends.`, b._id);
      n += 1;
    }
    return n;
  },
};
