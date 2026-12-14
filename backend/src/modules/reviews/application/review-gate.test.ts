const sent: { userId: string; title: string }[] = [];
jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async (n: { userId: string; title: string }) => { sent.push(n); }) } }));

import { assertReviewedLastTrip, nudgeGuestReviews, pendingGuestReview } from './review-gate';
import { BookingModel } from '../../bookings/infrastructure/booking.model';
import { ReviewModel } from '../infrastructure/review.model';
import { connectTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

const H = 3_600_000;
const done = (id: string, guestId: string, endedHoursAgo: number) => BookingModel.collection.insertOne({
  _id: id, code: `CATODRIVE-${id}`, guestId, hostId: 'h', vehicleId: 'v', status: 'completed',
  period: { start: new Date(Date.now() - (endedHoursAgo + 48) * H), end: new Date(Date.now() - endedHoursAgo * H) },
  statusHistory: [{ from: 'in_progress', to: 'completed', at: new Date(Date.now() - endedHoursAgo * H), by: 'system' }],
} as never);

describe('rate your last trip', () => {
  beforeEach(async () => { sent.length = 0; await BookingModel.deleteMany({}); await ReviewModel.deleteMany({}); });

  it('blocks the next booking until the last trip is rated', async () => {
    await done('T1', 'g1', 30);
    await expect(assertReviewedLastTrip('g1')).rejects.toMatchObject({ code: 'REVIEW_REQUIRED' });
    await ReviewModel.collection.insertOne({ _id: 'r1', bookingId: 'T1', direction: 'guest_to_host', authorId: 'g1', subjectId: 'h', rating: 5, comment: 'Great', status: 'pending', deletedAt: null } as never);
    await expect(assertReviewedLastTrip('g1')).resolves.toBeUndefined();
  });

  it('a trip past the review window no longer blocks, since it can no longer be rated', async () => {
    await done('OLD', 'g2', 20 * 24);
    expect(await pendingGuestReview('g2')).toBeNull();
  });

  it('reminds at 1 day and 3 days, once each', async () => {
    await done('N1', 'g3', 30);
    expect(await nudgeGuestReviews()).toBe(1);
    expect(await nudgeGuestReviews()).toBe(0);
    await BookingModel.updateOne({ _id: 'N1' }, { $set: { 'period.end': new Date(Date.now() - 80 * H), 'statusHistory.0.at': new Date(Date.now() - 80 * H) } });
    expect(await nudgeGuestReviews()).toBe(1);
    expect(sent[1].title).toBe('Last reminder: rate your trip');
    expect(await nudgeGuestReviews()).toBe(0);
  });
});
