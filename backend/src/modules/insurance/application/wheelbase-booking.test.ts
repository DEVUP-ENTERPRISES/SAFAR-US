jest.mock('../../payments/infrastructure/gateway.provider', () => ({ paymentGateway: {} }));
jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async () => undefined) } }));
const api = {
  listBookings: jest.fn(),
  getBooking: jest.fn(),
  availability: jest.fn(),
  insuranceOptions: jest.fn(),
  addons: jest.fn(),
  quote: jest.fn(),
  upsertCustomer: jest.fn(),
  createBooking: jest.fn(),
  checkoutLink: jest.fn(),
  transition: jest.fn(),
  listing: jest.fn(),
  locations: jest.fn(),
  documents: jest.fn(),
  payments: jest.fn(),
  updateDates: jest.fn(),
  drivers: jest.fn(),
  securityDeposits: jest.fn(),
  bookingReport: jest.fn(),
};
let configured = true;
jest.mock('../infrastructure/wheelbase-api.client', () => {
  const actual = jest.requireActual('../infrastructure/wheelbase-api.client');
  return { ...actual, wheelbaseApi: api, wheelbaseApiConfigured: () => configured };
});
const emitted: { name: string; payload: unknown }[] = [];
jest.mock('../../../shared/events/event-bus', () => ({ emit: (name: string, _id: string, payload: unknown) => emitted.push({ name, payload }) }));

import { WheelbaseApiError, type WbBooking } from '../infrastructure/wheelbase-api.client';
import { wheelbaseBookingService, pickupHours, refundedCents, revenueCents, moneyEntries, forgetCarOptions, featuredPlanId } from './wheelbase-booking.service';
import { WheelbaseSyncStateModel } from '../infrastructure/wheelbase-sync-state.model';
import { WheelbaseReservationModel } from '../infrastructure/wheelbase-reservation.model';
import { AvailabilityModel } from '../../availability/infrastructure/availability.model';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { HostModel } from '../../hosts/infrastructure/host.model';
import { BookingModel } from '../../bookings/infrastructure/booking.model';
import { bookingService } from '../../bookings/application/booking.service';
import { payoutService } from '../../payouts/application/payout.service';
import { PayoutModel } from '../../payouts/infrastructure/payout.model';
import { collectedByWheelbase } from '../../payments/application/payment-provider';
import { wheelbaseMirrorService } from './wheelbase-mirror.service';
import { UserModel } from '../../users/infrastructure/user.model';
import { EVENTS } from '../../../core/events/event-names';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { userService } from '../../users/application/user.service';
import { eligibilityService } from '../../bookings/application/eligibility.service';
import { riskService } from '../../risk/application/risk.service';
import { documentComplianceService } from '../../documents/application/document-compliance.service';
import { vehicleLifecycleService } from '../../vehicles/application/vehicle-lifecycle.service';

let bookingCfg: Record<string, unknown> = {};
let risk: 'allow' | 'deny' = 'allow';

const NOW = new Date('2026-12-01T15:00:00Z');
const TERMS = '2026-09-01';
const money = (value: number) => ({ value, currency: 'USD', display: `$${(value / 100).toFixed(2)}` });
const booking = (over: Partial<WbBooking> & Record<string, unknown> = {}): WbBooking =>
  ({
    id: 17000001,
    status: 'negotiating',
    listing: { id: 504956, name: '2024 Buick Envista' },
    renter: { id: 9, first_name: 'Ana', last_name: 'Perez' },
    start_date: '2026-12-10',
    end_date: '2026-12-12',
    totals: { subtotal: money(20000), tax_total: money(2000), discount: money(0), security_deposit: money(25000), total: money(22000) },
    payment: { total: money(22000), total_paid: money(0), balance: money(22000) },
    created_at: '2026-12-01T14:00:00Z',
    updated_at: '2026-12-01T14:00:00Z',
    ...over,
  }) as WbBooking;

let guestId: string;
const HOST = 'fleet-host';

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  configured = true;
  emitted.length = 0;
  Object.values(api).forEach((f) => f.mockReset());
  // Unless a test says otherwise, single-booking and payment reads fail, as a slow Wheelbase would; the read must survive that.
  api.getBooking.mockRejectedValue(new WheelbaseApiError(503, 'not answered'));
  api.payments.mockResolvedValue({ payments: [], payouts: [] });
  api.drivers.mockRejectedValue(new WheelbaseApiError(503, 'not answered'));
  jest.restoreAllMocks();
  bookingCfg = {};
  risk = 'allow';
  const real = await platformConfigService.get();
  jest.spyOn(platformConfigService, 'get').mockImplementation(async () => ({
    ...real,
    booking: { ...real.booking, guestBookingsEnabled: true, minLeadMinutes: 60, maxOpenPendingPerGuest: 3, ...bookingCfg },
    legal: { ...real.legal, termsVersion: TERMS },
  }));
  jest.spyOn(userService, 'profileStatus').mockResolvedValue({ complete: true } as never);
  jest.spyOn(eligibilityService, 'evaluate').mockResolvedValue({ canRequest: true, eligible: true, blockers: [] } as never);
  jest.spyOn(riskService, 'evaluate').mockImplementation(async () => ({ action: risk, score: risk === 'deny' ? 99 : 0 }) as never);
  jest.spyOn(documentComplianceService, 'hasExpiredMandatoryDoc').mockResolvedValue(false);
  jest.spyOn(vehicleLifecycleService, 'isOperableForBooking').mockResolvedValue(true);
  await HostModel.collection.insertOne({ _id: HOST, userId: 'fleet-user', displayName: 'CatoDrive Fleet' } as never);
  await VehicleModel.collection.insertOne({
    _id: 'car-1' as never, hostId: HOST, listing: { title: '2024 Buick Envista', cancellationPolicy: 'moderate' }, location: { type: 'Point', coordinates: [-95.36, 29.76], city: 'Houston', state: 'TX' }, year: 2024, make: 'Buick', model: 'Envista',
    status: 'listed', verificationStatus: 'verified', deletedAt: null, photos: [{ url: 'https://img.example/1.jpg', isCover: true }],
    wheelbase: { rentalId: 504956, name: 'Envista', linkedBy: 'import', insuranceState: 'approved', found: true },
  });
  const u = await UserModel.create({ email: 'ana@example.com', firstName: 'Ana', lastName: 'Perez', phone: '+15555550100', emailVerified: true, roles: ['guest'], status: 'active' });
  guestId = String(u._id);
  api.quote.mockResolvedValue({});
  api.upsertCustomer.mockResolvedValue({ id: 777, managed_by: 'dealer', email: 'ana@example.com' });
  api.createBooking.mockResolvedValue(booking());
  api.checkoutLink.mockResolvedValue({ type: 'booking', url: 'https://checkout.wheelbasepro.com/link/abc', expires_at: '2026-12-04T00:00:00Z' });
});

