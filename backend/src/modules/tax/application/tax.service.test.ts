import { taxService } from './tax.service';
import { TaxRuleModel } from '../infrastructure/tax-rule.model';
import { connectTestDb, disconnectTestDb } from '../../../testing/mongo';
import { money } from '../../../core/types/money';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

describe('Texas motor vehicle rental tax by trip length', () => {
  beforeAll(async () => {
    await TaxRuleModel.deleteMany({});
    const base = { scope: 'state', matchValue: 'TX', kind: 'rental_excise', label: 'Texas motor vehicle rental tax', effectiveFrom: new Date('2026-01-01') };
    await TaxRuleModel.create({ ...base, rateBps: 1000, minDays: 0, maxDays: 30 });
    await TaxRuleModel.create({ ...base, rateBps: 625, minDays: 31, maxDays: 180 });
  });

  it('charges 10% on a trip of up to 30 days', async () => {
    const q = await taxService.quote(money(149_500, 'USD'), { state: 'TX', days: 13 });
    expect(q.total.amount).toBe(14_950);
    expect(q.lines).toHaveLength(1);
    expect((await taxService.quote(money(10_000, 'USD'), { state: 'tx', days: 30 })).total.amount).toBe(1_000);
  });

  it('charges 6.25% from 31 to 180 days, and nothing on a lease past 180 days', async () => {
    expect((await taxService.quote(money(100_000, 'USD'), { state: 'TX', days: 31 })).total.amount).toBe(6_250);
    expect((await taxService.quote(money(100_000, 'USD'), { state: 'TX', days: 181 })).total.amount).toBe(0);
  });

  it('charges nothing outside Texas', async () => {
    expect((await taxService.quote(money(100_000, 'USD'), { state: 'OK', days: 5 })).total.amount).toBe(0);
  });
});
