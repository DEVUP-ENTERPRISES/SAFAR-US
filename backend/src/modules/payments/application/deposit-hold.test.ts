const cancel = jest.fn(async () => undefined);
jest.mock('../infrastructure/gateway.provider', () => ({
  paymentGateway: { createIntent: jest.fn(), retrieveIntent: jest.fn(), cancel: (...a: unknown[]) => cancel(...(a as [])) },
}));
jest.mock('../../tolls/application/toll.service', () => ({ tollService: { bill: jest.fn(async () => undefined) } }));

import { depositService } from './deposit.service';
import { PaymentModel } from '../infrastructure/payment.model';
import { BookingModel } from '../../bookings/infrastructure/booking.model';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  cancel.mockClear();
});

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const seed = async (endedDaysAgo: number) => {
  await BookingModel.collection.insertOne({ _id: 'b1' as never, status: 'completed', period: { start: daysAgo(endedDaysAgo + 2), end: daysAgo(endedDaysAgo) } });
  await PaymentModel.collection.insertOne({ _id: 'p1' as never, bookingId: 'b1', userId: 'g1', type: 'deposit', intentId: 'pi_1', amount: 30000, currency: 'USD', status: 'authorized', deletedAt: null });
};
const status = async () => (await PaymentModel.findById('p1').lean())!;

describe('deposit release after the trip', () => {
  it('releases on its own once 3 days have passed', async () => {
    await seed(4);
    expect(await depositService.releaseDue()).toBe(1);
    expect((await status()).status).toBe('cancelled');
    expect(cancel).toHaveBeenCalledWith('pi_1');
  });

  it('waits while the 3 days are still running', async () => {
    await seed(2);
    expect(await depositService.releaseDue()).toBe(0);
    expect((await status()).status).toBe('authorized');
  });

  it('a host stop keeps the deposit held past the window, and resuming lets it go', async () => {
    await seed(4);
    await depositService.holdRelease('b1', 'host1', 'host', 'New scratch on the rear bumper');
    expect(await depositService.releaseDue()).toBe(0);
    const held = await status();
    expect(held.status).toBe('authorized');
    expect(held.releaseHold).toMatchObject({ by: 'host1', role: 'host', reason: 'New scratch on the rear bumper' });

    await depositService.resumeRelease('b1', 'admin1');
    expect(await depositService.releaseDue()).toBe(1);
    expect((await status()).status).toBe('cancelled');
  });

  it('cannot stop a deposit that was already released', async () => {
    await seed(4);
    await depositService.release('b1');
    await expect(depositService.holdRelease('b1', 'host1', 'host', 'Too late now')).rejects.toMatchObject({ code: 'DEPOSIT_NOT_HELD' });
  });
});