// Booking checks pickup against the real clock, so these dates always lie ahead.
const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const S = ahead(20);
const E = ahead(22);
const trip = { vehicleId: 'car-1', start: S, end: E, acceptedTermsVersion: TERMS };
// A booking this site placed, as stored after book(); bookings made anywhere else are never stored.
const ours = (id: number | string, over: Record<string, unknown> = {}) =>
  WheelbaseReservationModel.create({
    _id: String(id), rentalId: 504956, vehicleId: 'car-1', hostId: HOST, status: 'draft', state: 'pending', userId: guestId,
    period: { start: new Date('2026-12-10T12:00:00Z'), end: new Date('2026-12-12T12:00:00Z') }, acceptedTerms: { version: TERMS, acceptedAt: NOW }, ...over,
  });
const events = (name: string) => emitted.filter((e) => e.name === name);
const bookingOf = async (id: string) => (await BookingModel.findById(id).lean())!;

describe('reading bookings from the Wheelbase API', () => {
  it('updates only bookings made on CatoDrive and ignores everything else in the shared account', async () => {
    await ours(1);
    api.listBookings.mockResolvedValue([booking({ id: 1, status: 'negotiating' }), booking({ id: 2, status: 'imminent' }), booking({ id: 3, status: 'renter_withdrew' })]);
    expect(await wheelbaseBookingService.syncBookings(NOW)).toMatchObject({ bookings: 3, changed: 1 });
    expect(await WheelbaseReservationModel.findById('1').lean()).toMatchObject({ state: 'pending', status: 'negotiating', renterName: 'Ana Perez', money: { subtotalCents: 20000, totalCents: 22000 } });
    expect(await WheelbaseReservationModel.countDocuments({})).toBe(1);
    // Days are held by the CatoDrive booking and by the calendar read, never by this list read.
    expect(await AvailabilityModel.countDocuments({})).toBe(0);
  });

  it('does nothing while the API is not set up', async () => {
    configured = false;
    expect(await wheelbaseBookingService.syncBookings(NOW)).toBeNull();
    expect(api.listBookings).not.toHaveBeenCalled();
  });
});

describe('reading at scale', () => {
  it('reads every booking once a day and only recent ones in between, skipping unchanged rows', async () => {
    await ours(1);
    api.listBookings.mockResolvedValue([booking({ id: 1 })]);
    expect(await wheelbaseBookingService.syncBookings(NOW)).toMatchObject({ full: true, changed: 1 });
    expect(api.listBookings).toHaveBeenLastCalledWith({ maxPages: 200 });

    const later = new Date(NOW.getTime() + 10 * 60_000);
    expect(await wheelbaseBookingService.syncBookings(later)).toMatchObject({ full: false, changed: 0 });
    expect(api.listBookings).toHaveBeenLastCalledWith({ startFrom: '2026-10-02' });
    expect(await WheelbaseSyncStateModel.findById('wheelbase').lean()).toMatchObject({ lastBookingsFullAt: NOW });
  });

  it('asks for payments only for changed bookings that have money on them, and keeps the refund', async () => {
    await ours(1);
    await ours(2);
    api.listBookings.mockResolvedValue([
      booking({ id: 1, status: 'imminent', payment: { total: money(22000), total_paid: money(22000), balance: money(0) } }),
      booking({ id: 2, status: 'negotiating' }),
    ]);
    api.payments.mockResolvedValue({ payments: [{ id: 9, scheduled: false, type: 'booking_charge', status: 'completed', amount: money(22000), refunded: money(0) }], payouts: [] });
    await wheelbaseBookingService.syncBookings(NOW);
    expect(api.payments).toHaveBeenCalledTimes(1);
    expect(api.payments).toHaveBeenCalledWith(1);

    api.listBookings.mockResolvedValue([booking({ id: 1, status: 'cancelled_renter', updated_at: '2026-12-02T10:00:00Z', payment: { total: money(22000), total_paid: money(22000), balance: money(0) } })]);
    api.payments.mockResolvedValue({
      payments: [{ id: 9, scheduled: false, type: 'booking_charge', status: 'completed', amount: money(22000), refunded: money(15000) }],
      payouts: [{ id: 1, status: 'completed', amount: money(4000) }, { id: 2, status: 'scheduled', amount: money(999) }],
    });
    await wheelbaseBookingService.syncBookings(NOW);
    expect(await WheelbaseReservationModel.findById('1').lean()).toMatchObject({ state: 'cancelled', money: { paidCents: 22000, refundedCents: 15000, payoutCents: 4000 } });
  });

  it('reads refunds once for a paid booking stored before refunds were tracked', async () => {
    const paid = booking({ id: 7, status: 'imminent', payment: { total: money(22000), total_paid: money(22000), balance: money(0) } });
    await WheelbaseReservationModel.create({ _id: '7', userId: guestId, rentalId: 504956, status: 'imminent', state: 'active', period: { start: new Date('2026-12-10T12:00:00Z'), end: new Date('2026-12-12T12:00:00Z') }, sourceUpdatedAt: new Date(paid.updated_at!), money: { subtotalCents: 20000, taxCents: 2000, depositCents: 0, totalCents: 22000, paidCents: 22000 } });
    api.listBookings.mockResolvedValue([paid]);
    api.getBooking.mockResolvedValue({ ...paid, line_items: [{ type: 'rental', name: 'Rental', quantity: 1, amount: money(20000), tax_amount: money(0), required: false }] });
    api.payments.mockResolvedValue({ payments: [{ id: 1, scheduled: false, type: 'booking_charge', status: 'completed', amount: money(22000), refunded: money(5000) }], payouts: [] });
    await wheelbaseBookingService.syncBookings(NOW);
    expect(await WheelbaseReservationModel.findById('7').lean()).toMatchObject({ money: { refundedCents: 5000 } });
    await wheelbaseBookingService.syncBookings(new Date(NOW.getTime() + 60_000));
    expect(api.payments).toHaveBeenCalledTimes(1);
  });

  it('adds up refunds from charges, or else from settled refund entries', () => {
    expect(refundedCents([{ id: 1, scheduled: false, type: 'booking_charge', status: 'completed', amount: money(100), refunded: money(40) }])).toBe(40);
    expect(refundedCents([
      { id: 2, scheduled: false, type: 'refund', status: 'completed', amount: money(30) },
      { id: 3, scheduled: true, type: 'refund', status: 'scheduled', amount: money(99) },
    ])).toBe(30);
    expect(refundedCents([])).toBe(0);
  });
});

