const listings = jest.fn();
jest.mock('../infrastructure/wheelbase.client', () => ({ fetchDealerListings: (...a: unknown[]) => listings(...a) }));
const api = { vehiclesReport: jest.fn() };
jest.mock('../infrastructure/wheelbase-api.client', () => {
  const actual = jest.requireActual('../infrastructure/wheelbase-api.client');
  return { ...actual, wheelbaseApi: api, wheelbaseApiConfigured: () => true };
});

import { wheelbaseInsuranceService, insuranceStatusOf } from './wheelbase-insurance.service';
import { wheelbaseBookingService } from './wheelbase-booking.service';
import { WheelbaseSyncStateModel } from '../infrastructure/wheelbase-sync-state.model';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { platformConfigService } from '../../platform-config/application/platform-config.service';
import { searchService } from '../../search/application/search.service';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

const HOUR = 3_600_000;
const LISTING = { id: 504956, name: '2024 Buick Envista', year: 2024, make: 'Buick', model: 'Envista', insuranceState: 'approved', live: true, details: {} };
const row = (id: number, status: 'published' | 'unpublished', name = 'Buick Envista') => ({ id, name, status, location: { id: 9, name: 'Main Location' } });

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
let syncTrips: jest.SpyInstance;
beforeEach(async () => {
  await clearTestDb();
  jest.restoreAllMocks();
  listings.mockReset();
  api.vehiclesReport.mockReset();
  const real = await platformConfigService.get();
  jest.spyOn(platformConfigService, 'get').mockImplementation(async () => ({ ...real, insurance: { ...real.insurance, wheelbaseDealerId: '1', missingGraceHours: 48, importListings: false } }));
  jest.spyOn(wheelbaseInsuranceService, 'syncCalendars').mockResolvedValue();
  syncTrips = jest.spyOn(wheelbaseInsuranceService, 'syncTrips').mockResolvedValue();
  await VehicleModel.collection.insertOne({
    _id: 'buick' as never, year: 2024, make: 'Buick', model: 'Envista', status: 'listed', verificationStatus: 'verified', hostId: 'h', deletedAt: null,
    pricing: { dailyPrice: 50 }, location: { type: 'Point', coordinates: [-96.8, 32.78], city: 'Dallas', state: 'TX' },
    wheelbase: { rentalId: 504956, name: 'Buick', linkedBy: 'admin', insuranceState: 'approved', found: true, live: true, syncedAt: new Date() },
  });
});

const wb = async () => (await VehicleModel.findById('buick').lean())!.wheelbase!;

describe('the Wheelbase fleet read', () => {
  it('counts every car and lists the unpublished ones', async () => {
    listings.mockResolvedValue([LISTING]);
    api.vehiclesReport.mockResolvedValue([row(504956, 'published', 'Ford Bronco'), { ...row(2, 'unpublished', 'Kia Seltos'), days_unpublished: 40 }, { id: 3, name: 'Old van', status: 'archived' }]);
    const now = new Date('2026-12-05T10:00:00Z');
    await wheelbaseInsuranceService.sync(now);
    const state = await WheelbaseSyncStateModel.findById('wheelbase').lean();
    expect(state!.fleet).toEqual({ at: now, total: 2, published: 1, unpublished: [{ id: 2, name: 'Kia Seltos', location: 'Main Location', days: 40 }] });
  });

  it('a car unpublished in the fleet report is hidden at once, even when search leaves it out', async () => {
    listings.mockResolvedValue([]);
    api.vehiclesReport.mockResolvedValue([row(504956, 'unpublished')]);
    await wheelbaseInsuranceService.sync();
    expect(await wb()).toMatchObject({ found: true, live: false, insuranceState: 'approved' });
    expect(insuranceStatusOf(await wb())).toBe('unlisted');
    expect(await searchService.recommendFor('nobody')).toEqual([]);
  });

  it('the fleet report overrides search on whether the car is listed', async () => {
    listings.mockResolvedValue([LISTING]);
    api.vehiclesReport.mockResolvedValue([row(504956, 'unpublished')]);
    await wheelbaseInsuranceService.sync();
    expect(await wb()).toMatchObject({ live: false });
  });

  it('when search is down, the fleet report keeps cars present and bookings still sync', async () => {
    listings.mockRejectedValue(new Error('error code: 1005'));
    api.vehiclesReport.mockResolvedValue([row(504956, 'published')]);
    const t0 = new Date('2026-12-05T10:00:00Z');
    for (const h of [0, 24, 49]) await wheelbaseInsuranceService.sync(new Date(t0.getTime() + h * HOUR));
    expect(await wb()).toMatchObject({ found: true, live: true, insuranceState: 'approved' });
    expect((await searchService.recommendFor('nobody')).map((v) => v._id)).toEqual(['buick']);
    expect(syncTrips).toHaveBeenCalledTimes(3);
    expect(await WheelbaseSyncStateModel.findById('wheelbase').lean()).toMatchObject({ lastError: 'search_unreachable' });
  });

  it('a car gone from both sources is missing; from one only, it stays', async () => {
    listings.mockResolvedValue([LISTING]);
    api.vehiclesReport.mockResolvedValue([row(504956, 'published'), row(7, 'published')]);
    await wheelbaseInsuranceService.sync();
    expect(await wb()).toMatchObject({ found: true });

    api.vehiclesReport.mockResolvedValue([row(7, 'published')]);
    listings.mockResolvedValue([]);
    await wheelbaseInsuranceService.sync();
    expect(await wb()).toMatchObject({ found: false });
  });

  it('a fleet report whose ids match no linked car is ignored rather than hiding the fleet', async () => {
    listings.mockResolvedValue([LISTING]);
    api.vehiclesReport.mockResolvedValue([row(1, 'unpublished'), row(2, 'unpublished')]);
    await wheelbaseInsuranceService.sync();
    expect(await wb()).toMatchObject({ found: true, live: true });
  });

  it('with both sources down, nothing changes, the outage is recorded, and bookings are still tried', async () => {
    listings.mockRejectedValue(new Error('down'));
    api.vehiclesReport.mockRejectedValue(new Error('down'));
    await expect(wheelbaseInsuranceService.sync()).resolves.toEqual({ error: 'unreachable' });
    expect(await wb()).toMatchObject({ found: true, live: true, insuranceState: 'approved' });
    expect(await WheelbaseSyncStateModel.findById('wheelbase').lean()).toMatchObject({ lastError: 'unreachable' });
    expect(syncTrips).toHaveBeenCalledTimes(1);
  });

  it('booking steps run in order and one failing step never stops the rest', async () => {
    syncTrips.mockRestore();
    const steps = ['instantApprove', 'fillMoneyRecords', 'syncDeposits', 'syncBookingDetails'] as const;
    jest.spyOn(wheelbaseBookingService, 'syncBookings').mockResolvedValue({ bookings: 2 } as never);
    const spies = steps.map((s) => jest.spyOn(wheelbaseBookingService, s).mockResolvedValue(undefined as never));
    spies[1].mockRejectedValue(new Error('boom'));
    const out = { bookings: null } as never as { bookings: number | null };
    await wheelbaseInsuranceService.syncTrips(new Date(), out as never);
    expect(out.bookings).toBe(2);
    for (const s of spies) expect(s).toHaveBeenCalledTimes(1);
  });
});
