jest.mock('../../payments/infrastructure/gateway.provider', () => ({ paymentGateway: {} }));

import { pricingService } from './pricing.service';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(clearTestDb);

const car = (pricing: Record<string, unknown>) =>
  VehicleModel.create({
    _id: 'v1', hostId: 'h1', make: 'Kia', model: 'K5', year: 2023, bodyType: 'sedan', transmission: 'automatic', fuelType: 'petrol', seats: 5,
    location: { coordinates: [-96.8, 32.9], state: 'TX', city: 'Dallas' }, listing: { title: 'K5' },
    pricing: { dailyPrice: 10_000, currency: 'USD', cleaningFee: 0, weekendMultiplierBps: 10000, ...pricing }, status: 'listed',
  });
const days = (n: number) => {
  const start = new Date(Date.now() + 3 * 86_400_000);
  start.setUTCHours(10, 0, 0, 0);
  return { start, end: new Date(start.getTime() + n * 86_400_000) };
};

describe('named discount lines', () => {
  it('names the monthly discount with its percent and adds up to the total discount', async () => {
    await car({ monthlyDiscountBps: 2500, weeklyDiscountBps: 1000 });
    const q = await pricingService.quote({ vehicleId: 'v1', ...days(30), guestId: 'g1' });
    expect(q.discountLines).toEqual([expect.objectContaining({ kind: 'monthly', label: 'Monthly discount', bps: 2500 })]);
    expect(q.discountLines!.reduce((s, l) => s + l.amount.amount, 0)).toBe(q.discount.amount);
    expect(q.discount.amount).toBe(Math.round(q.base.amount * 0.25));
  });

  it('uses the weekly discount for a week, and has no lines when nothing applies', async () => {
    await car({ monthlyDiscountBps: 2500, weeklyDiscountBps: 1000 });
    const week = await pricingService.quote({ vehicleId: 'v1', ...days(7), guestId: 'g1' });
    expect(week.discountLines?.map((l) => l.kind)).toEqual(['weekly']);
    const short = await pricingService.quote({ vehicleId: 'v1', ...days(2), guestId: 'g1' });
    expect(short.discountLines).toEqual([]);
    expect(short.discount.amount).toBe(0);
  });
});