describe('what the car earned', () => {
  const line = (type: string, value: number) => ({ type, name: type, quantity: 1, amount: money(value), tax_amount: money(0), required: false });

  it('counts rental, delivery and extras less discount, never protection, e-signature or Wheelbase’s fee', () => {
    expect(revenueCents({ line_items: [line('rental', 90000), line('service', 56064), line('service', 100)], totals: { subtotal: money(146164), tax_total: money(0), discount: money(0), security_deposit: money(0), total: money(146164) } })).toBe(90000);
    expect(revenueCents({ line_items: [line('rental', 15000), line('delivery', 3000), line('service_fee', 2250)], totals: { subtotal: money(0), tax_total: money(0), discount: money(2000), security_deposit: money(0), total: money(0) } })).toBe(16000);
    expect(revenueCents({ totals: undefined })).toBeUndefined();
  });

  it('reads a booked trip in full for its earnings, and keeps them when a later list read has no line items', async () => {
    await ours(1);
    api.listBookings.mockResolvedValue([booking({ id: 1, status: 'imminent' })]);
    api.getBooking.mockResolvedValue({ ...booking({ id: 1, status: 'imminent' }), line_items: [line('rental', 15000), line('service', 5000)] });
    await wheelbaseBookingService.syncBookings(NOW);
    expect(await WheelbaseReservationModel.findById('1').lean()).toMatchObject({ amountCents: 15000, money: { subtotalCents: 20000, revenueCents: 15000 } });

    api.listBookings.mockResolvedValue([booking({ id: 1, status: 'returned', updated_at: '2026-12-05T10:00:00Z' })]);
    api.getBooking.mockRejectedValue(new WheelbaseApiError(503, 'down'));
    await wheelbaseBookingService.syncBookings(NOW);
    expect(await WheelbaseReservationModel.findById('1').lean()).toMatchObject({ state: 'completed', amountCents: 15000, money: { revenueCents: 15000 } });
  });
});

