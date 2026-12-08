const api = { updateListing: jest.fn() };
let apiOn = true;
jest.mock('../infrastructure/wheelbase-api.client', () => {
  const actual = jest.requireActual('../infrastructure/wheelbase-api.client');
  return { ...actual, wheelbaseApi: api, wheelbaseApiConfigured: () => apiOn };
});

import { WheelbaseApiError } from '../infrastructure/wheelbase-api.client';
import { wheelbaseChanges } from './wheelbase-listing-push';
import { vehicleService } from '../../vehicles/application/vehicle.service';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { HostModel } from '../../hosts/infrastructure/host.model';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});

const OWNER = 'fleet-user';
const car = (linkedBy?: 'import' | 'admin') =>
  VehicleModel.collection.insertOne({
    _id: 'car' as never, hostId: 'host-1', year: 2024, make: 'Buick', model: 'Envista', status: 'listed', verificationStatus: 'verified', deletedAt: null,
    pricing: { dailyPrice: 5000, currency: 'USD' }, listing: { title: 'Buick Envista', description: 'Old words' },
    photos: [{ url: 'https://x/1.jpg', key: 'k1', isCover: true }],
    location: { type: 'Point', coordinates: [-96.8, 32.78], city: 'Dallas', address: '1 Main St' },
    ...(linkedBy ? { wheelbase: { rentalId: 504956, name: 'Buick', linkedBy, insuranceState: 'approved', found: true, syncedAt: new Date() } } : {}),
  });
const saved = async () => (await VehicleModel.findById('car').lean())!;

beforeEach(async () => {
  await clearTestDb();
  await HostModel.collection.insertOne({ _id: 'host-1', userId: OWNER, displayName: 'Fleet' } as never);
  api.updateListing.mockReset().mockResolvedValue({});
  apiOn = true;
});

describe('fleet ops edits reach Wheelbase', () => {
  it('sends only what Wheelbase holds: price on every linked car, words only on imported cars', () => {
    const base = { pricing: { dailyPrice: 5000 }, listing: { title: 'A', description: 'B' } } as never;
    expect(wheelbaseChanges({ ...(base as object), wheelbase: { rentalId: 1, linkedBy: 'admin' } } as never, { title: 'New', dailyPrice: 6000 })).toEqual({ price_per_day: 6000 });
    expect(wheelbaseChanges({ ...(base as object), wheelbase: { rentalId: 1, linkedBy: 'import' } } as never, { title: 'New', description: 'C', dailyPrice: 5000 })).toEqual({ name: 'New', description: 'C' });
    expect(wheelbaseChanges(base, { dailyPrice: 9000 })).toEqual({});
  });

  it('a price change on a linked car goes to Wheelbase, then is saved', async () => {
    await car('admin');
    await vehicleService.updatePricing(OWNER, 'car', { dailyPrice: 6500 });
    expect(api.updateListing).toHaveBeenCalledWith(504956, { price_per_day: 6500 });
    expect((await saved()).pricing.dailyPrice).toBe(6500);
  });

  it('title and description of an imported car go to Wheelbase with the edit', async () => {
    await car('import');
    await vehicleService.update(OWNER, 'car', { listing: { title: 'Buick Envista Preferred', description: 'New words' } } as never);
    expect(api.updateListing).toHaveBeenCalledWith(504956, { name: 'Buick Envista Preferred', description: 'New words' });
    expect((await saved()).listing).toMatchObject({ title: 'Buick Envista Preferred', description: 'New words' });
  });

  it('when Wheelbase refuses, nothing is saved here either', async () => {
    await car('admin');
    api.updateListing.mockRejectedValue(new WheelbaseApiError(422, 'price too low'));
    await expect(vehicleService.updatePricing(OWNER, 'car', { dailyPrice: 100 })).rejects.toMatchObject({ code: 'WHEELBASE_REFUSED' });
    expect((await saved()).pricing.dailyPrice).toBe(5000);
  });

  it('without the Wheelbase key, a linked car’s price is changed in Wheelbase, not here', async () => {
    apiOn = false;
    await car('admin');
    await expect(vehicleService.updatePricing(OWNER, 'car', { dailyPrice: 6500 })).rejects.toMatchObject({ code: 'EDIT_IN_WHEELBASE' });
    expect(api.updateListing).not.toHaveBeenCalled();
  });

  it('a car not on Wheelbase, or an edit Wheelbase doesn’t hold, never calls Wheelbase', async () => {
    await car();
    await vehicleService.updatePricing(OWNER, 'car', { dailyPrice: 7000 });
    await VehicleModel.deleteOne({ _id: 'car' });
    await car('admin');
    await vehicleService.update(OWNER, 'car', { listing: { title: 'Only ours' } } as never);
    expect(api.updateListing).not.toHaveBeenCalled();
  });

  it('photos of an imported car are changed in Wheelbase; other cars keep their photo tools', async () => {
    await car('import');
    await expect(vehicleService.addPhotos(OWNER, 'car', [{ url: 'https://x/2.jpg' }])).rejects.toMatchObject({ code: 'EDIT_IN_WHEELBASE' });
    await expect(vehicleService.setCoverPhoto(OWNER, 'car', 'k1')).rejects.toMatchObject({ code: 'EDIT_IN_WHEELBASE' });
    await VehicleModel.deleteOne({ _id: 'car' });
    await car('admin');
    await expect(vehicleService.setCoverPhoto(OWNER, 'car', 'k1')).resolves.toBeTruthy();
  });
});
