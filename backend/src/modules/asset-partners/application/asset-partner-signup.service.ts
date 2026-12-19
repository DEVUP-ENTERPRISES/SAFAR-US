import type { PipelineStage } from 'mongoose';
import { AssetPartnerApplicationModel } from '../infrastructure/asset-partner-application.model';
import { AssetPartnerModel } from '../infrastructure/asset-partner.model';
import { UserModel } from '../../users/infrastructure/user.model';
import { HOUSE_FLEET_ROLE, STAFF_ROLES } from '../../../shared/constants/rbac';
import { notifyHouseFleet } from '../../notifications/application/notify-house-fleet';
import { logger } from '../../../infrastructure/logging/logger';
import { alertLeadership, opsLink } from './asset-partner-leadership-alert';

export interface PartnerSignup {
  _id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  emailVerified: boolean;
  signedUpAt: Date;
}

const SIGNUPS_PATH = '/ops/partners/signups';

/** People who came to the partner portal but have not sent a car application. */
export class AssetPartnerSignupService {
  /** Records the first visit as a would-be partner and tells the team once; safe to call on every visit. */
  async record(userId: string): Promise<void> {
    try {
      const user = await UserModel.findOneAndUpdate(
        { _id: userId, deletedAt: null, partnerSignupAt: null, roles: { $nin: [...STAFF_ROLES, HOUSE_FLEET_ROLE] } },
        { $set: { partnerSignupAt: new Date() } },
        { new: true },
      ).select('firstName lastName email').lean<{ firstName?: string; lastName?: string; email?: string }>();
      if (!user || (await this.hasApplied(userId, user.email))) return;
      const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || 'Someone';
      const title = `New partner sign-up: ${name}`;
      const body = `${name} created a partner account${user.email && user.email !== name ? ` (${user.email})` : ''}. They have not sent their car application yet.`;
      await Promise.all([
        notifyHouseFleet({ templateKey: 'asset_partner.signed_up', title, body, path: SIGNUPS_PATH, data: { userId } }),
        alertLeadership(title, [body], opsLink(SIGNUPS_PATH)),
      ]);
    } catch (err) {
      logger.warn({ err, userId }, 'partner sign-up alert failed');
    }
  }

  async list(opts: { emailVerified?: boolean; limit?: number; skip?: number } = {}): Promise<{ items: PartnerSignup[]; total: number }> {
    const [page] = await UserModel.aggregate<{ items: PartnerSignup[]; total: { n: number }[] }>([
      ...this.notApplied(opts.emailVerified),
      {
        $facet: {
          items: [
            { $sort: { partnerSignupAt: -1, _id: -1 } },
            { $skip: opts.skip ?? 0 },
            { $limit: Math.min(opts.limit ?? 25, 50) },
            { $project: { firstName: 1, lastName: 1, email: 1, phone: 1, emailVerified: 1, signedUpAt: '$partnerSignupAt' } },
          ],
          total: [{ $count: 'n' }],
        },
      },
    ]);
    return { items: page.items, total: page.total[0]?.n ?? 0 };
  }

  async count(): Promise<number> {
    const [row] = await UserModel.aggregate<{ n: number }>([...this.notApplied(), { $count: 'n' }]);
    return row?.n ?? 0;
  }

  private async hasApplied(userId: string, email?: string): Promise<boolean> {
    return !!(await AssetPartnerApplicationModel.exists({ $or: [{ submittedByUserId: userId }, ...(email ? [{ email }] : [])] }));
  }

  // Applications also match on email because the older public form had no account behind it.
  private notApplied(emailVerified?: boolean): PipelineStage.FacetPipelineStage[] {
    const applications = AssetPartnerApplicationModel.collection.name;
    const none = (as: string) => ({ [`${as}.0`]: { $exists: false } });
    const ids: PipelineStage.FacetPipelineStage[] = [{ $limit: 1 }, { $project: { _id: 1 } }];
    return [
      { $match: { partnerSignupAt: { $type: 'date' }, deletedAt: null, status: { $nin: ['banned', 'closed'] }, ...(emailVerified === undefined ? {} : { emailVerified }) } },
      { $project: { firstName: 1, lastName: 1, email: 1, phone: 1, emailVerified: 1, partnerSignupAt: 1 } },
      { $lookup: { from: AssetPartnerModel.collection.name, localField: '_id', foreignField: 'userId', pipeline: ids, as: 'partner' } },
      { $lookup: { from: applications, localField: '_id', foreignField: 'submittedByUserId', pipeline: ids, as: 'applied' } },
      { $lookup: { from: applications, let: { email: '$email' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$email', '$$email'] }, { $gt: ['$$email', null] }] } } }, ...ids], as: 'appliedByEmail' } },
      { $match: { ...none('partner'), ...none('applied'), ...none('appliedByEmail') } },
    ] as PipelineStage.FacetPipelineStage[];
  }
}

export const assetPartnerSignupService = new AssetPartnerSignupService();