describe('booking on CatoDrive', () => {
  it('holds the car, opens a CatoDrive booking waiting for payment, and returns the Wheelbase checkout', async () => {
    const r = await wheelbaseBookingService.book(guestId, { ...trip, insuranceOptionId: 'bun_1' }, { ip: '203.0.113.9' });
    expect(r).toEqual({ reservationId: '17000001', bookingId: expect.any(String), checkoutUrl: 'https://checkout.wheelbasepro.com/link/abc' });
    expect(api.upsertCustomer).toHaveBeenCalledWith({ first_name: 'Ana', last_name: 'Perez', email: 'ana@example.com', phone: '+15555550100' });
    expect(api.createBooking).toHaveBeenCalledWith({ listing_id: 504956, start_date: S, end_date: E, customer_id: 777, insurance_option_id: 'bun_1' }, expect.stringMatching(/^[0-9a-f]{64}$/));
    expect(await WheelbaseReservationModel.findById('17000001').lean()).toMatchObject({ userId: guestId, bookingId: r.bookingId, hostId: HOST, customerId: 777, state: 'pending', acceptedTerms: { version: TERMS, ip: '203.0.113.9' } });
    const b = await bookingOf(r.bookingId!);
    expect(b).toMatchObject({ status: 'pending_payment', paymentProvider: 'wheelbase', wheelbaseReservationId: '17000001', guestId, hostId: HOST, vehicleId: 'car-1', cancellationPolicy: 'moderate' });
    expect(b.holdId).toBeTruthy();
    // Nothing is announced until the guest finishes checkout.
    expect(events(EVENTS.BOOKING_CONFIRMED)).toHaveLength(0);
  });

  it('asking twice for the same trip gives the same booking, not a second one', async () => {
    const first = await wheelbaseBookingService.book(guestId, trip);
    const again = await wheelbaseBookingService.book(guestId, trip);
    expect(again).toMatchObject({ reservationId: '17000001', bookingId: first.bookingId });
    expect(api.createBooking).toHaveBeenCalledTimes(1);
    expect(await BookingModel.countDocuments({})).toBe(1);
  });

  it('refuses dates the car is already held for, before asking Wheelbase', async () => {
    await wheelbaseBookingService.book(guestId, trip);
    const other = await UserModel.create({ email: 'ben@example.com', firstName: 'Ben', lastName: 'Ode', emailVerified: true, roles: ['guest'], status: 'active' });
    await expect(wheelbaseBookingService.book(String(other._id), trip)).rejects.toMatchObject({ code: 'NOT_AVAILABLE' });
    expect(api.createBooking).toHaveBeenCalledTimes(1);
  });

  it('lets the car go when Wheelbase refuses, and records nothing', async () => {
    api.createBooking.mockRejectedValue(new WheelbaseApiError(400, 'Dates are not available'));
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toThrow('Dates are not available');
    expect(await WheelbaseReservationModel.countDocuments()).toBe(0);
    expect(await BookingModel.countDocuments()).toBe(0);
    expect(await AvailabilityModel.countDocuments({ vehicleId: 'car-1' })).toBe(0);
  });

  it('keeps every booking rule: the switch, current Terms, notice, open requests and the risk check', async () => {
    bookingCfg = { guestBookingsEnabled: false, guestBookingsPausedMessage: 'Back soon' };
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toThrow('Back soon');
    bookingCfg = {};
    await expect(wheelbaseBookingService.book(guestId, { ...trip, acceptedTermsVersion: 'old' })).rejects.toThrow('Terms');
    bookingCfg = { minLeadMinutes: 60 * 24 * 30 };
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toThrow('before pickup');
    bookingCfg = { maxOpenPendingPerGuest: 1 };
    await ours(1, { status: 'negotiating', rentalId: 1 });
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toThrow('too many booking requests');
    bookingCfg = {};
    risk = 'deny';
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toThrow('could not complete');
    jest.spyOn(eligibilityService, 'evaluate').mockResolvedValueOnce({ canRequest: true, eligible: false, blockers: ['email_unverified'] } as never);
    risk = 'allow';
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toMatchObject({ code: 'EMAIL_UNVERIFIED' });
    expect(api.createBooking).not.toHaveBeenCalled();
  });

  it('refuses a car that is not insured, past or backwards dates, and a trip below the minimum stay', async () => {
    await expect(wheelbaseBookingService.book(guestId, { ...trip, start: '2026-01-01', end: '2026-01-03' })).rejects.toThrow('past');
    await expect(wheelbaseBookingService.book(guestId, { ...trip, end: ahead(19) })).rejects.toThrow('Return must be after pickup');
    api.quote.mockResolvedValue({ dates: { start_date: S, end_date: E, duration_nights: 2 }, trip_details: { minimum_days: 3 } });
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toMatchObject({ code: 'MINIMUM_STAY' });
    await VehicleModel.updateOne({ _id: 'car-1' }, { $set: { 'wheelbase.insuranceState': 'pending' } });
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toThrow('isn’t available');
    expect(api.createBooking).not.toHaveBeenCalled();
  });

  it('takes a missing name and mobile from the booking box and saves them to the account', async () => {
    await UserModel.updateOne({ _id: guestId }, { $unset: { lastName: 1, phone: 1 } });
    await expect(wheelbaseBookingService.book(guestId, trip)).rejects.toMatchObject({ code: 'NAME_REQUIRED' });
    await wheelbaseBookingService.book(guestId, { ...trip, guest: { lastName: ' Perez ', phone: '+1 555 555 0199' } });
    expect(await UserModel.findById(guestId).lean()).toMatchObject({ lastName: 'Perez', phone: '+1 555 555 0199' });
  });

  it('still opens the booking when Wheelbase will not give a checkout link, and only the guest can ask for one', async () => {
    api.checkoutLink.mockRejectedValueOnce(new WheelbaseApiError(400, 'marketplace customer'));
    expect(await wheelbaseBookingService.book(guestId, trip)).toMatchObject({ reservationId: '17000001', checkoutUrl: null });
    await expect(wheelbaseBookingService.payLink('someone-else', '17000001')).rejects.toThrow('not found');
    expect(await wheelbaseBookingService.payLink(guestId, '17000001')).toEqual({ checkoutUrl: 'https://checkout.wheelbasepro.com/link/abc' });
  });
});

describe('after checkout the guest is back on CatoDrive with a confirmed trip', () => {
  const pay = async () => {
    const r = await wheelbaseBookingService.book(guestId, trip);
    api.getBooking.mockResolvedValue(booking({ status: 'negotiating', start_date: S, end_date: E, updated_at: '2026-12-01T15:30:00Z' }));
    api.transition.mockResolvedValue(booking({ status: 'approved' }));
    return r;
  };

  it('the waiting page confirms the trip as soon as checkout is done: one confirmation, the car booked', async () => {
    const r = await pay();
    api.getBooking.mockResolvedValueOnce(booking({ status: 'negotiating', start_date: S, end_date: E, updated_at: '2026-12-01T15:30:00Z' }))
      .mockResolvedValue(booking({ status: 'approved', start_date: S, end_date: E, updated_at: '2026-12-01T15:31:00Z' }));
    const live = await wheelbaseBookingService.live(guestId, '17000001', new Date());
    expect(live).toMatchObject({ id: '17000001' });
    expect(api.transition).toHaveBeenCalledWith(17000001, 'approve', { notify: true });
    expect(await bookingOf(r.bookingId!)).toMatchObject({ status: 'paid' });
    expect(events(EVENTS.BOOKING_CONFIRMED)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ bookingId: r.bookingId, guestId }) })]);
    expect(await AvailabilityModel.countDocuments({ vehicleId: 'car-1', bookingId: r.bookingId })).toBeGreaterThan(0);

    // Reading it again changes nothing and announces nothing twice.
    await wheelbaseBookingService.live(guestId, '17000001', new Date(Date.now() + 60_000));
    expect(events(EVENTS.BOOKING_CONFIRMED)).toHaveLength(1);
    await expect(wheelbaseBookingService.live('someone-else', '17000001')).rejects.toThrow('not found');
  });

  it('a guest who never comes back is confirmed by the minute job instead', async () => {
    const r = await pay();
    api.getBooking.mockResolvedValueOnce(booking({ status: 'negotiating', start_date: S, end_date: E, updated_at: '2026-12-01T15:30:00Z' }))
      .mockResolvedValue(booking({ status: 'approved', start_date: S, end_date: E, updated_at: '2026-12-01T15:31:00Z' }));
    expect(await wheelbaseBookingService.watchCheckouts(new Date())).toBe(1);
    expect(await bookingOf(r.bookingId!)).toMatchObject({ status: 'paid' });
  });

  it('when instant approval is refused the trip waits for the host, as a normal request', async () => {
    const r = await pay();
    api.transition.mockRejectedValue(new WheelbaseApiError(422, 'Dates are no longer available'));
    await wheelbaseBookingService.watchCheckouts(new Date());
    expect(await bookingOf(r.bookingId!)).toMatchObject({ status: 'pending_approval' });
    expect(events(EVENTS.BOOKING_CREATED)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ status: 'pending_approval' }) })]);
  });

  it('an unfinished checkout stays quiet', async () => {
    const r = await wheelbaseBookingService.book(guestId, trip);
    api.getBooking.mockResolvedValue(booking({ status: 'draft', start_date: S, end_date: E, updated_at: '2026-12-01T15:30:00Z' }));
    await wheelbaseBookingService.watchCheckouts(new Date());
    expect(api.transition).not.toHaveBeenCalled();
    expect(await bookingOf(r.bookingId!)).toMatchObject({ status: 'pending_payment' });
    expect(emitted).toHaveLength(0);
  });
});

