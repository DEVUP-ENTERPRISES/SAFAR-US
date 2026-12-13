let plan = { enabled: true, perDayCents: 4672, reviewHours: 24 };
jest.mock('../../platform-config/application/platform-config.service', () => ({ platformConfigService: { get: async () => ({ insurance: { catodrivePlan: plan }, protection: [] }) } }));

import { catodrivePlan, CATODRIVE_PLAN_CODE } from './protection-plans';

describe('CatoDrive Insurance on CatoDrive checkout', () => {
  it('is priced per day from admin settings, under our name, powered by Wheelbase', async () => {
    expect(await catodrivePlan()).toEqual({ code: CATODRIVE_PLAN_CODE, label: 'CatoDrive Insurance', description: 'Powered by Wheelbase', pricePerDay: 4672 });
  });
  it('is not offered when switched off', async () => {
    plan = { ...plan, enabled: false };
    expect(await catodrivePlan()).toBeNull();
  });
});
