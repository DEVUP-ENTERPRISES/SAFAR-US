import { userRepository } from '../infrastructure/user.repository';
import type { UserDoc } from '../infrastructure/user.model';
import { hostService } from '../../hosts/application/host.service';
import { bookingService } from '../../bookings/application/booking.service';
import { eligibilityService, BLOCKER_COPY } from '../../bookings/application/eligibility.service';
import { KycModel } from '../../kyc/infrastructure/kyc.model';
import { PaymentMethodModel } from '../../payments/infrastructure/payment-method.model';
import { DocumentModel } from '../../documents/infrastructure/document.model';
import { AuditLogModel } from '../../audit/infrastructure/audit-log.model';
import { VehicleModel } from '../../vehicles/infrastructure/vehicle.model';
import { NotFoundError } from '../../../core/errors/app-error';

export interface SetupStep {
  key: string;
  label: string;
  done: boolean;
  detail?: string;
  at?: Date;
  optional?: boolean;
}

const last4 = (v?: string) => (v ? `ending ${v.replace(/\D/g, '').slice(-4)}` : undefined);

/** Every step a person has (or hasn't) completed, in the order the app asks for them. */
export function setupSteps(
  u: UserDoc,
  kyc: { status: string; createdAt?: Date; decisionAt?: Date; licenceExpiry?: Date; rejectionReason?: string } | null,
  card: { brand: string; last4: string; expMonth: number; expYear: number } | null,
  insuranceCards: number,
): SetupStep[] {
  const home = u.addresses?.find((a) => a.isDefault) ?? u.addresses?.[0];
  const kycLabel: Record<string, string> = { approved: 'Verified', pending: 'Submitted, waiting for review', rejected: 'Rejected', not_started: 'Not started' };
  return [
    { key: 'account', label: 'Account created', done: true, at: u.createdAt, detail: u.socialSubjects?.length ? `Signed up with ${[...new Set(u.socialSubjects.map((s) => s.split(':')[0]))].join(', ')}` : 'Signed up with email or phone' },
    { key: 'email', label: 'Email confirmed', done: !!u.emailVerified, detail: u.email ?? 'No email' },
    { key: 'phone', label: 'Phone confirmed', done: !!u.phoneVerified, detail: u.phone ?? 'No phone' },
    { key: 'name', label: 'Full name', done: !!(u.firstName && u.lastName), detail: [u.firstName, u.lastName].filter(Boolean).join(' ') || undefined },
    { key: 'dob', label: 'Date of birth', done: !!u.dateOfBirth, detail: u.dateOfBirth },
    { key: 'address', label: 'Home address', done: !!home, detail: home ? `${home.city}, ${home.state} ${home.zip}` : undefined },
    { key: 'license', label: 'Driver’s license and selfie', done: kyc?.status === 'approved', at: kyc?.decisionAt ?? kyc?.createdAt,
      detail: kyc ? [kycLabel[kyc.status] ?? kyc.status, kyc.licenceExpiry ? `expires ${kyc.licenceExpiry.toISOString().slice(0, 10)}` : '', kyc.rejectionReason ?? ''].filter(Boolean).join(' · ') : 'Not started' },
    { key: 'card', label: 'Payment card', done: !!card, detail: card ? `${card.brand} ending ${card.last4}, expires ${String(card.expMonth).padStart(2, '0')}/${card.expYear}` : 'No card saved' },
    { key: 'emergency', label: 'Emergency contact', done: (u.emergencyContacts?.length ?? 0) > 0, optional: true },
    { key: 'photo', label: 'Profile photo', done: !!u.avatarUrl, optional: true },
    { key: 'insurance', label: 'Own insurance card', done: insuranceCards > 0, optional: true, detail: insuranceCards ? `${insuranceCards} on file` : undefined },
    { key: 'app', label: 'App notifications on', done: (u.pushTokens?.length ?? 0) > 0, optional: true, detail: u.pushTokens?.length ? `${u.pushTokens.length} device(s)` : 'No phone registered' },
    { key: 'mfa', label: '2-step sign-in', done: !!u.mfa?.enabled, optional: true },
  ];
}