describe('the CatoDrive booking follows Wheelbase to the end', () => {
  const confirmed = async () => {
    const r = await wheelbaseBookingService.book(guestId, trip);
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'approved', state: 'active' } });
    await wheelbaseMirrorService.onReservation((await WheelbaseReservationModel.findById('17000001').lean())!);
    emitted.length = 0;
    return r.bookingId!;
  };

  it('a trip Wheelbase cancels is cancelled here with Wheelbase’s refund, and the notice says Wheelbase refunds it', async () => {
    const id = await confirmed();
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'cancelled_owner', state: 'cancelled', 'money.refundedCents': 22000 } });
    await wheelbaseMirrorService.onReservation((await WheelbaseReservationModel.findById('17000001').lean())!);
    expect(await bookingOf(id)).toMatchObject({ status: 'cancelled_system', cancellation: { refund: { amount: 22000 } } });
    expect(events(EVENTS.BOOKING_CANCELLED)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ refundBy: 'wheelbase', refund: { amount: 22000, currency: 'USD' } }) })]);
    expect(await AvailabilityModel.countDocuments({ bookingId: id })).toBe(0);
  });

  it('a returned trip completes here, so reviews and history follow, and no payout is made from CatoDrive', async () => {
    const id = await confirmed();
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'returned', state: 'completed' } });
    await wheelbaseMirrorService.onReservation((await WheelbaseReservationModel.findById('17000001').lean())!);
    expect(await bookingOf(id)).toMatchObject({ status: 'completed' });
    expect(events(EVENTS.BOOKING_COMPLETED)).toHaveLength(1);
    await payoutService.scheduleForBooking(id);
    expect(await PayoutModel.countDocuments({ bookingId: id })).toBe(0);
  });

  it('a trip the host handed over in asset-ioc is left for the host to end there', async () => {
    const id = await confirmed();
    await BookingModel.updateOne({ _id: id }, { $set: { status: 'in_progress', tripId: 'trip-1' } });
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'returned', state: 'completed' } });
    await wheelbaseMirrorService.onReservation((await WheelbaseReservationModel.findById('17000001').lean())!);
    expect(await bookingOf(id)).toMatchObject({ status: 'in_progress' });
  });

  it('a guest who cancels on CatoDrive cancels in Wheelbase once, with one notice', async () => {
    const id = await confirmed();
    api.transition.mockResolvedValue(booking({ status: 'cancelled_owner' }));
    api.getBooking.mockResolvedValue(booking({ status: 'cancelled_owner', start_date: S, end_date: E, updated_at: '2026-12-02T10:00:00Z' }));
    await bookingService.cancel({ userId: guestId, roles: ['guest'], permissions: [], sessionId: 's' }, id, 'Plans changed');
    expect(api.transition).toHaveBeenCalledTimes(1);
    expect(api.transition).toHaveBeenCalledWith(17000001, 'cancel', { reason: 'Plans changed', notify: true });
    expect(await bookingOf(id)).toMatchObject({ status: 'cancelled_guest', cancellation: { role: 'guest' } });
    expect(events(EVENTS.BOOKING_CANCELLED)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ cancelledBy: 'guest', refundBy: 'wheelbase' }) })]);
    // The event's own close-in-Wheelbase step finds it already closed.
    await wheelbaseMirrorService.closeInWheelbase(id, 'again');
    expect(api.transition).toHaveBeenCalledTimes(1);
  });

  it('the cancel screen does not promise a CatoDrive refund on a Wheelbase trip', async () => {
    const id = await confirmed();
    expect(await bookingService.cancellationPreview({ userId: guestId, roles: ['guest'], permissions: [], sessionId: 's' }, id)).toMatchObject({ refundBy: 'wheelbase', cancellable: true });
  });

  it('a CatoDrive expiry closes the unpaid Wheelbase checkout', async () => {
    const r = await wheelbaseBookingService.book(guestId, trip);
    await BookingModel.updateOne({ _id: r.bookingId }, { $set: { status: 'expired' } });
    api.transition.mockResolvedValue(booking({ status: 'owner_declined' }));
    api.getBooking.mockResolvedValue(booking({ status: 'owner_declined', start_date: S, end_date: E, updated_at: '2026-12-02T10:00:00Z' }));
    await wheelbaseMirrorService.closeInWheelbase(r.bookingId!, 'Payment window closed');
    expect(api.transition).toHaveBeenCalledWith(17000001, 'decline', { reason: 'Payment window closed', notify: true });
  });

  it('an unfinished checkout that runs out of time is not sent to Wheelbase, which refuses to close one', async () => {
    const r = await wheelbaseBookingService.book(guestId, trip);
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'draft' } });
    await BookingModel.updateOne({ _id: r.bookingId }, { $set: { status: 'expired' } });
    await wheelbaseMirrorService.closeInWheelbase(r.bookingId!, 'Checkout not finished in time');
    expect(api.transition).not.toHaveBeenCalled();
  });

  it('a guest can withdraw an unfinished checkout', async () => {
    const r = await wheelbaseBookingService.book(guestId, trip);
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'draft' } });
    emitted.length = 0;
    await wheelbaseBookingService.cancelMine(guestId, '17000001');
    expect(api.transition).not.toHaveBeenCalled();
    expect(await bookingOf(r.bookingId!)).toMatchObject({ status: 'cancelled_guest' });
    expect(events(EVENTS.BOOKING_CANCELLED)).toHaveLength(1);
  });

  it('Wheelbase closing an unpaid checkout tells the guest it wasn’t finished; a paid trip lost to taken dates says so', async () => {
    const r = await wheelbaseBookingService.book(guestId, trip);
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'renter_withdrew', state: 'cancelled' } });
    emitted.length = 0;
    await wheelbaseMirrorService.onReservation((await WheelbaseReservationModel.findById('17000001').lean())!);
    expect(await bookingOf(r.bookingId!)).toMatchObject({ status: 'expired' });
    expect(events(EVENTS.BOOKING_EXPIRED)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ reason: 'payment' }) })]);

    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'approved', state: 'active', 'money.paidCents': 409 } });
    await BookingModel.updateOne({ _id: r.bookingId }, { $set: { status: 'pending_payment' } });
    emitted.length = 0;
    await bookingService.settleExternal(r.bookingId!, 'expired', 'The dates were taken before payment arrived');
    expect(events(EVENTS.BOOKING_EXPIRED)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ reason: 'dates_taken' }) })]);
  });

  it('paid in Wheelbase after CatoDrive let the trip go: cancelled in Wheelbase so the guest gets the money back', async () => {
    const r = await wheelbaseBookingService.book(guestId, trip);
    await BookingModel.updateOne({ _id: r.bookingId }, { $set: { status: 'expired' } });
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { status: 'approved', state: 'active' } });
    api.transition.mockResolvedValue(booking({ status: 'cancelled_owner' }));
    api.getBooking.mockResolvedValue(booking({ status: 'cancelled_owner', start_date: S, end_date: E, updated_at: '2026-12-02T10:00:00Z' }));
    await wheelbaseMirrorService.onReservation((await WheelbaseReservationModel.findById('17000001').lean())!);
    expect(api.transition).toHaveBeenCalledWith(17000001, 'cancel', expect.objectContaining({ notify: true }));
  });

  it('a guest no-show the host reports cancels in Wheelbase, where the car’s policy settles the money', async () => {
    const id = await confirmed();
    await BookingModel.updateOne({ _id: id }, { $set: { 'period.start': new Date(Date.now() - 3 * 3_600_000) } });
    api.transition.mockResolvedValue(booking({ status: 'cancelled_owner' }));
    api.getBooking.mockResolvedValue(booking({ status: 'cancelled_owner', start_date: S, end_date: E, updated_at: '2026-12-02T10:00:00Z' }));
    await bookingService.noShow({ userId: 'fleet-user', roles: ['host'], permissions: [], sessionId: 's' }, id, 'guest');
    expect(api.transition).toHaveBeenCalledWith(17000001, 'cancel', { reason: 'Guest no-show', notify: true });
    expect(await bookingOf(id)).toMatchObject({ status: 'cancelled_guest', cancellation: { role: 'host', reason: 'Guest no-show' } });
    expect(events(EVENTS.BOOKING_CANCELLED)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ refundBy: 'wheelbase' }) })]);
  });

  it('a host can’t bill extras through CatoDrive on a Wheelbase trip; they go to Wheelbase as a claim', async () => {
    const id = await confirmed();
    await BookingModel.updateOne({ _id: id }, { $set: { status: 'completed' } });
    const { incidentalsService } = await import('../../bookings/application/incidentals.service');
    await expect(incidentalsService.charge(id, [{ type: 'cleaning', amount: 5000, note: 'Sand in the car' }] as never, 'fleet-user')).rejects.toMatchObject({ code: 'CHARGE_ON_WHEELBASE' });
  });

  it('Stripe is never called for a Wheelbase trip, and CatoDrive’s own date and car changes step aside', async () => {
    const id = await confirmed();
    expect(await collectedByWheelbase(id)).toBe(true);
    const doc = await bookingService.getDoc(id);
    expect((await bookingService.moveBlock(doc)).reason).toMatch(/Wheelbase/);
    expect(await bookingService.switchBlock(doc)).toMatch(/Wheelbase/);
    expect(await bookingService.pickupShiftBlock(doc)).toMatch(/Wheelbase/);
    expect(await bookingService.shortenPreview(guestId, id, ahead(21))).toMatchObject({ available: false });
    await expect(bookingService.requestExtension(guestId, id, new Date(Date.parse(`${E}T12:00:00Z`) + 86_400_000).toISOString())).rejects.toMatchObject({ code: 'CHANGE_ON_WHEELBASE' });
  });
});

