const geocode = jest.fn();
jest.mock('../../maps/infrastructure/maps.provider', () => ({ mapsProvider: { geocode: (q: string) => geocode(q) } }));
jest.mock('../../../infrastructure/cache/kv-store', () => ({ kv: () => ({ get: async () => null, set: async () => undefined }) }));
const sent: { title: string; body: string }[] = [];
jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async (n: { title: string; body: string }) => { sent.push(n); }) } }));
const ops: { title: string }[] = [];
jest.mock('../../notifications/application/notify-house-fleet', () => ({ notifyHouseFleet: jest.fn(async (n: { title: string }) => { ops.push(n); }) }));
jest.mock('../../users/infrastructure/user.repository', () => ({ userRepository: { findByAnyRole: jest.fn(async () => [{ _id: 'ops1' }]) } }));

import { checkCustomDelivery, milesBetween } from './custom-delivery';
import { deliveryAlertsService } from './delivery-alerts.service';
import { BookingModel } from '../infrastructure/booking.model';
import { connectTestDb, disconnectTestDb } from '../../../testing/mongo';

const car = { coordinates: [-96.797, 32.7767] as [number, number] };
const near = { lat: 32.95, lng: -96.82 };
const far = { lat: 30.27, lng: -97.74 };

describe('custom delivery radius', () => {
  beforeEach(() => geocode.mockReset());

  it('measures miles', () => {
    expect(Math.round(milesBetween({ lat: 32.7767, lng: -96.797 }, far))).toBeGreaterThan(150);
  });

  it('accepts a nearby drop-off and uses it for the pick-up too', async () => {
    geocode.mockResolvedValue([near]);
    const r = await checkCustomDelivery(car, 20, { address: '123 Main St, Plano TX' });
    expect(r).toEqual({ drop: near, collect: near, unchecked: false });
  });

  it('refuses an address outside the radius, for either leg', async () => {
    geocode.mockImplementation(async (q: string) => [q.includes('Austin') ? far : near]);
    await expect(checkCustomDelivery(car, 20, { address: '1 Congress Ave, Austin TX' })).rejects.toThrow('within 20 miles');
    await expect(checkCustomDelivery(car, 20, { address: '123 Main St, Plano TX', returnAddress: '1 Congress Ave, Austin TX' })).rejects.toThrow('pick-up address');
  });

  it('never blocks the guest when the map cannot place the address; staff confirm it', async () => {
    geocode.mockRejectedValue(new Error('maps down'));
    expect(await checkCustomDelivery(car, 20, { address: 'Somewhere' })).toMatchObject({ drop: null, unchecked: true });
  });
});

describe('delivery team alerts', () => {
  beforeAll(connectTestDb);
  afterAll(disconnectTestDb);
  beforeEach(async () => { sent.length = 0; ops.length = 0; await BookingModel.deleteMany({}); });

  const trip = (id: string, startInH: number, endInH: number) => BookingModel.collection.insertOne({
    _id: id, code: `CATODRIVE-${id}`, status: 'paid', guestId: 'g', hostId: 'h', vehicleId: 'v',
    period: { start: new Date(Date.now() + startInH * 3_600_000), end: new Date(Date.now() + endInH * 3_600_000) },
    delivery: { mode: 'home', address: '123 Main St, Plano TX', returnAddress: '9 Oak Ln, Frisco TX' },
  } as never);

  it('tells the team the whole job when a delivery trip is booked', async () => {
    await trip('A1', 48, 96);
    await deliveryAlertsService.onConfirmed('A1');
    expect(sent[0].body).toMatch(/Drop off .* at 123 Main St, Plano TX\. Pick up .* from 9 Oak Ln, Frisco TX\./);
    expect(ops).toHaveLength(1);
  });

  it('reminds once about 3 hours before drop-off and again before pick-up', async () => {
    await trip('B1', 2, 50);
    await trip('C1', -48, 2);
    await trip('D1', 10, 60);
    expect(await deliveryAlertsService.sweep()).toBe(2);
    expect(sent.map((s) => s.title).join('|')).toMatch(/Drop off CATODRIVE-B1.*\|Pick up CATODRIVE-C1/);
    expect(await deliveryAlertsService.sweep()).toBe(0);
  });
});
