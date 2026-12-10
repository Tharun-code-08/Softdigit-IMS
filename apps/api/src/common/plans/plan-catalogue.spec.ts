import { readFileSync } from 'fs';
import { resolve } from 'path';
import { SubscriptionPlan } from '@prisma/client';
import { buildCatalogue, staticCatalogue2027 } from './plan-catalogue';
import { PLAN_LIMITS, PLAN_PRICING, orderAmountPaise } from './plan-config';

describe('plan catalogue', () => {
  it('matches the copy the landing page ships with (run scripts/generate-plan-catalogue.ts after a change)', () => {
    const file = resolve(__dirname, '../../../../web/src/lib/plan-catalogue.generated.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(JSON.stringify(staticCatalogue2027())));
  });

  it('2027: Trial 15 days, Starter ₹30,000 and Growth ₹60,000 a year before GST, yearly only', () => {
    const c = buildCatalogue('2027', { gstPercent: 18 });
    expect(c).toMatchObject({ version: '2027', trialDays: 15, billing: ['yearly'], gstPercent: 18 });
    expect(c.plans.map((p) => [p.id, p.name, p.yearlyPaise, p.monthlyPaise, p.perMonthRupees])).toEqual([
      ['TRIAL', 'Trial', null, null, null],
      ['PRO', 'Starter', 3_000_000, null, 2_500],
      ['PLUS', 'Growth', 6_000_000, null, 5_000],
    ]);
  });

  it('reads every limit from what is enforced, so the page cannot promise more than the server allows', () => {
    for (const version of ['legacy', '2027'] as const) {
      for (const plan of buildCatalogue(version, { gstPercent: 0 }).plans) {
        if (version === '2027') expect(plan.limits).toEqual(PLAN_LIMITS[plan.id]);
      }
    }
    const [trial, starter, growth] = buildCatalogue('2027', { gstPercent: 18 }).plans;
    expect(trial.limits).toEqual({ maxUsers: 2, maxWarehouses: 1, maxSkus: 500, maxIntegrations: 1 });
    expect(starter.limits).toEqual({ maxUsers: 3, maxWarehouses: 3, maxSkus: 10_000, maxIntegrations: 1 });
    expect(growth.limits).toEqual({ maxUsers: 6, maxWarehouses: 10, maxSkus: 50_000, maxIntegrations: 3 });
  });

  it('the feature lines quote the same numbers', () => {
    const [trial, starter, growth] = buildCatalogue('2027', { gstPercent: 18 }).plans;
    expect(starter.included[0]).toBe('3 users, 3 shops, 10,000 products');
    expect(growth.included[0]).toBe('6 users, 10 shops, 50,000 products');
    expect(trial.included).toEqual(expect.arrayContaining([expect.stringContaining('15 days'), expect.stringContaining('100 invoices')]));
  });

  it('promises only what the support table says', () => {
    const [, starter, growth] = buildCatalogue('2027', { gstPercent: 18 }).plans;
    expect(starter.support).toEqual({
      setup: 'Setup guidance included',
      training: '1 remote training session',
      hours: 'Monday to Saturday, 10 am to 7 pm, by email and WhatsApp',
      firstReply: 'First reply within 1 working day',
      dataMigration: 'Data migration as a paid service',
    });
    expect(growth.support?.training).toBe('2 remote training sessions');
    expect(growth.support?.firstReply).toBe('First reply within 4 working hours');
    const everything = JSON.stringify(buildCatalogue('2027', { gstPercent: 18 }));
    for (const banned of ['Priority support', 'uptime', 'single sign-on', 'dedicated deployment', 'SLA']) {
      expect(everything).not.toContain(banned);
    }
  });

  it('legacy: today\'s names, prices and monthly option, no GST', () => {
    const c = buildCatalogue('legacy', { gstPercent: 18 });
    expect(c).toMatchObject({ trialDays: 7, billing: ['monthly', 'yearly'], gstPercent: 0 });
    expect(c.plans.map((p) => p.name)).toEqual(['Trial', 'Pro', 'Plus']);
    const pro = c.plans.find((p) => p.id === SubscriptionPlan.PRO)!;
    expect(pro.monthlyPaise).toBe(PLAN_PRICING.pro.monthly.paise);
    expect(pro.yearlyPaise).toBe(orderAmountPaise('pro', 'yearly'));
  });
});
