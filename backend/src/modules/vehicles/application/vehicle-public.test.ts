jest.mock('../../notifications/application/notification.service', () => ({
  notificationService: { send: jest.fn().mockResolvedValue({}) },
}));

import { vehicleService } from './vehicle.service';
import { marketDaily, toPublicVehicle } from './vehicle-public';
import { VehicleModel } from '../infrastructure/vehicle.model';
import { HostModel } from '../../hosts/infrastructure/host.model';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(clearTestDb);

const raw = {
  _id: 'veh-1',
  hostId: 'host-1',
  make: 'Honda',
  model: 'Civic',
  year: 2022,
  vin: '1HGCM82633A004352',
  registrationNumber: 'ABC-123',
  pickup: { instructions: 'Bay 44', spotPhotoUrl: 'https://x/p.jpg', accessCode: '4417' },
  location: { type: 'Point', coordinates: [-97.743061, 30.267153], address: '12 Oak St', city: 'Austin', state: 'TX' },
  status: 'listed',
  verificationStatus: 'verified',
  deletedAt: null,
};

async function seed() {
  await HostModel.collection.insertOne({ _id: 'host-1', userId: 'user-1', displayName: 'H', deletedAt: null } as never);
  await VehicleModel.collection.insertOne({ ...raw, photos: [], listing: {}, pricing: {} } as never);
}

describe('public vehicle projection', () => {
  it('drops codes, plate, VIN and the street address, and blurs the coordinates', () => {
    const out = JSON.stringify(toPublicVehicle(raw as never));
    for (const secret of ['4417', 'ABC-123', '1HGCM82633A004352', 'p.jpg', '12 Oak St', '-97.743061', '30.267153']) {
      expect(out).not.toContain(secret);
    }
    const pub = toPublicVehicle(raw as never) as typeof raw;
    expect(pub.location).toMatchObject({ coordinates: [-97.74, 30.27], address: 'Austin, TX', city: 'Austin' });
  });

  it('serves the full document to the owning host and the projection to everyone else', async () => {
    await seed();
    expect((await vehicleService.getForViewer({ userId: 'user-1', permissions: [] }, 'veh-1')).pickup?.accessCode).toBe('4417');
    for (const viewer of [undefined, { userId: 'user-2', permissions: [] }]) {
      const v = await vehicleService.getForViewer(viewer, 'veh-1');
      expect(JSON.stringify(v)).not.toMatch(/4417|ABC-123|1HGCM82633A004352|12 Oak St/);
    }
  });
});

describe('editing a verified car', () => {
  it('sends it back for review when the plate changes, and leaves it live for a price-only edit', async () => {
    await seed();
    await vehicleService.update('user-1', 'veh-1', { listing: { title: 'New title' } } as never);
    expect(await vehicleService.isBookable('veh-1')).toBe(true);

    const v = await vehicleService.update('user-1', 'veh-1', { registrationNumber: 'ZZZ-999' } as never);
    expect(v).toMatchObject({ status: 'pending_verification', verificationStatus: 'pending' });
    expect(await vehicleService.isBookable('veh-1')).toBe(false);
  });
});

describe('Dallas price comparison', () => {
  const day = 86_400_000;
  const car = (market: number, checkedDaysAgo = 1, own = 7500) => ({
    pricing: { dailyPrice: own },
    marketPrice: { dailyPrice: market, source: 'Checked 3 rental sites', checkedAt: new Date(Date.now() - checkedDaysAgo * day), setBy: 'user-1' },
  });

  it('shows the area price only while it is higher, within 1.5x and checked in the last 90 days', () => {
    expect(marketDaily(car(8500) as never)).toBe(8500);
    expect(marketDaily(car(7500) as never)).toBeUndefined();
    expect(marketDaily(car(11300) as never)).toBeUndefined();
    expect(marketDaily(car(8500, 91) as never)).toBeUndefined();
    // The owner lowering their own price later past the cap hides it too.
    expect(marketDaily(car(8500, 1, 5000) as never)).toBeUndefined();
  });

  it('gives guests the price but never the owner note on where it came from', () => {
    const pub = toPublicVehicle({ ...raw, ...car(8500) } as never) as Record<string, unknown>;
    expect(pub.marketDaily).toBe(8500);
    expect(JSON.stringify(pub)).not.toContain('rental sites');
  });

  it('lets only the owner set it, needs a source, and rejects prices that are not above theirs or are too high', async () => {
    await seed();
    await VehicleModel.updateOne({ _id: 'veh-1' }, { 'pricing.dailyPrice': 7500 });
    await expect(vehicleService.setMarketPrice('user-2', 'veh-1', { dailyPrice: 8500, source: 'Checked 3 rental sites' })).rejects.toThrow(/own/);
    await expect(vehicleService.setMarketPrice('user-1', 'veh-1', { dailyPrice: 7000, source: 'Checked 3 rental sites' })).rejects.toThrow(/higher/);
    await expect(vehicleService.setMarketPrice('user-1', 'veh-1', { dailyPrice: 20000, source: 'Checked 3 rental sites' })).rejects.toThrow(/at most/);
    const v = await vehicleService.setMarketPrice('user-1', 'veh-1', { dailyPrice: 8500, source: 'Checked 3 rental sites' });
    expect(v.marketPrice).toMatchObject({ dailyPrice: 8500, source: 'Checked 3 rental sites', setBy: 'user-1' });
    expect((await vehicleService.getForViewer(undefined, 'veh-1')) as unknown as { marketDaily: number }).toMatchObject({ marketDaily: 8500 });
    const cleared = await vehicleService.setMarketPrice('user-1', 'veh-1', { dailyPrice: null });
    expect(cleared.marketPrice).toBeUndefined();
  });
});