describe('the guest’s and the host’s view of a booking', () => {
  it('shows papers only to the guest and the car’s host', async () => {
    await wheelbaseBookingService.book(guestId, trip);
    api.documents.mockResolvedValue({ generated: [{ type: 'receipt', url: 'https://x/r.pdf' }, { type: 'esign_receipt', url: 'https://x/e.pdf' }, { type: 'contract', url: 'javascript:alert(1)' }] });
    expect(await wheelbaseBookingService.documents({ userId: guestId }, '17000001')).toEqual([{ type: 'receipt', label: 'Receipt', url: 'https://x/r.pdf' }]);
    expect(await wheelbaseBookingService.documents({ hostId: HOST }, '17000001')).toHaveLength(1);
    await expect(wheelbaseBookingService.documents({ userId: 'someone-else' }, '17000001')).rejects.toThrow('not found');
    await expect(wheelbaseBookingService.documents({ hostId: 'other-host' }, '17000001')).rejects.toThrow('not found');
  });

  it('lets a host answer only their own cars’ requests', async () => {
    await ours('17000001', { status: 'negotiating' });
    await expect(wheelbaseBookingService.act('17000001', 'approve', undefined, { hostId: 'other-host' })).rejects.toThrow('not found');
    api.transition.mockResolvedValue(booking({ status: 'approved' }));
    api.getBooking.mockResolvedValue(booking({ status: 'approved', updated_at: '2026-12-01T16:00:00Z' }));
    expect(await wheelbaseBookingService.act('17000001', 'approve', undefined, { hostId: HOST })).toMatchObject({ state: 'active' });
    await expect(wheelbaseBookingService.act('17000001', 'approve')).rejects.toThrow('Only a request waiting');
  });

  it('moves the guest’s own request to new dates before approval, never a confirmed trip or someone else’s', async () => {
    await wheelbaseBookingService.book(guestId, trip);
    const s2 = ahead(30), e2 = ahead(33);
    api.quote.mockResolvedValue({ dates: { start_date: s2, end_date: e2, duration_nights: 3 }, trip_details: { minimum_days: 1 } });
    api.updateDates.mockResolvedValue(booking({ status: 'negotiating', start_date: s2, end_date: e2, updated_at: '2026-12-02T09:00:00Z' }));
    expect(await wheelbaseBookingService.changeDates(guestId, '17000001', { start: s2, end: e2 })).toMatchObject({ start: s2, end: e2 });
    await expect(wheelbaseBookingService.changeDates('someone-else', '17000001', { start: s2, end: e2 })).rejects.toThrow('not found');
    await WheelbaseReservationModel.updateOne({ _id: '17000001' }, { $set: { state: 'active', status: 'imminent' } });
    await expect(wheelbaseBookingService.changeDates(guestId, '17000001', { start: s2, end: e2 })).rejects.toMatchObject({ code: 'NOT_PENDING' });
  });
});

