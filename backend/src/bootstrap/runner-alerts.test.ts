const send = jest.fn(async (_n: { userId: string; title: string; body: string; templateKey: string }) => undefined);
jest.mock('../modules/notifications/application/notification.service', () => ({ notificationService: { send } }));
jest.mock('../realtime/emitter', () => ({ realtimeEmitter: { toUser: jest.fn(), toBooking: jest.fn() }, RT: {} }));
jest.mock('../modules/insurance/application/wheelbase-mirror.service', () => ({ wheelbaseMirrorService: { closeInWheelbase: jest.fn(async () => undefined) } }));
jest.mock('../modules/payouts/application/payout.service', () => ({ payoutService: { scheduleRetainedShare: jest.fn(async () => undefined), scheduleForBooking: jest.fn(async () => undefined) } }));

import { registerEventSubscribers } from './event-subscriptions';
import { emit } from '../shared/events/event-bus';
import { EVENTS } from '../core/events/event-names';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../testing/mongo';
import { HostModel } from '../modules/hosts/infrastructure/host.model';
import { HostStaffModel } from '../modules/hosts/infrastructure/host-staff.model';
import { VehicleModel } from '../modules/vehicles/infrastructure/vehicle.model';
import { BookingModel } from '../modules/bookings/infrastructure/booking.model';
import { WheelbaseReservationModel } from '../modules/insurance/infrastructure/wheelbase-reservation.model';
import { bookingService } from '../modules/bookings/application/booking.service';

// Handlers run off the bus, so wait until notifications stop arriving rather than for a fixed time.
const flush = async () => {
  for (let seen = -1, i = 0; i < 40 && seen !== send.mock.calls.length; i++) {
    seen = send.mock.calls.length;
    await new Promise((r) => setTimeout(r, 150));
  }
};
const money = (amount: number) => ({ amount, currency: 'USD' });
const START = new Date(Date.now() + 20 * 3_600_000);
const END = new Date(Date.now() + 68 * 3_600_000);

const staff = (_id: string, over: Record<string, unknown>) =>
  HostStaffModel.collection.insertOne({ _id, hostId: 'host-1', name: _id, email: `${_id}@example.com`, abilities: ['trip:view'], vehicleIds: [], status: 'active', invitedAt: new Date(), ...over } as never);
const booking = (over: Record<string, unknown> = {}) =>
  BookingModel.collection.insertOne({
    _id: 'b1', code: 'CD-1', guestId: 'guest-1', hostId: 'host-1', vehicleId: 'car-1', period: { start: START, end: END },
    priceBreakdown: { days: 2, total: money(22000), hostEarnings: money(18000), currency: 'USD' }, status: 'paid',
    statusHistory: [{ from: 'pending_payment', to: 'paid', at: new Date(), by: 'system' }], ...over,
  } as never);
const sent = async (fire: () => void) => {
  send.mockClear();
  fire();
  await flush();
  return send.mock.calls.map(([n]) => n);
};
const to = (rows: { userId: string }[]) => rows.map((n) => n.userId).sort();

beforeAll(async () => {
  await connectTestDb();
  registerEventSubscribers();
});
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  await HostModel.collection.insertOne({ _id: 'host-1', userId: 'owner-user', displayName: 'Fleet' } as never);
  await VehicleModel.collection.insertOne({ _id: 'car-1', hostId: 'host-1', make: 'Buick', model: 'Envista', year: 2024, location: { type: 'Point', coordinates: [-95.36, 29.76], state: 'TX', address: '1 Main St' }, deletedAt: null } as never);
  await staff('s-car', { userId: 'runner-car', vehicleIds: ['car-1'] });
  await staff('s-all', { userId: 'runner-all' });
  await staff('s-other', { userId: 'runner-other', vehicleIds: ['car-2'] });
  await staff('s-off', { userId: 'runner-off', status: 'suspended' });
  await staff('s-invited', { status: 'invited' });
  await staff('s-owner', { userId: 'owner-user' });
});

