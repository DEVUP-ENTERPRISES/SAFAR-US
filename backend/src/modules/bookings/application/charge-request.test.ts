import { MockGateway } from '../../payments/infrastructure/mock.gateway';

const gateway = new MockGateway();
jest.mock('../../payments/infrastructure/gateway.provider', () => ({ get paymentGateway() { return gateway; } }));
const sent: { userId: string; channel?: string; title: string; body: string; deepLink?: string }[] = [];
jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async (n: { userId: string; title: string; body: string }) => { sent.push(n); }) } }));
const ops: { title: string }[] = [];
jest.mock('../../notifications/application/notify-house-fleet', () => ({ notifyHouseFleet: jest.fn(async (n: { title: string }) => { ops.push(n); }) }));
jest.mock('../../users/infrastructure/user.repository', () => ({ userRepository: { findByAnyRole: jest.fn(async () => [{ _id: 'admin' }]) } }));
jest.mock('../../audit/application/audit.service', () => ({ auditService: { record: jest.fn(async () => undefined) } }));
const chargeGuest = jest.fn(async () => true);
jest.mock('../../payments/application/payment.service', () => ({ paymentService: { chargeGuest: (...a: unknown[]) => chargeGuest(...(a as [])) } }));
const capture = jest.fn(async () => { throw new Error('no deposit'); });
jest.mock('../../payments/application/deposit.service', () => ({ depositService: { capture: (...a: unknown[]) => capture(...(a as [])) } }));
const posted: { txnId: string }[] = [];
jest.mock('../../payments/application/ledger.service', () => ({ ledgerService: { post: jest.fn(async (t: { txnId: string }) => { posted.push(t); return 'x'; }) } }));

