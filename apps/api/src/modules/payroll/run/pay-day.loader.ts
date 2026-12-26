import type { PayrollRun, Prisma } from '@prisma/client';
import { ruleOn } from '../../hr-settings/company-rules';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';
import type { RosterHoliday } from '../../hr-setup/roster-day';
import { payMonth } from '../month-pay';
import { monthsLater } from '../pay-months';
import { loadLeaverDue } from './other.loader';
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

export type DueRun = Pick<PayrollRun, 'id' | 'type' | 'periodYear' | 'periodMonth' | 'lastDay'>;
/**
 * When the pay of each of these runs is due: a monthly one by the pay day, and a leaver run soon after the last working day. The law gives
 * an extra run no day of its own.
 */
export async function loadDues(db: Prisma.TransactionClient, companyId: string, runs: readonly DueRun[]): Promise<(run: DueRun) => Date | null> {
  const [monthly, leaving] = [runs.filter(({ type }) => type === 'MONTHLY').map(monthOf), runs.filter(({ type }) => type === 'LEAVER')];
  const times = monthly.map((month) => month.getTime());
  const payDays = monthly.length ? await loadPayDays(db, companyId, new Date(Math.min(...times)), new Date(Math.max(...times))) : null;
  const people = leaving.length ? await db.hrRunPerson.findMany({ where: { companyId, runId: { in: leaving.map(({ id }) => id) } }, select: { runId: true, employeeId: true } }) : [];
  const whoseRun = new Map(people.map(({ runId, employeeId }) => [runId, employeeId]));
  const leaverOf = ({ id, lastDay }: DueRun) => { const employeeId = whoseRun.get(id); return employeeId && lastDay ? { employeeId, lastDay } : null; };
  const leaverDue = await loadLeaverDue(db, companyId, leaving.flatMap((run) => leaverOf(run) ?? []));
  return (run) => {
    if (run.type === 'MONTHLY') return payDays!.dueOf(monthOf(run));
    const leaver = run.type === 'LEAVER' && leaverOf(run);
    return leaver ? leaverDue(leaver) : null;
  };
}
const monthOf = ({ periodYear, periodMonth }: Pick<DueRun, 'periodYear' | 'periodMonth'>): Date => payMonth(periodYear, periodMonth).start;
