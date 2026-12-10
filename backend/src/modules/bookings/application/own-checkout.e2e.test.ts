jest.mock('../../payments/infrastructure/gateway.provider', () => ({ paymentGateway: new (jest.requireActual('../../payments/infrastructure/mock.gateway').MockGateway)() }));
jest.mock('./eligibility.service', () => ({ eligibilityService: { evaluate: jest.fn(async () => ({ eligible: true, canRequest: true, blockers: [] })) } }));
jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async () => undefined) } }));

import { bookingService } from './booking.service';
import { BookingModel } from '../infrastructure/booking.model';
import { PaymentModel } from '../../payments/infrastructure/payment.model';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { HostModel } from '../../hosts/infrastructure/host.model';
import { UserModel } from '../../users/infrastructure/user.model';
import { userService } from '../../users/application/user.service';
import { paymentMethodService } from '../../payments/application/payment-method.service';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { vehicleService } from '../../vehicles/application/vehicle.service';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

const HOUR = 3_600_000;
const DAILY = 10_000;

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  jest.restoreAllMocks();
  await HostModel.collection.insertOne({ _id: 'host-1', userId: 'host-user', displayName: 'CatoDrive Fleet' } as never);
  for (const id of ['guest-1', 'guest-2', 'host-user']) {
    await UserModel.collection.insertOne({ _id: id, email: `${id}@example.com`, firstName: 'Test', lastName: 'Guest', roles: ['guest'], status: 'active', dateOfBirth: new Date('1990-01-01'), deletedAt: null } as never);
  }
  jest.spyOn(paymentMethodService, 'hasChargeableCard').mockResolvedValue(true);
  jest.spyOn(userService, 'profileStatus').mockResolvedValue({ complete: true } as never);
  const real = await platformConfigService.get();
  jest.spyOn(platformConfigService, 'get').mockImplementation(async () => ({
    ...real,
    booking: { ...real.booking, guestBookingsEnabled: true },
    insurance: { ...real.insurance, wheelbaseDealerId: '1' },
  }));
});

const car = (id: string, instantBook: boolean) =>
  VehicleModel.collection.insertOne({
    _id: id as never, status: 'listed', verificationStatus: 'verified', hostId: 'host-1', deletedAt: null,
    year: 2023, make: 'Honda', model: 'Odyssey', pricing: { dailyPrice: DAILY, currency: 'USD', weekendMultiplierBps: 11000, weeklyDiscountBps: 0, monthlyDiscountBps: 0 },
    listing: { instantBook, cancellationPolicy: 'flexible', minTripHours: 1, maxTripHours: 720, advanceNoticeHours: 0, depositRequired: false },
    location: { type: 'Point', coordinates: [-96.8, 32.78], city: 'Dallas', state: 'TX' },
  });

const trip = (startInHours: number, days: number) => {
  const start = new Date(Date.now() + startInHours * HOUR);
  return { start: start.toISOString(), end: new Date(start.getTime() + days * 24 * HOUR).toISOString() };
};
const payment = async (bookingId: string) => (await PaymentModel.findOne({ bookingId, type: 'booking' }).lean())!;

describe('CatoDrive checkout, start to finish (car not on Wheelbase)', () => {
  it('the car page sends the guest to CatoDrive checkout', async () => {
    await car('instant-car', true);
    expect(await vehicleService.getForViewer(undefined, 'instant-car')).toMatchObject({ bookable: true, wheelbaseBooking: null });
  });

  it('instant book, same day: charged in full at booking, with the platform fee and no protection plan', async () => {
    await car('instant-car', true);
    const b = await bookingService.create('guest-1', { vehicleId: 'instant-car', ...trip(2, 1), ownInsuranceConfirmed: true, acceptedTermsVersion: (await platformConfigService.get()).legal.termsVersion } as never);

    expect(b.status).toBe('paid');
    const pb = b.priceBreakdown;
    expect(pb.serviceFee?.amount).toBe((await platformConfigService.get()).serviceFee.flatCents);
    expect(pb.protection?.amount ?? 0).toBe(0);
    expect(pb.total.amount).toBe(pb.subtotal.amount + (pb.serviceFee?.amount ?? 0) + pb.tax.amount + (pb.taxTotal?.amount ?? 0));

    const p = await payment(b._id);
    expect(p.status).toBe('succeeded');
    expect(p.capturedAmount).toBe(pb.total.amount);
  });

  it('refuses without the own-insurance confirmation, and nothing is charged', async () => {
    await car('instant-car', true);
    await expect(bookingService.create('guest-1', { vehicleId: 'instant-car', ...trip(2, 1), acceptedTermsVersion: (await platformConfigService.get()).legal.termsVersion } as never)).rejects.toMatchObject({ code: 'OWN_INSURANCE_REQUIRED' });
    expect(await PaymentModel.countDocuments()).toBe(0);
  });

  it('request to book: card held, host accepts, then charged', async () => {
    await car('request-car', false);
    const b = await bookingService.create('guest-1', { vehicleId: 'request-car', ...trip(24, 2), ownInsuranceConfirmed: true, acceptedTermsVersion: (await platformConfigService.get()).legal.termsVersion } as never);
    expect(b.status).toBe('pending_approval');
    expect((await payment(b._id)).capturedAmount).toBe(0);

    const accepted = await bookingService.confirm('host-user', b._id);
    expect(accepted.status).toBe('paid');
    expect((await payment(b._id)).capturedAmount).toBe(b.priceBreakdown.total.amount);
  });

  it('the same dates cannot be booked twice', async () => {
    await car('instant-car', true);
    const dates = trip(2, 1);
    await bookingService.create('guest-1', { vehicleId: 'instant-car', ...dates, ownInsuranceConfirmed: true, acceptedTermsVersion: (await platformConfigService.get()).legal.termsVersion } as never);
    await expect(bookingService.create('guest-2', { vehicleId: 'instant-car', ...dates, ownInsuranceConfirmed: true, acceptedTermsVersion: (await platformConfigService.get()).legal.termsVersion } as never)).rejects.toBeTruthy();
    expect(await BookingModel.countDocuments()).toBe(1);
  });

  it('admin Cancel + refund returns the full amount', async () => {
    await car('instant-car', true);
    const b = await bookingService.create('guest-1', { vehicleId: 'instant-car', ...trip(2, 1), ownInsuranceConfirmed: true, acceptedTermsVersion: (await platformConfigService.get()).legal.termsVersion } as never);
    const cancelled = await bookingService.adminCancel('admin-1', b._id, 'Live test booking');
    expect(cancelled.status).toMatch(/cancel/);
    expect((await payment(b._id)).refundedAmount).toBe(b.priceBreakdown.total.amount);
  });
});
