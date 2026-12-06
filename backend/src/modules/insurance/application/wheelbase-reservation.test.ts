jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async () => undefined) } }));
const onReservation = jest.fn(async () => undefined);
const moveEnd = jest.fn(async () => true);
jest.mock('./wheelbase-mirror.service', () => ({ wheelbaseMirrorService: { onReservation: (...a: unknown[]) => onReservation(...(a as [])), moveEnd: (...a: unknown[]) => moveEnd(...(a as [])) } }));

import { notificationService } from '../../notifications/application/notification.service';
import { wheelbaseReservationService, reservationState, type WheelbaseReservationInput } from './wheelbase-reservation.service';
import { WheelbaseReservationModel } from '../infrastructure/wheelbase-reservation.model';
import { AvailabilityModel } from '../../availability/infrastructure/availability.model';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  (notificationService.send as jest.Mock).mockClear();
  onReservation.mockClear();
  moveEnd.mockClear();
  await VehicleModel.collection.insertOne({
    _id: 'car-1' as never, hostId: 'fleet', location: { type: 'Point', coordinates: [-95.36, 29.76], city: 'Houston', state: 'TX' }, year: 2024, make: 'Buick', model: 'Envista', status: 'listed', deletedAt: null,
    wheelbase: { rentalId: 504956, name: 'Envista', linkedBy: 'admin', insuranceState: 'approved', found: true },
  });
});

const day = (d: string) => new Date(`${d}T12:00:00Z`);
type Over = Partial<Omit<WheelbaseReservationInput, 'from' | 'to' | 'updatedAt'>> & { from?: string; to?: string; updatedAt?: string };
const body = ({ from = '2026-12-01', to = '2026-12-04', updatedAt, ...over }: Over = {}): WheelbaseReservationInput => ({
  reservationId: '9001', rentalId: '504956', status: 'approved', renterName: 'Ana P', from: day(from), to: day(to), ...(updatedAt ? { updatedAt: new Date(updatedAt) } : {}), ...over,
});
const ours = { userId: 'g1', bookingId: 'bk-1', money: { subtotalCents: 45_000, taxCents: 0, depositCents: 0, totalCents: 45_000 } };

describe('a Wheelbase booking made on CatoDrive', () => {
  it('is stored against the car, its host and its CatoDrive booking, and moves that booking on every read', async () => {
    expect(await wheelbaseReservationService.ingest(body(), ours)).toMatchObject({ state: 'active', linked: true });
    expect(await WheelbaseReservationModel.findById('9001').lean()).toMatchObject({ hostId: 'fleet', vehicleId: 'car-1', userId: 'g1', bookingId: 'bk-1', amountCents: 45_000 });
    expect(onReservation).toHaveBeenCalledWith(expect.objectContaining({ _id: '9001', bookingId: 'bk-1', state: 'active' }));
    // The CatoDrive booking owns the calendar and the notices, so the ingest itself books no days and sends nothing.
    expect(await AvailabilityModel.countDocuments({})).toBe(0);
    expect(notificationService.send).not.toHaveBeenCalled();
  });

  it('never stores a booking made outside CatoDrive', async () => {
    expect(await wheelbaseReservationService.ingest(body({ reservationId: '7777' }), {})).toMatchObject({ ignored: 'foreign', linked: false });
    expect(await WheelbaseReservationModel.countDocuments({})).toBe(0);
    expect(onReservation).not.toHaveBeenCalled();
  });

  it('ignores an update older than the one already recorded, and retries the booking step on an unchanged read', async () => {
    await wheelbaseReservationService.ingest(body({ status: 'cancelled_owner', updatedAt: '2026-11-20T10:00:00Z' }), ours);
    expect(await wheelbaseReservationService.ingest(body({ status: 'approved', updatedAt: '2026-11-20T09:00:00Z' }), ours)).toMatchObject({ ignored: 'stale', state: 'cancelled' });
    onReservation.mockClear();
    expect(await wheelbaseReservationService.ingest(body({ status: 'cancelled_owner', updatedAt: '2026-11-20T10:00:00Z' }), ours)).toMatchObject({ ignored: 'unchanged' });
    expect(onReservation).toHaveBeenCalledTimes(1);
  });

  it('attaches a booking for an unlinked listing once the car is linked', async () => {
    await wheelbaseReservationService.ingest(body({ rentalId: '777' }), ours);
    expect(await WheelbaseReservationModel.findById('9001').lean()).not.toHaveProperty('vehicleId');
    expect(await wheelbaseReservationService.attachToVehicle(777, 'car-1')).toBe(1);
    expect(await WheelbaseReservationModel.findById('9001').lean()).toMatchObject({ vehicleId: 'car-1', hostId: 'fleet' });
  });

  it('moves the CatoDrive return when the host changes the date in Wheelbase for a requested extension', async () => {
    await wheelbaseReservationService.ingest(body({ updatedAt: '2026-11-20T09:00:00Z' }), ours);
    await WheelbaseReservationModel.updateOne({ _id: '9001' }, { $set: { extension: { end: day('2026-12-06'), status: 'requested', via: 'host', requestedAt: new Date() } } });
    await wheelbaseReservationService.ingest(body({ to: '2026-12-06', updatedAt: '2026-11-21T09:00:00Z' }), ours);
    expect(moveEnd).toHaveBeenCalledWith('9001', day('2026-12-06'));
    expect(await WheelbaseReservationModel.findById('9001').lean()).toMatchObject({ extension: { status: 'done' } });
  });

  it('reads Wheelbase status words', () => {
    expect(['approved', 'imminent', 'handed_off'].map(reservationState)).toEqual(['active', 'active', 'active']);
    expect(['negotiating', 'draft'].map(reservationState)).toEqual(['pending', 'pending']);
    expect(['returned', 'completed'].map(reservationState)).toEqual(['completed', 'completed']);
    expect(['cancelled_renter', 'owner_declined', 'expired', 'renter_withdrew'].map(reservationState)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled']);
  });
});