describe('what Wheelbase offers on a car', () => {
  beforeEach(() => forgetCarOptions(504956));
  const offers = () => {
    api.insuranceOptions.mockResolvedValue([]);
    api.addons.mockResolvedValue([]);
    api.listing.mockResolvedValue({ id: 504956, prices: {}, location: null, delivery: null });
    api.availability.mockResolvedValue({ unavailable: [] });
    api.locations.mockResolvedValue([]);
  };

  it('reads Wheelbase once for many visitors, even arriving together, and again after a booking', async () => {
    offers();
    await Promise.all([wheelbaseBookingService.options('car-1'), wheelbaseBookingService.options('car-1')]);
    await wheelbaseBookingService.options('car-1');
    expect(api.listing).toHaveBeenCalledTimes(1);

    api.availability.mockResolvedValue({ unavailable: [{ start_date: S, end_date: E }] });
    api.quote.mockResolvedValue({});
    await wheelbaseBookingService.book(guestId, trip);
    expect((await wheelbaseBookingService.options('car-1')).unavailable).toEqual([{ start: S, end: E }]);
    expect(api.listing).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failed read', async () => {
    offers();
    api.listing.mockRejectedValueOnce(new WheelbaseApiError(503, 'down'));
    await expect(wheelbaseBookingService.options('car-1')).rejects.toBeDefined();
    await wheelbaseBookingService.options('car-1');
    expect(api.listing).toHaveBeenCalledTimes(2);
  });

  it('brings protection, extras, delivery, prices, pickup place and taken days into one answer', async () => {
    api.insuranceOptions.mockResolvedValue([
      { id: 'b2', name: 'Auto Basic', tier: 2, is_default: false, description: '', disclaimer: '', price_per_day: money(4382), deductible: money(250000), features: [] },
      { id: 'b0', name: 'Roamly Rental Shield', tier: 0, is_default: false, description: '', disclaimer: '', price_per_day: money(1050), deductible: money(0), features: [] },
    ]);
    api.addons.mockResolvedValue([]);
    api.listing.mockResolvedValue({
      id: 504956, instant_book: null, rating: null, reviews_count: null, security_deposit: null,
      prices: { day: money(8000), week: money(56000), month: money(224000) },
      location: { id: 12000, name: 'Main Location', city: 'Irving', state: 'TX' },
      delivery: { available: true, unit: 'mile', included: 0, included_period: 'trip', tiers: [{ up_to: 5, per_unit: money(0), minimum_fee: money(0) }] },
    });
    api.availability.mockResolvedValue({ unavailable: [{ start_date: '2026-12-20', end_date: '2026-12-22' }] });
    api.locations.mockRejectedValue(new WheelbaseApiError(503, 'down'));

    const o = await wheelbaseBookingService.options('car-1');
    expect(o.insurance.map((i) => i.name)).toEqual(['Roamly Rental Shield', 'Auto Basic']);
    expect(o.featuredPlanId).toBeNull();
    expect(o).toMatchObject({
      delivery: { unit: 'mile', tiers: [{ upTo: 5 }] },
      prices: { week: { display: '$560.00' } },
      securityDeposit: null,
      instantBook: false,
      pickup: { name: 'Main Location', city: 'Irving', hours: null },
      unavailable: [{ start: '2026-12-20', end: '2026-12-22' }],
    });
  });

  it('sends a delivery address to Wheelbase so it prices the fee, and books with it', async () => {
    const delivery = { address: { line_1: '1 Main St', city: 'Dallas', state: 'TX', zip: '75201' } };
    api.quote.mockResolvedValue({});
    await wheelbaseBookingService.quote({ ...trip, delivery });
    expect(api.quote).toHaveBeenCalledWith(expect.objectContaining({ delivery: { address: { ...delivery.address, country: 'US' } } }));
    await wheelbaseBookingService.book(guestId, { ...trip, delivery });
    expect(api.createBooking.mock.calls[0][0]).toMatchObject({ delivery: { address: { zip: '75201', country: 'US' } } });
  });
});

describe('the plan shown as CatoDrive Protection', () => {
  const plans = [{ id: 'b0', name: 'Roamly Rental Shield' }, { id: 'b3', name: 'Auto Essential' }];
  it('is the Wheelbase plan staff named, ignoring case and spaces', () => {
    expect(featuredPlanId(plans, ' auto essential ')).toBe('b3');
  });
  it('is none when the name is empty or this car has no such plan', () => {
    expect(featuredPlanId(plans, '')).toBeNull();
    expect(featuredPlanId(plans, undefined)).toBeNull();
    expect(featuredPlanId(plans, 'Auto Premier')).toBeNull();
  });
});

