import { BookingModel, type BookingDoc } from '../../bookings/infrastructure/booking.model';
import { ReviewModel } from '../infrastructure/review.model';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { notificationService } from '../../notifications/application/notification.service';
import { ConflictError } from '../../../core/errors/app-error';
import { logger } from '../../../infrastructure/logging/logger';

type Done = Pick<BookingDoc, '_id' | 'code' | 'guestId' | 'period' | 'statusHistory'> & { reviewNudges?: number };

const doneAt = (b: Done) => new Date([...(b.statusHistory ?? [])].reverse().find((h) => h.to === 'completed')?.at ?? b.period.end);

/** The guest's most recent completed trip still open for review that they have not rated. */
export async function pendingGuestReview(guestId: string, now = new Date()): Promise<{ bookingId: string; code: string } | null> {
  const { reviews } = await platformConfigService.get();
  const since = new Date(now.getTime() - (reviews?.blindWindowDays ?? 14) * 86_400_000);
  const trips = await BookingModel.find({ guestId, status: 'completed', 'period.end': { $gte: new Date(since.getTime() - 7 * 86_400_000) } })
    .select('code guestId period statusHistory').sort({ 'period.end': -1 }).limit(10).lean<Done[]>();
  const open = trips.filter((b) => doneAt(b) >= since);
  if (!open.length) return null;
  const rated = new Set((await ReviewModel.find({ bookingId: { $in: open.map((b) => b._id) }, direction: 'guest_to_host' }).select('bookingId').lean<{ bookingId: string }[]>()).map((r) => r.bookingId));
  const first = open.find((b) => !rated.has(b._id));
  return first ? { bookingId: first._id, code: first.code } : null;
}

/** Booking another car waits for a rating of the last trip, when the admin setting asks for it. */
export async function assertReviewedLastTrip(guestId: string): Promise<void> {
  const { reviews } = await platformConfigService.get();
  if (reviews?.requiredBeforeNextBooking === false) return;
  const pending = await pendingGuestReview(guestId);
  if (pending) {
    throw new ConflictError(`Please rate your last trip (${pending.code}) before booking another car. It takes a few seconds.`, 'REVIEW_REQUIRED');
  }
}

/** Job: remind guests to rate a finished trip, about 1 day and 3 days after it ends. */
export async function nudgeGuestReviews(now = new Date()): Promise<number> {
  const { reviews } = await platformConfigService.get();
  const since = new Date(now.getTime() - (reviews?.blindWindowDays ?? 14) * 86_400_000);
  const trips = await BookingModel.find({ status: 'completed', 'period.end': { $gte: since, $lte: new Date(now.getTime() - 86_400_000) }, reviewNudges: { $not: { $gte: 2 } } })
    .select('code guestId period statusHistory reviewNudges').limit(100).lean<Done[]>();
  if (!trips.length) return 0;
  const rated = new Set((await ReviewModel.find({ bookingId: { $in: trips.map((b) => b._id) }, direction: 'guest_to_host' }).select('bookingId').lean<{ bookingId: string }[]>()).map((r) => r.bookingId));
  let n = 0;
  for (const b of trips) {
    if (rated.has(b._id)) continue;
    const hours = (now.getTime() - doneAt(b).getTime()) / 3_600_000;
    const due = hours >= 72 ? 2 : hours >= 24 ? 1 : 0;
    const sent = b.reviewNudges ?? 0;
    if (due <= sent) continue;
    const claimed = await BookingModel.updateOne({ _id: b._id, reviewNudges: b.reviewNudges ?? { $exists: false } }, { $set: { reviewNudges: due } });
    if (!claimed.modifiedCount) continue;
    await notificationService.send({
      userId: b.guestId, priority: 'high', templateKey: 'review.reminder', deepLink: `/bookings/${b._id}`, actionLabel: 'Rate your trip',
      title: due === 2 ? 'Last reminder: rate your trip' : 'How was your trip?',
      body: `Please rate trip ${b.code}. It takes a few seconds, and you’ll need it to book your next car.`,
      data: { bookingId: b._id },
    }).catch((err) => logger.warn({ err, bookingId: b._id }, 'review reminder failed'));
    n += 1;
  }
  return n;
}