import { chargeRequestService } from './charge-request.service';
import { BookingModel } from '../infrastructure/booking.model';
import { PaymentModel } from '../../payments/infrastructure/payment.model';
import { UserModel } from '../../users/infrastructure/user.model';
import { connectTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

const parking = { type: 'other' as const, title: 'DFW Airport parking', amount: 4000, note: 'DFW short-term parking, Dec 12 4:42 PM to Dec 13 10:12 AM.' };
const trip = (id: string, extra: Record<string, unknown> = {}) =>
  BookingModel.collection.insertOne({
    _id: id, code: `T-${id}`, guestId: 'guest', hostId: 'host', vehicleId: 'car', status: 'completed', paymentProvider: 'stripe',
    period: { start: new Date(Date.now() - 4 * 86_400_000), end: new Date(Date.now() - 86_400_000) },
    priceBreakdown: { currency: 'USD', total: { amount: 50_000, currency: 'USD' } }, createdAt: new Date(), ...extra,
  } as never);

describe('post-trip payment link', () => {
  beforeEach(async () => {
    sent.length = 0; ops.length = 0; posted.length = 0;
    chargeGuest.mockClear(); chargeGuest.mockResolvedValue(true);
    capture.mockClear();
    await BookingModel.deleteMany({});
    await PaymentModel.deleteMany({});
    await UserModel.collection.deleteMany({ _id: 'guest' } as never);
    await UserModel.collection.insertOne({ _id: 'guest', email: 'guest@example.test', firstName: 'Sam' } as never);
  });

  it('emails the guest a pay link due in 12 hours and alerts admin and operations', async () => {
    await trip('b1');
    const r = await chargeRequestService.request('b1', parking, 'staff');
    expect(r.status).toBe('open');
    expect(r.dueAt.getTime() - r.at.getTime()).toBe(12 * 3_600_000);
    const email = sent.find((n) => n.channel === 'email')!;
    expect(email.deepLink).toMatch(/^https:\/\/checkout\.mock\//);
    expect(email.title).toContain('$40.00');
    expect(sent.some((n) => n.userId === 'admin')).toBe(true);
    expect(ops).toHaveLength(1);
    await expect(chargeRequestService.request('b1', parking, 'staff')).rejects.toMatchObject({ code: 'DUPLICATE_INCIDENTAL' });
  });

  it('a paid link is recorded once, books the ledger and never charges the card', async () => {
    await trip('b2');
    const r = await chargeRequestService.request('b2', parking, 'staff');
    Object.assign(gateway.checkouts.get(r.sessionId!)!, { status: 'complete', paid: true, intentId: 'pi_link' });
    await chargeRequestService.onCheckoutCompleted(r.sessionId!);
    await chargeRequestService.onCheckoutCompleted(r.sessionId!);
    const b = (await BookingModel.findById('b2').lean())!;
    expect(b.chargeRequests![0]).toMatchObject({ status: 'paid', collectedVia: 'link' });
    expect(b.incidentals).toHaveLength(1);
    expect(b.incidentals![0]).toMatchObject({ amount: 4000, collectedVia: 'card', status: 'charged' });
    expect(posted.map((p) => p.txnId)).toEqual([`charge_${r._id}`]);
    expect(await PaymentModel.countDocuments({ idempotencyKey: `charge_${r._id}`, intentId: 'pi_link' })).toBe(1);
    expect(await chargeRequestService.sweep(new Date(Date.now() + 13 * 3_600_000))).toBe(0);
    expect(chargeGuest).not.toHaveBeenCalled();
  });

  it('unpaid after the deadline: the link is closed and the card on file is charged', async () => {
    await trip('b3');
    const r = await chargeRequestService.request('b3', parking, 'staff');
    expect(await chargeRequestService.sweep(new Date(Date.now() + 11 * 3_600_000))).toBe(0);
    expect(await chargeRequestService.sweep(new Date(Date.now() + 13 * 3_600_000))).toBe(1);
    expect(gateway.checkouts.get(r.sessionId!)!.status).toBe('expired');
    expect(chargeGuest).toHaveBeenCalledWith(expect.objectContaining({ amount: 4000, idempotencyKey: `charge_${r._id}` }));
    expect((await BookingModel.findById('b3').lean())!.chargeRequests![0]).toMatchObject({ status: 'charged', collectedVia: 'card' });
    expect(await chargeRequestService.sweep(new Date(Date.now() + 14 * 3_600_000))).toBe(0);
    expect(chargeGuest).toHaveBeenCalledTimes(1);
  });

  it('a page paid just before the deadline is recorded as paid, not charged again', async () => {
    await trip('b4');
    const r = await chargeRequestService.request('b4', parking, 'staff');
    Object.assign(gateway.checkouts.get(r.sessionId!)!, { status: 'complete', paid: true, intentId: 'pi_late' });
    await chargeRequestService.sweep(new Date(Date.now() + 13 * 3_600_000));
    expect((await BookingModel.findById('b4').lean())!.chargeRequests![0].status).toBe('paid');
    expect(chargeGuest).not.toHaveBeenCalled();
  });

  it('no card and no deposit: marked failed and staff are told to follow up', async () => {
    chargeGuest.mockResolvedValue(false);
    await trip('b5');
    await chargeRequestService.request('b5', parking, 'staff');
    ops.length = 0;
    expect(await chargeRequestService.sweep(new Date(Date.now() + 13 * 3_600_000))).toBe(0);
    const b = (await BookingModel.findById('b5').lean())!;
    expect(b.chargeRequests![0].status).toBe('failed');
    expect(b.incidentals![0].collectedVia).toBeUndefined();
    expect(ops[0].title).toContain('charge failed');
  });

  it('a failed request can be sent again; paying it settles the same line, never a second one', async () => {
    chargeGuest.mockResolvedValue(false);
    await trip('b7');
    const r = await chargeRequestService.request('b7', parking, 'staff');
    await expect(chargeRequestService.resend('b7', r._id, 'staff')).rejects.toMatchObject({ code: 'CHARGE_REQUEST_NOT_FAILED' });
    await chargeRequestService.sweep(new Date(Date.now() + 13 * 3_600_000));
    sent.length = 0;
    const again = await chargeRequestService.resend('b7', r._id, 'staff');
    expect(again.sessionId).not.toBe(r.sessionId);
    expect(again.dueAt.getTime()).toBeGreaterThan(Date.now() + 11 * 3_600_000);
    const email = sent.find((n) => n.channel === 'email')!;
    expect(email.deepLink).toBe(again.url);
    expect(email.title).toContain('$40.00');
    Object.assign(gateway.checkouts.get(again.sessionId!)!, { status: 'complete', paid: true, intentId: 'pi_again' });
    await chargeRequestService.onCheckoutCompleted(again.sessionId!);
    const b = (await BookingModel.findById('b7').lean())!;
    expect(b.chargeRequests).toHaveLength(1);
    expect(b.chargeRequests![0]).toMatchObject({ status: 'paid', collectedVia: 'link' });
    expect(b.incidentals).toHaveLength(1);
    expect(b.incidentals![0]).toMatchObject({ amount: 4000, collectedVia: 'card' });
    await expect(chargeRequestService.resend('b7', r._id, 'staff')).rejects.toMatchObject({ code: 'CHARGE_REQUEST_NOT_FAILED' });
  });

  it('staff can withdraw an open request; the link stops working', async () => {
    await trip('b6');
    const r = await chargeRequestService.request('b6', parking, 'staff');
    await chargeRequestService.cancel('b6', r._id, 'staff', 'Our delay, not the guest’s');
    expect(gateway.checkouts.get(r.sessionId!)!.status).toBe('expired');
    expect((await BookingModel.findById('b6').lean())!.chargeRequests![0].status).toBe('cancelled');
    await expect(chargeRequestService.cancel('b6', r._id, 'staff', 'again')).rejects.toMatchObject({ code: 'CHARGE_REQUEST_CLOSED' });
  });

  it('follows the post-trip rules: no Wheelbase trips, completed trips only, a cap on other costs', async () => {
    await trip('w', { paymentProvider: 'wheelbase' });
    await expect(chargeRequestService.request('w', parking, 'staff')).rejects.toMatchObject({ code: 'CHARGE_ON_WHEELBASE' });
    await trip('live', { status: 'in_progress' });
    await expect(chargeRequestService.request('live', parking, 'staff')).rejects.toMatchObject({ code: 'TRIP_NOT_COMPLETED' });
    await trip('big');
    await expect(chargeRequestService.request('big', { ...parking, amount: 20_000 }, 'staff')).rejects.toThrow();
  });
});
