const listings = jest.fn();
jest.mock('../infrastructure/wheelbase.client', () => ({ fetchDealerListings: (...a: unknown[]) => listings(...a) }));

import { wheelbaseInsuranceService, insuranceStatusOf } from './wheelbase-insurance.service';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { UserModel } from '../../users/infrastructure/user.model';
import { KycModel } from '../../kyc/infrastructure/kyc.model';
import { BookingModel } from '../../bookings/infrastructure/booking.model';
import { WheelbaseSyncStateModel } from '../infrastructure/wheelbase-sync-state.model';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { searchService } from '../../search/application/search.service';
import { vehicleService } from '../../vehicles/application/vehicle.service';
import { bookingService } from '../../bookings/application/booking.service';
import * as eventBus from '../../../shared/events/event-bus';
import { EVENTS } from '../../../core/events/event-names';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';
import { HostModel } from '../../hosts/infrastructure/host.model';

const TEST_HOST_ID = 'host-1';

const HOUR = 3_600_000;
let insuranceCfg: Record<string, unknown> = {};

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  await HostModel.collection.insertOne({ _id: TEST_HOST_ID, userId: 'host-user', displayName: 'Test Fleet' } as never);
  listings.mockReset();
  jest.restoreAllMocks();
  insuranceCfg = {};
  // The real dealer ID lives only in the server env; tests use a placeholder.
  const real = await platformConfigService.get();
  jest.spyOn(platformConfigService, 'get').mockImplementation(async () => ({ ...real, insurance: { ...real.insurance, wheelbaseDealerId: '1', ...insuranceCfg } }));
});

// Shaped like the dealer's real listings: two 2023 Traverses make a plain year/make/model match ambiguous.
const WB = [
  { id: 504956, name: '2024 Buick Envista', year: 2024, make: 'Buick', model: 'Envista', insuranceState: 'approved', coverage: 'normal', planLabel: 'Wheelbase Auto Driving', minRenterAge: 21, details: {} },
  { id: 504965, name: '2023 Chevrolet Traverse', year: 2023, make: 'Chevrolet', model: 'Traverse', insuranceState: 'approved', coverage: 'custom', minRenterAge: 21, details: {} },
  { id: 504501, name: '2023 Chevrolet Traverse FWD Premier', year: 2023, make: 'Chevrolet', model: 'Traverse FWD Premier', insuranceState: 'approved', coverage: 'normal', minRenterAge: 25, details: {} },
];

const car = (id: string, year: number, make: string, model: string, hostId = TEST_HOST_ID) =>
  VehicleModel.collection.insertOne({ _id: id as never, year, make, model, status: 'listed', verificationStatus: 'verified', hostId, deletedAt: null });

