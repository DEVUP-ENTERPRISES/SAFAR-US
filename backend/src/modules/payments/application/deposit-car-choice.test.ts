const createIntent = jest.fn();
jest.mock('../infrastructure/gateway.provider', () => ({
  paymentGateway: { createIntent: (...a: unknown[]) => createIntent(...a), retrieveIntent: jest.fn(), cancel: jest.fn() },
}));
jest.mock('./payment-method.service', () => ({
  paymentMethodService: { customerFor: jest.fn(async () => 'cus_1'), save: jest.fn(async () => ({})) },
}));
jest.mock('../../risk/application/trust-score.service', () => ({
  trustScoreService: { perks: jest.fn(async () => ({ depositWaived: false, depositDiscountPct: 0 })) },
}));

import { depositService } from './deposit.service';
import { BookingModel } from '../../bookings/infrastructure/booking.model';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  createIntent.mockReset();
});

const seed = async (listing: Record<string, unknown>) => {
  await VehicleModel.collection.insertOne({ _id: 'car' as never, listing });
  await BookingModel.collection.insertOne({ _id: 'b1' as never, vehicleId: 'car', guestId: 'g1' });
};

describe("the host's deposit choice for a car", () => {
  it('holds nothing when the host chose no deposit', async () => {
    await seed({ depositRequired: false });
    expect(await depositService.amountFor(6000, 'USD', 'g1', 'b1')).toEqual({ amount: 0, currency: 'USD' });
  });

  it("uses the host's fixed amount when one is set", async () => {
    await seed({ depositRequired: true, depositAmountCents: 30000 });
    expect(await depositService.amountFor(6000, 'USD', 'g1', 'b1')).toEqual({ amount: 30000, currency: 'USD' });
  });

  it("falls back to the platform's formula when the host set no amount, and for cars saved before the choice existed", async () => {
    const { deposit } = await platformConfigService.get();
    const expected = Math.min(Math.max(Math.round((6000 * deposit.multiplierBps) / 10000), deposit.minCents), deposit.maxCents);
    await seed({ depositRequired: true });
    expect((await depositService.amountFor(6000, 'USD', 'g1', 'b1')).amount).toBe(expected);
    await clearTestDb();
    await seed({});
    expect((await depositService.amountFor(6000, 'USD', 'g1', 'b1')).amount).toBe(expected);
  });
});