describe('pickup hours', () => {
  it('turns Wheelbase’s time objects into text and leaves out days with no hours', () => {
    expect(pickupHours({
      monday: { closed: false, open: { value: '07:00', display: '7:00 AM' }, close: { value: '19:00', display: '7:00 PM' } },
      tuesday: { closed: false, open: null, close: null },
      sunday: { closed: true, open: null, close: null },
    })).toEqual({ monday: { closed: false, open: '7:00 AM', close: '7:00 PM' }, sunday: { closed: true, open: null, close: null } });
    expect(pickupHours({ monday: { closed: false, open: null, close: null } })).toBeNull();
    expect(pickupHours(undefined)).toBeNull();
  });
});

describe('the money record on a booking', () => {
  const pay = (over: Record<string, unknown>) => ({ id: 1, scheduled: false, type: 'booking_charge', status: 'completed', amount: money(22055), refunded: money(0), ...over }) as never;

  it('never counts a released deposit as a refund', () => {
    const payments = [
      pay({ id: 1 }),
      pay({ id: 2, type: 'security_deposit_charge', status: 'released', amount: money(25000), refunded: money(25000) }),
      pay({ id: 3, type: 'security_deposit_refund', status: 'released', amount: money(25000), refunded: undefined, charged_at: '2026-05-04' }),
    ];
    expect(refundedCents(payments)).toBe(0);
    expect(refundedCents([...payments, pay({ id: 4, amount: money(5000), refunded: money(5000) })])).toBe(5000);
  });

  it('lists every charge, scheduled charge, deposit, refund and payout in words, newest first', () => {
    const rows = moneyEntries(
      [
        pay({ id: 10, type: 'reservation_charge', amount: money(217), charged_at: '2026-12-03', method: { kind: 'card', brand: 'mastercard', last_four: '2093' } }),
        pay({ id: 11, scheduled: true, type: 'remainder_charge', status: 'scheduled', amount: money(1242), due_date: '2026-12-28', charged_at: null, created_at: '2026-12-03T15:34:19Z' }),
        pay({ id: 12, scheduled: true, type: 'security_deposit_charge', status: 'scheduled', amount: money(100), due_date: '2026-12-28', created_at: '2026-12-03T15:34:19Z' }),
      ],
      [
        { id: 20, status: 'completed', amount: money(0), created_at: '2026-12-03T15:34:23Z' },
        { id: 21, status: 'completed', amount: money(11349), expected_deposit_date: '2026-12-06', deposited_at: '2026-12-06' },
      ],
    );
    expect(rows.map((r) => [r.id, r.kind, r.label, r.amountCents])).toEqual([
      [21, 'payout', 'Payout to the dealer', 11349],
      [11, 'charge', 'Remaining balance', 1242],
      [12, 'deposit_hold', 'Security deposit', 100],
      [10, 'charge', 'Reservation payment', 217],
    ]);
    expect(rows.find((r) => r.id === 11)).toMatchObject({ scheduled: true, dueAt: new Date('2026-12-28T12:00:00Z') });
    expect(rows.find((r) => r.id === 10)).toMatchObject({ card: 'Mastercard ending 2093' });
  });
});

describe('the license check before pickup', () => {
  const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
  const due = (id: string, startInHours: number) => ours(id, { state: 'active', status: 'approved', bookingId: `bk-${id}`, period: { start: at(startInHours), end: at(startInHours + 48) } });
  const driver = (verification_status: string) => ({ first_name: 'Ana', last_name: 'Perez', is_renter: true, verification_status, age_verified: true });
  const stages = () => events(EVENTS.DRIVER_CHECK_PENDING).map((e) => (e.payload as { bookingId: string; stage: string }));

  it('leaves a cleared driver alone and remembers it, so the next run does not ask again', async () => {
    await due('9001', 30);
    api.drivers.mockResolvedValue([driver('driver_verified')]);
    expect(await wheelbaseBookingService.checkDriversAhead(NOW)).toEqual({ checked: 1, nudged: 0, alerted: 0 });
    expect((await WheelbaseReservationModel.findById('9001').lean())?.driverCheck?.cleared).toBe(true);
    api.drivers.mockClear();
    await wheelbaseBookingService.checkDriversAhead(NOW);
    expect(api.drivers).not.toHaveBeenCalled();
  });

  it('nudges the guest once inside the lead window, and only alerts the team once pickup is close', async () => {
    await due('9002', 30);
    api.drivers.mockResolvedValue([driver('pending')]);
    expect(await wheelbaseBookingService.checkDriversAhead(NOW)).toMatchObject({ nudged: 1, alerted: 0 });
    expect(await wheelbaseBookingService.checkDriversAhead(NOW)).toMatchObject({ nudged: 0, alerted: 0 });
    expect(await wheelbaseBookingService.checkDriversAhead(at(20))).toMatchObject({ nudged: 0, alerted: 1 });
    expect(await wheelbaseBookingService.checkDriversAhead(at(21))).toMatchObject({ nudged: 0, alerted: 0 });
    expect(stages()).toEqual([{ bookingId: 'bk-9002', guestId, hostId: HOST, start: at(30), stage: 'guest' }, expect.objectContaining({ bookingId: 'bk-9002', stage: 'team' })]);
  });

  it('a trip first seen close to pickup gets both the nudge and the alert; one far off or with no driver data waits', async () => {
    await due('9003', 6);
    await due('9004', 100);
    api.drivers.mockResolvedValue([]);
    await wheelbaseBookingService.checkDriversAhead(NOW);
    expect(stages().map((s) => [s.bookingId, s.stage])).toEqual([['bk-9003', 'guest'], ['bk-9003', 'team']]);
  });

  it('says nothing when Wheelbase does not answer, so a slow API never sends a false alarm', async () => {
    await due('9005', 6);
    expect(await wheelbaseBookingService.checkDriversAhead(NOW)).toEqual({ checked: 0, nudged: 0, alerted: 0 });
    expect(stages()).toEqual([]);
  });
});