describe('wheelbase insurance sync', () => {
  it('links nothing on its own by default, because the account may hold another company’s cars', async () => {
    listings.mockResolvedValue(WB);
    await car('buick', 2024, 'Buick', 'Envista');

    const r = await wheelbaseInsuranceService.sync();
    expect(r).toMatchObject({ listings: 3, autoLinked: 0, unmatched: 1 });
    expect((await VehicleModel.findById('buick').lean())!.wheelbase).toBeUndefined();

    await wheelbaseInsuranceService.link('buick', 504956);
    expect((await VehicleModel.findById('buick').lean())!.wheelbase).toMatchObject({ rentalId: 504956, linkedBy: 'admin', insuranceState: 'approved' });
  });

  it('with auto-linking on, links a unique match, leaves an ambiguous one for an admin, and refreshes linked cars', async () => {
    insuranceCfg = { autoLink: true };
    listings.mockResolvedValue(WB);
    await car('buick', 2024, 'Buick', 'Envista');
    await car('traverse', 2023, 'Chevrolet', 'Traverse');

    const r = await wheelbaseInsuranceService.sync();
    expect(r).toMatchObject({ listings: 3, autoLinked: 1, unmatched: 1 });
    const buick = await VehicleModel.findById('buick').lean();
    expect(buick!.wheelbase).toMatchObject({ rentalId: 504956, linkedBy: 'auto', insuranceState: 'approved', minRenterAge: 21, found: true });

    await wheelbaseInsuranceService.link('traverse', 504501);
    expect((await VehicleModel.findById('traverse').lean())!.wheelbase).toMatchObject({ rentalId: 504501, linkedBy: 'admin', minRenterAge: 25 });

    // A Wheelbase listing covers every identical car in its group, so two cars may share it.
    await car('buick2', 2024, 'Buick', 'Envista');
    await wheelbaseInsuranceService.sync();
    expect((await VehicleModel.findById('buick2').lean())!.wheelbase).toMatchObject({ rentalId: 504956, linkedBy: 'auto' });
  });

  it('keeps a missing listing’s last reading for the grace window, then stops the car being booked', async () => {
    insuranceCfg = { missingGraceHours: 48 };
    const emitted = jest.spyOn(eventBus, 'emit');
    listings.mockResolvedValue(WB);
    await car('buick', 2024, 'Buick', 'Envista');
    await wheelbaseInsuranceService.link('buick', 504956);

    const t0 = new Date('2026-11-01T00:00:00Z');
    listings.mockResolvedValue([]);
    await wheelbaseInsuranceService.sync(t0);
    let wb = (await VehicleModel.findById('buick').lean())!.wheelbase!;
    expect(wb).toMatchObject({ insuranceState: 'approved', found: false });
    expect(new Date(wb.missingSince!).toISOString()).toBe(t0.toISOString());
    expect(insuranceStatusOf(wb)).toBe('missing');

    // Still inside the window: the first sighting is kept, not moved forward.
    await wheelbaseInsuranceService.sync(new Date(t0.getTime() + 47 * HOUR));
    wb = (await VehicleModel.findById('buick').lean())!.wheelbase!;
    expect(wb.insuranceState).toBe('approved');
    expect(new Date(wb.missingSince!).toISOString()).toBe(t0.toISOString());

    const r = await wheelbaseInsuranceService.sync(new Date(t0.getTime() + 48 * HOUR));
    expect(r).toMatchObject({ missing: 1, lapsed: 1 });
    expect((await VehicleModel.findById('buick').lean())!.wheelbase).toMatchObject({ insuranceState: 'missing', found: false });
    expect(emitted).toHaveBeenCalledWith(EVENTS.INSURANCE_STATUS_CHANGED, 'buick', expect.objectContaining({ from: 'approved', to: 'missing' }));

    // Back in the account: the fresh reading replaces the missing state.
    listings.mockResolvedValue(WB);
    await wheelbaseInsuranceService.sync(new Date(t0.getTime() + 50 * HOUR));
    wb = (await VehicleModel.findById('buick').lean())!.wheelbase!;
    expect(wb).toMatchObject({ insuranceState: 'approved', found: true });
    expect(wb.missingSince).toBeUndefined();
  });

  it('a car unlisted in Wheelbase disappears for guests and cannot be booked, and comes back when relisted', async () => {
    listings.mockResolvedValue(WB.map((l) => ({ ...l, live: true })));
    await VehicleModel.collection.insertOne({
      _id: 'buick' as never, year: 2024, make: 'Buick', model: 'Envista', status: 'listed', verificationStatus: 'verified', hostId: TEST_HOST_ID, deletedAt: null,
      pricing: { dailyPrice: 50 }, location: { type: 'Point', coordinates: [-96.8, 32.78], city: 'Dallas', state: 'TX' },
    });
    await wheelbaseInsuranceService.link('buick', 504956);
    expect((await searchService.recommendFor('nobody')).map((v) => v._id)).toEqual(['buick']);

    listings.mockResolvedValue(WB.map((l) => ({ ...l, live: l.id !== 504956 })));
    await wheelbaseInsuranceService.sync();
    const wb = (await VehicleModel.findById('buick').lean())!.wheelbase!;
    expect(wb).toMatchObject({ live: false, insuranceState: 'approved', found: true });
    expect(insuranceStatusOf(wb)).toBe('unlisted');
    expect(await searchService.recommendFor('nobody')).toEqual([]);
    expect(await vehicleService.getForViewer(undefined, 'buick')).toMatchObject({ bookable: false });
    await expect(wheelbaseInsuranceService.assertInsurable('buick', 'guest', new Date())).rejects.toThrow('isn’t available to book');

    // Even with the insurance rule off, Wheelbase's own listing switch decides.
    insuranceCfg = { requireApproved: false };
    expect(await searchService.recommendFor('nobody')).toEqual([]);

    listings.mockResolvedValue(WB.map((l) => ({ ...l, live: true })));
    await wheelbaseInsuranceService.sync();
    expect(insuranceStatusOf((await VehicleModel.findById('buick').lean())!.wheelbase)).toBe('approved');
    expect((await searchService.recommendFor('nobody')).map((v) => v._id)).toEqual(['buick']);
  });

  it('an outage changes no car, is recorded, and alerts staff once when it lasts too long', async () => {
    insuranceCfg = { staleAlertHours: 24 };
    const emitted = jest.spyOn(eventBus, 'emit');
    listings.mockResolvedValue(WB);
    await car('buick', 2024, 'Buick', 'Envista');
    await wheelbaseInsuranceService.link('buick', 504956);
    const t0 = new Date('2026-11-01T00:00:00Z');
    await wheelbaseInsuranceService.sync(t0);

    listings.mockRejectedValue(new Error('down'));
    await expect(wheelbaseInsuranceService.sync(new Date(t0.getTime() + 6 * HOUR))).resolves.toEqual({ error: 'unreachable' });
    expect((await VehicleModel.findById('buick').lean())!.wheelbase).toMatchObject({ insuranceState: 'approved' });
    expect(await WheelbaseSyncStateModel.findById('wheelbase').lean()).toMatchObject({ lastError: 'unreachable' });
    expect(emitted).not.toHaveBeenCalledWith(EVENTS.INSURANCE_SYNC_STALE, expect.anything(), expect.anything());

    await wheelbaseInsuranceService.sync(new Date(t0.getTime() + 24 * HOUR));
    await wheelbaseInsuranceService.sync(new Date(t0.getTime() + 30 * HOUR));
    expect(emitted.mock.calls.filter(([name]) => name === EVENTS.INSURANCE_SYNC_STALE)).toHaveLength(1);

    // A good read clears the error and re-arms the alert.
    listings.mockResolvedValue(WB);
    await wheelbaseInsuranceService.sync(new Date(t0.getTime() + 31 * HOUR));
    const state = await WheelbaseSyncStateModel.findById('wheelbase').lean();
    expect(state?.lastError).toBeUndefined();
    expect(state?.staleAlertedAt).toBeUndefined();
  });

  it('with no account number, records that Wheelbase is not set up', async () => {
    insuranceCfg = { wheelbaseDealerId: '' };
    await expect(wheelbaseInsuranceService.sync()).resolves.toEqual({ skipped: 'no_dealer' });
    expect(listings).not.toHaveBeenCalled();
    expect(await WheelbaseSyncStateModel.findById('wheelbase').lean()).toMatchObject({ lastError: 'not_set_up' });
  });
});