/** The account as staff may see it: no password hash, sign-in secrets or device tokens. */
function safeUser(u: UserDoc) {
  return {
    _id: u._id, email: u.email, phone: u.phone, firstName: u.firstName, lastName: u.lastName, avatarUrl: u.avatarUrl,
    dateOfBirth: u.dateOfBirth, addresses: u.addresses ?? [], emergencyContacts: u.emergencyContacts ?? [], roles: u.roles,
    status: u.status, statusReason: u.statusReason, statusChangedAt: u.statusChangedAt, warnings: u.warnings ?? [],
    emailVerified: u.emailVerified, phoneVerified: u.phoneVerified, mfaEnabled: !!u.mfa?.enabled, timezone: u.timezone,
    createdAt: u.createdAt, updatedAt: u.updatedAt,
  };
}

export const adminUserProfileService = {
  async get(userId: string) {
    const user = await userRepository.findById(userId);
    if (!user) throw new NotFoundError('User');
    const [host, bookings, kyc, cards, docs, activity, eligibility] = await Promise.all([
      hostService.getByUserId(user._id).catch(() => null),
      bookingService.listForGuest(user._id, undefined, 10),
      KycModel.findOne({ userId: user._id }).sort({ createdAt: -1 }).lean(),
      PaymentMethodModel.find({ userId: user._id }).select('brand last4 expMonth expYear isDefault createdAt').lean(),
      DocumentModel.find({ ownerId: user._id, deletedAt: null }).select('category vehicleId expiresAt verification createdAt').sort({ createdAt: -1 }).limit(50).lean(),
      AuditLogModel.find({ actorId: user._id }).select('action resourceType resourceId status at').sort({ at: -1 }).limit(25).lean(),
      eligibilityService.evaluate(user._id),
    ]);
    const vehicles = host ? await VehicleModel.countDocuments({ hostId: host._id, deletedAt: null }) : 0;
    const card = cards.find((c) => c.isDefault) ?? cards[0] ?? null;
    const insuranceCards = docs.filter((d) => d.category === 'insurance' && !d.vehicleId).length;

    const cancelled = bookings.items.filter((b) => b.status.startsWith('cancelled')).length;
    const riskFlags: string[] = [];
    if (user.status !== 'active') riskFlags.push(`account_${user.status}`);
    if (bookings.items.length >= 5 && cancelled / bookings.items.length > 0.5) riskFlags.push('high_cancel_rate');
    if (!user.emailVerified && !user.phoneVerified) riskFlags.push('unverified_contact');

    return {
      user: safeUser(user),
      setup: setupSteps(user, kyc, card, insuranceCards),
      readiness: { eligible: eligibility.eligible, blockers: eligibility.blockers.map((b) => ({ key: b, text: BLOCKER_COPY[b] })) },
      kyc: kyc ? { status: kyc.status, level: kyc.level, provider: kyc.provider, submittedAt: kyc.createdAt, decisionAt: kyc.decisionAt, licenceExpiry: kyc.licenceExpiry, rejectionReason: kyc.rejectionReason, verifiedName: [kyc.verifiedFirstName, kyc.verifiedLastName].filter(Boolean).join(' ') || undefined } : null,
      cards: cards.map((c) => ({ brand: c.brand, last4: c.last4, expMonth: c.expMonth, expYear: c.expYear, isDefault: c.isDefault, addedAt: c.createdAt })),
      documents: docs.map((d) => ({ id: d._id, category: d.category, forVehicle: !!d.vehicleId, status: d.verification?.status, reason: d.verification?.reason, expiresAt: d.expiresAt, addedAt: d.createdAt })),
      host: host ? {
        id: host._id, displayName: host.displayName, hostType: host.hostType, verificationStatus: host.verificationStatus, totalTrips: host.totalTrips,
        ratingAvg: host.ratingAvg, ratingCount: host.ratingCount, vehicles, createdAt: host.createdAt,
        taxId: last4(host.taxInfo?.taxId), payouts: host.bankingDetails?.stripeConnectedAccountId ? (host.bankingDetails.verified ? 'Connected and verified' : 'Connected, not verified') : 'Not set up',
      } : null,
      bookings: bookings.items.map((b) => ({ _id: b._id, code: b.code, status: b.status, period: b.period, total: b.priceBreakdown?.total, createdAt: b.createdAt })),
      activity,
      riskFlags,
    };
  },
};