describe('runners hear about every change to a trip on a car they work', () => {
  it('a new booking reaches runners on that car and fleet-wide runners, never other cars, suspended or invited ones, or the owner twice', async () => {
    await booking();
    const rows = await sent(() => emit(EVENTS.BOOKING_CONFIRMED, 'b1', { bookingId: 'b1', guestId: 'guest-1', hostId: 'host-1', instant: true }));
    const runners = rows.filter((n) => n.templateKey === 'booking.runner_new');
    expect(to(runners)).toEqual(['runner-all', 'runner-car']);
    expect(runners[0].body).toMatch(/Pickup is /);
    expect(to(rows.filter((n) => n.templateKey === 'booking.confirmed'))).toEqual(['guest-1', 'owner-user']);
  });

  it('a cancelled trip tells runners only if it had been confirmed', async () => {
    await booking({ status: 'cancelled_guest' });
    const rows = await sent(() => emit(EVENTS.BOOKING_CANCELLED, 'b1', { bookingId: 'b1', guestId: 'guest-1', hostId: 'host-1', cancelledBy: 'guest', refund: money(0) }));
    expect(to(rows.filter((n) => n.templateKey === 'booking.runner_cancelled'))).toEqual(['runner-all', 'runner-car']);

    await BookingModel.updateOne({ _id: 'b1' }, { $set: { statusHistory: [{ from: null, to: 'pending_payment', at: new Date(), by: 'guest-1' }] } });
    const unpaid = await sent(() => emit(EVENTS.BOOKING_CANCELLED, 'b1', { bookingId: 'b1', guestId: 'guest-1', hostId: 'host-1', cancelledBy: 'system', refund: money(0) }));
    expect(unpaid.filter((n) => n.templateKey === 'booking.runner_cancelled')).toEqual([]);
  });

  it('extended, moved and shortened trips tell runners the new times', async () => {
    await booking();
    const ext = await sent(() => emit(EVENTS.BOOKING_EXTENDED, 'b1', { bookingId: 'b1', guestId: 'guest-1', hostId: 'host-1', newEnd: END }));
    expect(to(ext.filter((n) => n.templateKey === 'booking.runner_extended'))).toEqual(['runner-all', 'runner-car']);
    const moved = await sent(() => emit(EVENTS.BOOKING_MOVED, 'b1', { bookingId: 'b1', guestId: 'guest-1', hostId: 'host-1', to: { start: START, end: END }, difference: money(0) }));
    expect(moved.filter((n) => n.templateKey === 'booking.runner_moved')).toHaveLength(2);
    const short = await sent(() => emit(EVENTS.BOOKING_SHORTENED, 'b1', { bookingId: 'b1', newEnd: END }));
    expect(short.filter((n) => n.templateKey === 'booking.runner_shortened')).toHaveLength(2);
  });

  it('pickup and return within a day reach the owner and the runners', async () => {
    await booking();
    const pickup = await sent(() => emit(EVENTS.BOOKING_REMINDER, 'b1', { bookingId: 'b1', guestId: 'guest-1' }));
    expect(to(pickup.filter((n) => n.templateKey === 'booking.runner_pickup_tomorrow'))).toEqual(['runner-all', 'runner-car']);
    const back = await sent(() => emit(EVENTS.BOOKING_RETURN_SOON, 'b1', { bookingId: 'b1', hostId: 'host-1' }));
    expect(to(back)).toEqual(['owner-user', 'runner-all', 'runner-car']);
  });

  it('a license still not cleared: the guest is nudged first, then the owner and runners are alerted', async () => {
    await booking();
    const guest = await sent(() => emit(EVENTS.DRIVER_CHECK_PENDING, 'b1', { bookingId: 'b1', guestId: 'guest-1', hostId: 'host-1', stage: 'guest' }));
    expect(guest).toEqual([expect.objectContaining({ userId: 'guest-1', title: 'Finish your license check' })]);
    const team = await sent(() => emit(EVENTS.DRIVER_CHECK_PENDING, 'b1', { bookingId: 'b1', guestId: 'guest-1', hostId: 'host-1', stage: 'team' }));
    expect(to(team)).toEqual(['owner-user', 'runner-all', 'runner-car']);
  });
});

describe('the 24-hour reminder says what is true for the trip', () => {
  const guestBody = async () => (await sent(() => emit(EVENTS.BOOKING_REMINDER, 'b1', { bookingId: 'b1', guestId: 'guest-1' }))).find((n) => n.userId === 'guest-1')!.body;

  it('a CatoDrive trip still asks for the security deposit', async () => {
    await booking();
    expect(await guestBody()).toMatch(/security deposit/);
  });

  it('a Wheelbase trip never asks for a deposit and says where the license check stands', async () => {
    await booking({ paymentProvider: 'wheelbase', wheelbaseReservationId: '9100' });
    await WheelbaseReservationModel.collection.insertOne({ _id: '9100', rentalId: 1, vehicleId: 'car-1', hostId: 'host-1', state: 'active', status: 'approved', period: { start: START, end: END } } as never);
    const pending = await guestBody();
    expect(pending).not.toMatch(/deposit/);
    expect(pending).toMatch(/isn’t finished yet/);
    await WheelbaseReservationModel.updateOne({ _id: '9100' }, { $set: { 'driverCheck.cleared': true, 'driverCheck.checkedAt': new Date() } });
    const cleared = await guestBody();
    expect(cleared).not.toMatch(/deposit/);
    expect(cleared).toMatch(/license check is done/);
  });
});

describe('the return reminder', () => {
  it('fires once per trip due back within a day, and again only after the return moves', async () => {
    await booking({ status: 'in_progress', period: { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 10 * 3_600_000) } });
    await booking({ _id: 'b2', code: 'CD-2', status: 'in_progress', period: { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 40 * 3_600_000) } });
    send.mockClear();
    await bookingService.remindReturns();
    await bookingService.remindReturns();
    await flush();
    expect(send.mock.calls.filter(([n]) => n.templateKey === 'booking.return_soon')).toHaveLength(1);
    await BookingModel.updateOne({ _id: 'b1' }, { $unset: { returnSoonSentAt: 1 } });
    await bookingService.remindReturns();
    await flush();
    expect(send.mock.calls.filter(([n]) => n.templateKey === 'booking.return_soon')).toHaveLength(2);
  });
});
