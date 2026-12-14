import { adminUserProfileService } from './admin-user-profile.service';
import { UserModel } from '../infrastructure/user.model';
import { HostModel } from '../../hosts/infrastructure/host.model';
import { KycModel } from '../../kyc/infrastructure/kyc.model';
import { PaymentMethodModel } from '../../payments/infrastructure/payment-method.model';
import { connectTestDb, disconnectTestDb } from '../../../testing/mongo';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

describe('admin user profile', () => {
  beforeEach(async () => {
    await Promise.all([UserModel.deleteMany({}), HostModel.deleteMany({}), KycModel.deleteMany({}), PaymentMethodModel.deleteMany({})]);
  });

  it('shows each setup step and never sends secrets', async () => {
    await UserModel.collection.insertOne({
      _id: 'u1', email: 'sam@example.test', phone: '+12145550100', firstName: 'Sam', lastName: 'Lee', roles: ['guest', 'host'], status: 'active',
      emailVerified: true, phoneVerified: false, passwordHash: 'hash-secret', mfa: { enabled: true, secret: 'totp-secret' }, pushTokens: ['tok-secret'],
      addresses: [], emergencyContacts: [], createdAt: new Date(), updatedAt: new Date(), deletedAt: null,
    } as never);
    await HostModel.collection.insertOne({ _id: 'h1', userId: 'u1', displayName: 'Sam', hostType: 'individual', verificationStatus: 'verified', taxInfo: { taxId: '123-45-6789' }, totalTrips: 3, ratingAvg: 5, ratingCount: 2, createdAt: new Date(), deletedAt: null } as never);
    await KycModel.collection.insertOne({ _id: 'k1', userId: 'u1', level: 'full', status: 'pending', documents: [], createdAt: new Date() } as never);
    await PaymentMethodModel.collection.insertOne({ _id: 'p1', userId: 'u1', provider: 'stripe', brand: 'visa', last4: '4242', expMonth: 4, expYear: 2029, isDefault: true, createdAt: new Date() } as never);

    const p = await adminUserProfileService.get('u1');
    const text = JSON.stringify(p);
    for (const secret of ['hash-secret', 'totp-secret', 'tok-secret', '123-45-6789']) expect(text).not.toContain(secret);
    expect(p.host?.taxId).toBe('ending 6789');
    const step = (k: string) => p.setup.find((s) => s.key === k)!;
    expect(step('email').done).toBe(true);
    expect(step('phone').done).toBe(false);
    expect(step('license')).toMatchObject({ done: false, detail: 'Submitted, waiting for review' });
    expect(step('card')).toMatchObject({ done: true, detail: 'visa ending 4242, expires 04/2029' });
    expect(step('app')).toMatchObject({ done: true, detail: '1 device(s)' });
    expect(p.readiness.blockers.map((b) => b.key)).toContain('identity_pending');
  });

  it('a missing user is a 404', async () => {
    await expect(adminUserProfileService.get('nobody')).rejects.toMatchObject({ httpStatus: 404 });
  });
});
