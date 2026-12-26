import type { PayrollRun, Prisma } from '@prisma/client';
import { ruleOn } from '../../hr-settings/company-rules';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';
import type { RosterHoliday } from '../../hr-setup/roster-day';
import { payMonth } from '../month-pay';
import { monthsLater } from '../pay-months';
import { payDue } from './pay-day';

type PayDays = { holidays: RosterHoliday[]; dueOf: (month: Date) => Date };

/** When the pay of each month from `from` to `to` is due, by the setting of its first day. With the holidays of these months and of the one after them. */
export async function loadPayDays(db: Prisma.TransactionClient, companyId: string, from: Date, to: Date): Promise<PayDays> {
  const [rules, payroll, rows] = await Promise.all([
    loadCompanyRules(db, companyId),
    db.hrPayroll.findUnique({ where: { companyId }, select: { defaultShopId: true } }),
    db.hrHoliday.findMany({ where: { companyId, date: { gte: from, lt: monthsLater(to, 2) } }, select: { date: true, name: true, allShops: true, shops: { select: { shopId: true } } } }),
  ]);
  const holidays = rows.map(({ shops, ...holiday }) => ({ ...holiday, shopIds: shops.map(({ shopId }) => shopId) }));
  return { holidays, dueOf: (month) => payDue(month, ruleOn(rules, 'PAY_DAY', month), holidays, payroll?.defaultShopId ?? null) };
}

/** When the pay of a run is due. The law gives a run beside the monthly one no day of its own. */
export const dueOfRun = ({ type, periodYear, periodMonth }: Pick<PayrollRun, 'type' | 'periodYear' | 'periodMonth'>, { dueOf }: Pick<PayDays, 'dueOf'>): Date | null =>
  (type === 'EXTRA' ? null : dueOf(payMonth(periodYear, periodMonth).start));