describe('what guests and hosts see', () => {
  const insuredCar = (id: string, insuranceState?: string, hostId = TEST_HOST_ID) =>
    VehicleModel.collection.insertOne({
      _id: id as never, status: 'listed', verificationStatus: 'verified', hostId, deletedAt: null,
      year: 2024, make: 'Buick', model: 'Envista', pricing: { dailyPrice: 50, currency: 'USD' },
      listing: { instantBook: true, cancellationPolicy: 'flexible', minTripHours: 1, maxTripHours: 720 },
      location: { type: 'Point', coordinates: [-96.8, 32.78], city: 'Dallas', state: 'TX' },
      ...(insuranceState ? { wheelbase: { rentalId: 1, name: 'Car', linkedBy: 'admin', insuranceState, found: true, syncedAt: new Date() } } : {}),
    });

  it('guests only see the cars they could book (unlinked cars book on CatoDrive checkout), and see every car once the rule is off', async () => {
    await insuredCar('approved', 'approved');
    await insuredCar('pending', 'pending');
    await insuredCar('unlinked');
    expect((await searchService.recommendFor('nobody')).map((v) => v._id).sort()).toEqual(['approved', 'unlinked']);

    insuranceCfg = { requireApproved: false };
    expect((await searchService.recommendFor('nobody')).map((v) => v._id).sort()).toEqual(['approved', 'pending', 'unlinked']);
  });

  it('a guest on a direct link is told whether the car can be booked', async () => {
    await insuredCar('approved', 'approved');
    await insuredCar('pending', 'pending');
    expect(await vehicleService.getForViewer(undefined, 'approved')).toMatchObject({ bookable: true, insurance: { approved: true } });
    expect(await vehicleService.getForViewer(undefined, 'pending')).toMatchObject({ bookable: false });
  });

  it('the car page says checkout is on Wheelbase for a linked car, and on CatoDrive for a car with no Wheelbase listing', async () => {
    await insuredCar('approved', 'approved');
    await insuredCar('unlinked');
    const on = jest.spyOn(wheelbaseInsuranceService, 'booksThroughWheelbase').mockResolvedValue(true);
    insuranceCfg = { requireApproved: false };
    expect(await vehicleService.getForViewer(undefined, 'approved')).toMatchObject({ bookable: true, wheelbaseBooking: { rentalId: 1 } });
    expect(await vehicleService.getForViewer(undefined, 'unlinked')).toMatchObject({ bookable: true, wheelbaseBooking: null });
    expect(JSON.stringify(await vehicleService.getForViewer(undefined, 'approved'))).not.toContain('dealerId');

    on.mockResolvedValue(false);
    expect(await vehicleService.getForViewer(undefined, 'unlinked')).toMatchObject({ bookable: true, wheelbaseBooking: null });
  });

  it('refuses a card checkout while a Wheelbase dealer is set, even with bookings switched on', async () => {
    await insuredCar('approved', 'approved');
    const real = await platformConfigService.get();
    jest.spyOn(platformConfigService, 'get').mockImplementation(async () => ({
      ...real,
      booking: { ...real.booking, guestBookingsEnabled: true },
      insurance: { ...real.insurance, wheelbaseDealerId: '1' },
    }));
    const start = new Date(Date.now() + 72 * HOUR).toISOString();
    const end = new Date(Date.now() + 96 * HOUR).toISOString();
    jest.spyOn(wheelbaseInsuranceService, 'booksThroughWheelbase').mockResolvedValue(true);
    await expect(bookingService.create('g', { vehicleId: 'approved', start, end } as never)).rejects.toMatchObject({ code: 'BOOK_ON_WHEELBASE' });
    expect(await BookingModel.countDocuments()).toBe(0);
  });

  it('a car with no Wheelbase listing books on CatoDrive checkout only once the guest confirms their own insurance', async () => {
    await insuredCar('unlinked');
    const real = await platformConfigService.get();
    jest.spyOn(platformConfigService, 'get').mockImplementation(async () => ({
      ...real,
      booking: { ...real.booking, guestBookingsEnabled: true },
      insurance: { ...real.insurance, wheelbaseDealerId: '1' },
    }));
    jest.spyOn(wheelbaseInsuranceService, 'booksThroughWheelbase').mockResolvedValue(true);
    const start = new Date(Date.now() + 72 * HOUR).toISOString();
    const end = new Date(Date.now() + 96 * HOUR).toISOString();
    await expect(bookingService.create('g', { vehicleId: 'unlinked', start, end } as never)).rejects.toMatchObject({ code: 'OWN_INSURANCE_REQUIRED' });
    expect(await BookingModel.countDocuments()).toBe(0);
  });

  it('a host sees only its own cars, each with its status', async () => {
    await insuredCar('mine-ok', 'approved');
    await insuredCar('mine-unlinked');
    await insuredCar('theirs', 'approved', 'host-other');
    const r = await wheelbaseInsuranceService.forHost(TEST_HOST_ID);
    expect(r.cars.map((c) => [c.id, c.insurance, c.bookable]).sort()).toEqual([
      ['mine-ok', 'approved', true],
      ['mine-unlinked', 'not_linked', true],
    ]);
  });

  it('HQ sees every car with its host, and can narrow to one host', async () => {
    listings.mockResolvedValue(WB);
    await insuredCar('mine-ok', 'approved');
    await insuredCar('theirs', 'approved', 'host-other');
    const all = await wheelbaseInsuranceService.overview();
    expect(all.cars).toHaveLength(2);
    expect(all.cars.find((c) => c._id === 'mine-ok')!.host).toMatchObject({ id: TEST_HOST_ID, name: 'Test Fleet' });
    expect(all.listings[0]).not.toHaveProperty('details');
    const one = await wheelbaseInsuranceService.overview({ hostId: TEST_HOST_ID });
    expect(one.cars.map((c) => c._id)).toEqual(['mine-ok']);
  });

  it('finds the trips still to start on a car, so staff can move them', async () => {
    const soon = new Date(Date.now() + 48 * HOUR);
    const base = { guestId: 'g', hostId: TEST_HOST_ID, vehicleId: 'car-x' };
    await BookingModel.collection.insertMany([
      { _id: 'b1' as never, code: 'CC-1', status: 'paid', period: { start: soon, end: new Date(soon.getTime() + 24 * HOUR) }, ...base },
      { _id: 'b2' as never, code: 'CC-2', status: 'cancelled_guest', period: { start: soon, end: soon }, ...base },
      { _id: 'b3' as never, code: 'CC-3', status: 'in_progress', period: { start: new Date(Date.now() - HOUR), end: soon }, ...base },
    ]);
    expect((await wheelbaseInsuranceService.upcomingTrips('car-x')).map((t) => t.code)).toEqual(['CC-1']);
  });
});

