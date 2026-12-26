import { type PayrollRun, Prisma } from '@prisma/client';
import type { Chosen, PayrollLine } from '../../../common/ledger-port/payroll-port';
import { dayBefore } from '../pay-lines';
import { employedDays, payMonth } from '../month-pay';
import { type CompanyPart, companyPart } from '../month/company-part';
import type { BookedKind, BookedSlip } from './salary-amounts';
import { type ShopDays, shopDaysOf } from './shop-days';

type Tx = Prisma.TransactionClient;

/** PF with everything that the company pays for earlier months. Null: a payslip without PF and ESI. */
const onTop = (part: CompanyPart | null): BookedSlip['company'] => ({
  pf: ['pf', 'pension', 'insurance', 'missedPf'].reduce((sum, key) => sum.plus(part?.[key as keyof CompanyPart] ?? 0), new Prisma.Decimal(0)),
  esi: new Prisma.Decimal(part?.esi ?? 0), welfareFund: new Prisma.Decimal(part?.welfareFund ?? 0),
});

/** The payslips of a run as the books need them, of each person the newest month last. In a draft the shops are those of now. */
export async function loadSlips(db: Tx, run: Pick<PayrollRun, 'id' | 'companyId'>, employeeIds?: string[]): Promise<(BookedSlip & { id: string })[]> {
  const payslips = await db.payslip.findMany({
    where: { runId: run.id, companyId: run.companyId, ...(employeeIds && { employeeId: { in: employeeIds } }) },
    orderBy: [{ employeeId: 'asc' }, { forYear: 'asc' }, { forMonth: 'asc' }],
    select: {
      id: true, employeeId: true, forYear: true, forMonth: true, net: true, shopDays: true,
      lines: { select: { kind: true, type: true, componentId: true, amount: true, detail: true, wageGroup: true } },
      statutory: { omit: { payslipId: true, companyId: true, month: true } },
      employee: { select: { joiningDate: true, exitDate: true, shopId: true, homeShops: { select: { validFrom: true, shopId: true } } } },
    },
  });
  const payroll = payslips.some(({ shopDays }) => !shopDays) ? await db.hrPayroll.findUnique({ where: { companyId: run.companyId }, select: { defaultShopId: true } }) : null;
  return payslips.map(({ id, employeeId, forYear, forMonth, net, lines, statutory, shopDays, employee }) => {
    const booked = lines.map((line) => ({ ...line, kind: line.kind as BookedKind }));
    const now = () => {
      if (!payroll?.defaultShopId) throw new Error('The company has no default shop');
      const month = payMonth(forYear, forMonth);
      const days = employedDays(employee, month);
      const lastBefore = employee.exitDate && employee.exitDate < month.start ? employee.exitDate : null;
      const homeShops = employee.homeShops.length ? employee.homeShops : [{ validFrom: null, shopId: employee.shopId }];
      return shopDaysOf(homeShops, { employed: days && { first: days.from, last: days.to }, lastBefore: lastBefore ?? (days ? null : dayBefore(month.start)) }, payroll.defaultShopId);
    };
    return { id, employeeId, net, lines: booked, company: onTop(companyPart(statutory, lines)), shopDays: (shopDays as ShopDays | null) ?? now() };
  });
}

/** What HR has chosen, read in the transaction of each step. `onlyInUse`: the parts that a payslip can still get. */
export async function loadChosen(db: Tx, companyId: string, { onlyInUse = false } = {}): Promise<Chosen> {
  const payroll = await db.hrPayroll.findUnique({ where: { companyId }, select: { lineAccounts: true } });
  const parts = await db.salaryComponent.findMany({
    where: { companyId, ...(onlyInUse && { isActive: true, kind: { not: 'OLD_STATUTORY' } }) }, orderBy: [{ type: 'asc' }, { name: 'asc' }], select: { id: true, name: true, type: true, accountId: true },
  });
  return { lines: (payroll?.lineAccounts ?? {}) as Partial<Record<PayrollLine, string>>, parts: Object.fromEntries(parts.map(({ id, ...part }) => [id, part])) };
}
