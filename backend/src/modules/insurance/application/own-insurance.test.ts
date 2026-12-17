jest.mock('../../../infrastructure/storage/storage.provider', () => ({ storageGateway: { createDownloadUrl: jest.fn(async (k: string) => `https://files.test/${k}`) } }));
const sent: { userId: string; title: string; body: string }[] = [];
jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async (n: { userId: string; title: string; body: string }) => { sent.push(n); }) } }));
const chargeGuest = jest.fn(async () => true);
const refundCharge = jest.fn(async () => undefined);
jest.mock('../../payments/application/payment.service', () => ({ paymentService: { chargeGuest: (...a: unknown[]) => chargeGuest(...(a as [])), refundCharge: (...a: unknown[]) => refundCharge(...(a as [])) } }));
const posted: unknown[] = [];
jest.mock('../../payments/application/ledger.service', () => ({ ledgerService: { post: jest.fn(async (t: unknown) => { posted.push(t); return 'x'; }) } }));

import { ownInsuranceService, fallbackCharge } from './own-insurance.service';
import { DocumentModel } from '../../documents/infrastructure/document.model';
import { BookingModel } from '../../bookings/infrastructure/booking.model';
import { connectTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

const plan = { id: 'catodrive', name: 'CatoDrive Insurance', pricePerDay: { value: 4672 } };
const own = { documentId: 'card', status: 'pending', expiresOn: '2027-06-01', planName: 'CatoDrive Insurance', perDayCents: 4672, totalCents: 60736 };
const trip = (id: string, status: string, extra: Record<string, unknown> = {}) =>
  BookingModel.collection.insertOne({ _id: id, code: `C-${id}`, guestId: 'guest', hostId: 'host', status, priceBreakdown: { currency: 'USD' }, ownInsurance: { ...own }, createdAt: new Date(), ...extra } as never);

describe('own insurance on CatoDrive checkout', () => {
  beforeEach(async () => {
    sent.length = 0;
    posted.length = 0;
    chargeGuest.mockClear();
    chargeGuest.mockResolvedValue(true);
    refundCharge.mockReset();
    refundCharge.mockResolvedValue(undefined);
    await DocumentModel.deleteMany({});
    await BookingModel.deleteMany({});
    await DocumentModel.create({ _id: 'card', ownerId: 'guest', category: 'insurance', url: 'https://x/card.jpg', key: 'insurance/guest/card.jpg' });
  });

  it('prices the fallback by trip day: 13 days at $46.72 is $607.36', () => {
    expect(fallbackCharge(plan, 13)).toEqual({ perDayCents: 4672, totalCents: 60736 });
  });

  it('accepts only the guest’s own card that lasts the whole trip, and records what they agreed to pay', async () => {
    await DocumentModel.create({ _id: 'other', ownerId: 'someone', category: 'insurance', url: 'https://x/o.jpg' });
    const t = { endDay: '2026-12-26', nights: 13 };
    await expect(ownInsuranceService.prepare('guest', { documentId: 'other', expiresOn: '2027-06-01', ...t }, plan)).rejects.toThrow('Upload a photo');
    await expect(ownInsuranceService.prepare('guest', { documentId: 'card', expiresOn: '2026-12-20', ...t }, plan)).rejects.toThrow('ends before this trip');
    await expect(ownInsuranceService.prepare('guest', { documentId: 'card', ...t }, plan)).rejects.toThrow('policy ends');
    expect(await ownInsuranceService.prepare('guest', { documentId: 'card', expiresOn: '2026-12-26', ...t }, plan)).toEqual({ ...own, expiresOn: '2026-12-26' });
  });

  it('a rejection needs a reason, tells the guest the exact amount, and charges it once to their card', async () => {
    await trip('b1', 'paid');
    await expect(ownInsuranceService.review('staff', 'b1', 'rejected', ' ')).rejects.toThrow('Say why');
    expect((await ownInsuranceService.review('staff', 'b1', 'rejected', 'The name on the card doesn’t match yours.')).charge).toBe('charged');
    expect(sent[0].body).toContain('$46.72/day, $607.36 in total');
    expect(chargeGuest).toHaveBeenCalledWith(expect.objectContaining({ amount: 60736, idempotencyKey: 'charge_own_insurance_b1' }));
    expect(posted).toHaveLength(1);
    expect((await DocumentModel.findById('card').lean())?.verification.status).toBe('rejected');
    await expect(ownInsuranceService.review('staff', 'b1', 'approved')).rejects.toMatchObject({ code: 'ALREADY_REVIEWED' });
    expect(await ownInsuranceService.settle('b1')).toBeNull();
    expect(chargeGuest).toHaveBeenCalledTimes(1);
  });

  it('an accepted card is never charged', async () => {
    await trip('b2', 'paid');
    expect((await ownInsuranceService.review('staff', 'b2', 'approved')).status).toBe('approved');
    expect(sent[0].title).toBe('Your insurance is accepted');
    expect(chargeGuest).not.toHaveBeenCalled();
  });

  it('waits for the trip to be confirmed before charging, and a cancelled trip owes nothing', async () => {
    await trip('b3', 'pending_approval');
    expect((await ownInsuranceService.review('staff', 'b3', 'rejected', 'Expired card.')).charge).toBe('due');
    expect(chargeGuest).not.toHaveBeenCalled();
    await BookingModel.updateOne({ _id: 'b3' }, { $set: { status: 'cancelled_host' } });
    expect((await ownInsuranceService.settle('b3'))?.charge).toBe('waived');
  });

  it('a card nobody accepted within 24 hours is charged as agreed; a failed charge is left for staff', async () => {
    chargeGuest.mockResolvedValue(false);
    await trip('late', 'paid', { createdAt: new Date(Date.now() - 25 * 3_600_000) });
    await trip('fresh', 'paid');
    expect(await ownInsuranceService.sweep()).toBe(1);
    const late = (await BookingModel.findById('late').lean())!.ownInsurance!;
    expect(late).toMatchObject({ status: 'rejected', reviewedBy: 'system', charge: 'failed' });
    expect((await BookingModel.findById('fresh').lean())!.ownInsurance!.status).toBe('pending');
  });

  it('gives staff a short-lived link to the card', async () => {
    await trip('b4', 'paid');
    expect(await ownInsuranceService.cardUrl('b4')).toBe('https://files.test/insurance/guest/card.jpg');
    await expect(ownInsuranceService.cardUrl('nope')).rejects.toThrow();
  });
  it('a card rejected by the deadline can be accepted later: the charge is refunded once and the guest is told', async () => {
    await trip('r1', 'paid', { createdAt: new Date(Date.now() - 48 * 3_600_000) });
    await ownInsuranceService.review('system', 'r1', 'rejected', 'We couldn’t confirm your insurance within 24 hours of booking.');
    sent.length = 0;
    posted.length = 0;
    const out = await ownInsuranceService.reinstate('staff', 'r1');
    expect(out).toMatchObject({ status: 'approved', charge: 'refunded' });
    expect(out.reason).toBeUndefined();
    expect(refundCharge).toHaveBeenCalledWith('r1', 'own_insurance_r1', 'card', 60736);
    expect(posted).toEqual([expect.objectContaining({ txnId: 'refund_own_insurance_r1' })]);
    expect(sent[0]).toMatchObject({ userId: 'guest', title: 'Your insurance is accepted' });
    expect(sent[0].body).toContain('$607.36 CatoDrive Insurance charge is refunded');
    expect((await DocumentModel.findById('card').lean())?.verification.status).toBe('verified');
    await expect(ownInsuranceService.reinstate('staff', 'r1')).rejects.toMatchObject({ code: 'NOT_REJECTED' });
    expect(refundCharge).toHaveBeenCalledTimes(1);
  });

  it('accepting a rejected card that was never charged waives it, with no refund', async () => {
    chargeGuest.mockResolvedValue(false);
    await trip('r2', 'paid');
    expect((await ownInsuranceService.review('staff', 'r2', 'rejected', 'Blurry photo.')).charge).toBe('failed');
    expect(await ownInsuranceService.reinstate('staff', 'r2')).toMatchObject({ status: 'approved', charge: 'waived' });
    expect(refundCharge).not.toHaveBeenCalled();
    expect(await ownInsuranceService.settle('r2')).toBeNull();
  });

  it('a failed refund leaves the card rejected and charged, so staff can try again', async () => {
    await trip('r3', 'paid');
    await ownInsuranceService.review('staff', 'r3', 'rejected', 'Name doesn’t match.');
    refundCharge.mockRejectedValueOnce(new Error('stripe down'));
    await expect(ownInsuranceService.reinstate('staff', 'r3')).rejects.toMatchObject({ code: 'REFUND_FAILED' });
    expect((await BookingModel.findById('r3').lean())?.ownInsurance).toMatchObject({ status: 'rejected', charge: 'charged', reason: 'Name doesn’t match.' });
    expect(await ownInsuranceService.reinstate('staff', 'r3')).toMatchObject({ status: 'approved', charge: 'refunded' });
  });

  it('only one of two clicks at once accepts and refunds', async () => {
    await trip('r4', 'paid');
    await ownInsuranceService.review('staff', 'r4', 'rejected', 'Expired.');
    const r = await Promise.allSettled([ownInsuranceService.reinstate('a', 'r4'), ownInsuranceService.reinstate('b', 'r4')]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(refundCharge).toHaveBeenCalledTimes(1);
  });
  it('if staff accept the card while its charge is in flight, the charge is given straight back', async () => {
    await trip('r5', 'paid');
    chargeGuest.mockImplementationOnce(async () => { await ownInsuranceService.reinstate('staff', 'r5'); return true; });
    expect((await ownInsuranceService.review('system', 'r5', 'rejected', 'Late.')).charge).toBe('refunded');
    expect(refundCharge).toHaveBeenCalledWith('r5', 'own_insurance_r5', 'card', 60736);
    expect((await BookingModel.findById('r5').lean())?.ownInsurance).toMatchObject({ status: 'approved', charge: 'refunded' });
  });
});