describe('insurance rules at booking', () => {
  const pickup = new Date('2026-10-10T15:00:00Z');
  const insured = (minRenterAge: number, insuranceState = 'approved') =>
    VehicleModel.collection.insertOne({
      _id: 'car' as never, status: 'listed', deletedAt: null,
      wheelbase: { rentalId: 1, name: 'Car', linkedBy: 'admin', insuranceState, minRenterAge, found: true, syncedAt: new Date() },
    });
  const guest = (dob: string, verifiedDob?: string) =>
    Promise.all([
      UserModel.collection.insertOne({ _id: 'g' as never, email: 'g@x.com', dateOfBirth: dob }),
      verifiedDob ? KycModel.collection.insertOne({ userId: 'g', status: 'approved', verifiedDob: new Date(verifiedDob) } as never) : null,
    ]);

  it('refuses a driver younger than the car’s minimum, judged at pickup', async () => {
    await insured(25);
    await guest('2002-01-01'); // 24 at pickup
    await expect(wheelbaseInsuranceService.assertInsurable('car', 'g', pickup)).rejects.toMatchObject({ code: 'RENTER_TOO_YOUNG' });
  });

  it('prefers the verified ID’s date of birth over the profile', async () => {
    await insured(21);
    await guest('1990-01-01', '2008-01-01'); // profile says 36, ID says 18
    await expect(wheelbaseInsuranceService.assertInsurable('car', 'g', pickup)).rejects.toMatchObject({ code: 'RENTER_TOO_YOUNG' });
  });

  it('passes an old-enough driver on an approved car', async () => {
    await insured(21);
    await guest('1990-01-01');
    await expect(wheelbaseInsuranceService.assertInsurable('car', 'g', pickup)).resolves.toBeUndefined();
  });

  it('refuses a car that is not approved, or not linked at all', async () => {
    await insured(21, 'pending');
    await guest('1990-01-01');
    await expect(wheelbaseInsuranceService.assertInsurable('car', 'g', pickup)).rejects.toMatchObject({ code: 'INSURANCE_NOT_APPROVED' });
    await expect(wheelbaseInsuranceService.assertInsurable('no-such-car', 'g', pickup)).rejects.toMatchObject({ code: 'INSURANCE_NOT_APPROVED' });
  });
});
