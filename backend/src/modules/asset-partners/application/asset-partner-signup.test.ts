jest.mock('../../notifications/application/notification.service', () => ({ notificationService: { send: jest.fn(async () => undefined) } }));
jest.mock('./asset-partner-leadership-alert', () => ({ alertLeadership: jest.fn(async () => undefined), opsLink: () => undefined }));

import { assetPartnerSignupService as signups } from './asset-partner-signup.service';
import { assetPartnerApplicationService } from './asset-partner-application.service';
import { assetPartnerService } from './asset-partner.service';
import { alertLeadership } from './asset-partner-leadership-alert';
import { notificationService } from '../../notifications/application/notification.service';
import { AssetPartnerApplicationModel } from '../infrastructure/asset-partner-application.model';
import { AssetPartnerModel } from '../infrastructure/asset-partner.model';
import { UserModel } from '../../users/infrastructure/user.model';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  jest.clearAllMocks();
  await UserModel.create({ _id: 'ops', email: 'ops@example.com', roles: ['host', 'house_fleet'] });
});

const send = notificationService.send as jest.Mock;
const person = (id: string, extra: Record<string, unknown> = {}) =>
  UserModel.create({ _id: id, email: `${id}@example.com`, firstName: 'Jordan', lastName: 'Ramirez', ...extra });
const applied = (doc: Record<string, unknown>) =>
  AssetPartnerApplicationModel.collection.insertOne({ _id: 'app-1', reference: 'CD-AP-1', status: 'submitted', ...doc } as never);
const ids = async (opts = {}) => (await signups.list(opts)).items.map((p) => p._id);

describe('partner sign-ups without an application', () => {
  it('lists the person and alerts the operations team once, even when two requests race', async () => {
    await person('p1');
    await Promise.all([signups.record('p1'), signups.record('p1'), signups.record('p1')]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ userId: 'ops', templateKey: 'asset_partner.signed_up', title: 'New partner sign-up: Jordan Ramirez' });
    expect(alertLeadership).toHaveBeenCalledTimes(1);
    expect(await signups.list()).toMatchObject({ total: 1, items: [{ _id: 'p1', email: 'p1@example.com', emailVerified: false, signedUpAt: expect.any(Date) }] });
    expect((await assetPartnerService.summary()).signups).toBe(1);
  });

  it('returns only contact details, never the rest of the account', async () => {
    await person('p1', { passwordHash: 'secret', dateOfBirth: '1990-01-01' });
    await signups.record('p1');
    const [row] = (await signups.list()).items;
    expect(Object.keys(row).sort()).toEqual(['_id', 'email', 'emailVerified', 'firstName', 'lastName', 'signedUpAt']);
  });

  it('drops them once they apply, by account or by email, or become a partner', async () => {
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => person(id)));
    for (const id of ['a', 'b', 'c', 'd']) await signups.record(id);
    await applied({ submittedByUserId: 'a', email: 'other@example.com' });
    await applied({ _id: 'app-2', reference: 'CD-AP-2', email: 'b@example.com' });
    await AssetPartnerModel.collection.insertOne({ _id: 'partner-1', userId: 'c', hostId: 'h' } as never);
    expect(await ids()).toEqual(['d']);
    expect(await signups.count()).toBe(1);
  });

  it('keeps ordinary guests, staff, and closed accounts out', async () => {
    await person('guest');
    await person('staff', { roles: ['admin'] });
    await person('gone');
    await signups.record('staff');
    await signups.record('gone');
    await UserModel.updateOne({ _id: 'gone' }, { status: 'closed' });
    expect(await ids()).toEqual([]);
  });

  it('filters by confirmed email and pages newest first', async () => {
    await person('old', { emailVerified: true, partnerSignupAt: new Date('2026-12-01') });
    await person('mid', { partnerSignupAt: new Date('2026-12-02') });
    await person('new', { emailVerified: true, partnerSignupAt: new Date('2026-12-03') });
    expect(await ids()).toEqual(['new', 'mid', 'old']);
    expect(await ids({ emailVerified: true })).toEqual(['new', 'old']);
    expect(await ids({ emailVerified: false })).toEqual(['mid']);
    expect(await signups.list({ limit: 1, skip: 1 })).toMatchObject({ total: 3, items: [{ _id: 'mid' }] });
  });

  it('a guest who signs in to the partner portal is recorded; someone who already applied raises no alert', async () => {
    await person('guest', { emailVerified: true });
    await person('early', { emailVerified: true });
    await applied({ email: 'early@example.com' });
    expect((await assetPartnerApplicationService.onboarding('guest')).stage).toBe('apply');
    await assetPartnerApplicationService.onboarding('early');
    await new Promise((r) => setTimeout(r, 300));
    expect(send).toHaveBeenCalledTimes(1);
    expect(await ids()).toEqual(['guest']);
  });
});
