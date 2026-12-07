jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async () => undefined) } }));

import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';
import { startTestApi, tokenFor, type TestApi } from '../../../testing/http';
import { seedHost, seedUser, seedVehicle } from '../../../testing/fixtures';
import { HostStaffModel } from '../../hosts/infrastructure/host-staff.model';
import { WheelbaseReservationModel } from '../infrastructure/wheelbase-reservation.model';

let api: TestApi;
beforeAll(async () => {
  await connectTestDb();
  api = await startTestApi();
});
afterAll(async () => {
  await api.close();
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(clearTestDb);

const DAY = 86_400_000;
async function fleet() {
  const owner = await seedHost();
  const vehicleId = await seedVehicle(owner.hostId);
  const reservation = async (id: string) =>
    WheelbaseReservationModel.collection.insertOne({
      _id: id as never, hostId: owner.hostId, vehicleId, userId: 'g1', rentalId: 1, status: 'returned', state: 'completed',
      period: { start: new Date(Date.now() - 3 * DAY), end: new Date(Date.now() - DAY) },
    });
  const captain = async (abilities: string[], hostId = owner.hostId, vehicleIds: string[] = []) => {
    const userId = await seedUser();
    await HostStaffModel.create({ hostId, userId, email: `${userId}@example.com`, name: 'Sam Reed', abilities, vehicleIds, status: 'active', invitedAt: new Date(), acceptedAt: new Date() });
    return tokenFor(userId);
  };
  return { owner, vehicleId, reservation, captain, ownerToken: await tokenFor(owner.userId, ['guest', 'host']) };
}

const report = (id: string, token: string) => api.call('POST', `/wheelbase/host/bookings/${id}/claim`, { token, body: { description: 'Scrape on the rear bumper' } });

describe('Wheelbase host tools: who may use them', () => {
  it('the fleet owner, with no extra permission, reports damage on their trip', async () => {
    const f = await fleet();
    await f.reservation('5001');
    const res = await report('5001', f.ownerToken);
    expect(res.status).toBe(200);
    expect(await WheelbaseReservationModel.findById('5001').lean()).toMatchObject({ claim: { status: 'reported' } });
  });

  it('a Captain with the incident ability on that car may report; one without it, or from another fleet, may not', async () => {
    const f = await fleet();
    await f.reservation('5002');
    expect((await report('5002', await f.captain(['trip:view']))).status).toBe(403);
    expect((await report('5002', await f.captain(['incident:report'], f.owner.hostId, ['another-car']))).status).toBe(403);
    const other = await seedHost();
    expect((await report('5002', await f.captain(['incident:report'], other.hostId))).status).toBe(403);
    expect((await report('5002', await f.captain(['incident:report']))).status).toBe(200);
  });

  it('refuses a guest and a host who doesn’t own the trip', async () => {
    const f = await fleet();
    await f.reservation('5003');
    expect((await report('5003', await tokenFor(await seedUser()))).status).toBe(403);
    const other = await seedHost();
    expect((await report('5003', await tokenFor(other.userId, ['guest', 'host']))).status).toBe(403);
    expect((await report('9999', f.ownerToken)).status).toBe(404);
  });

  it('keeps pricing and the car list for the owner only', async () => {
    const f = await fleet();
    const token = await f.captain(['calendar:manage', 'trip:view', 'incident:report']);
    const cars = await api.call('GET', '/wheelbase/host/cars', { token });
    expect(cars.status).toBe(403);
    const rules = await api.call('GET', `/wheelbase/host/cars/${f.vehicleId}/price-rules`, { token });
    expect(rules.status).toBe(403);
  });

  it('shows the owner their own Wheelbase money only: earned on ended trips, booked ahead, paid out', async () => {
    const f = await fleet();
    const other = await seedHost();
    const row = (id: string, over: Record<string, unknown>) => WheelbaseReservationModel.collection.insertOne({
      _id: id as never, hostId: f.owner.hostId, vehicleId: f.vehicleId, userId: 'g1', rentalId: 1, status: 'returned', state: 'completed',
      period: { start: new Date(Date.now() - 3 * DAY), end: new Date(Date.now() - DAY) }, amountCents: 20000, money: { payoutCents: 18000, refundedCents: 0 }, ...over,
    });
    await row('1', {});
    await row('2', { status: 'approved', state: 'active', period: { start: new Date(Date.now() + DAY), end: new Date(Date.now() + 3 * DAY) }, amountCents: 15000, money: { payoutCents: 0 } });
    await row('3', { status: 'draft', state: 'pending', amountCents: 9999, money: {} });
    await row('4', { status: 'cancelled_renter', state: 'cancelled', amountCents: 5000, money: { payoutCents: 0, refundedCents: 5000 } });
    await row('5', { hostId: other.hostId, amountCents: 77777, money: { payoutCents: 77777 } });

    const res = await api.call<{ trips: { reservationId: string; status: string }[]; monthly: { cents: number }[] }>('GET', '/wheelbase/host/earnings', { token: f.ownerToken });
    expect(res.status).toBe(200);
    const data = res.body.data!;
    expect(data).toMatchObject({ earnedCents: 20000, completedTrips: 1, aheadCents: 15000, aheadTrips: 1, paidOutCents: 18000, refundedCents: 5000 });
    expect(data.trips.map((t) => [t.reservationId, t.status])).toEqual([['2', 'upcoming'], ['1', 'completed']]);
    expect(data.monthly).toHaveLength(12);
    expect(data.monthly.reduce((s, m) => s + m.cents, 0)).toBe(20000);

    const captain = await f.captain(['trip:view']);
    expect((await api.call('GET', '/wheelbase/host/earnings', { token: captain })).status).toBe(403);
  });
});
