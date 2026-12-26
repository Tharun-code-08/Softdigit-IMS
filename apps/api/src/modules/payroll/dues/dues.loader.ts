import type { Prisma } from '@prisma/client';
import { type LawRow, loadLawValues } from '../../hr-settings/law-values';
import type { LineDetail } from '../month/month-lines';
import { type Employment, payMonth } from '../month-pay';
import { monthsLater, monthText } from '../pay-months';
import { runsOnlyOwnerSees } from '../seen-pay';
import { type EsiPart, missedPfPart, type PfPart, pfPart } from './due-amounts';
import { ownersMonths } from './owners-months';

type Tx = Prisma.TransactionClient;

/** So many months are listed. */
const MONTHS = 24;

/** What the payslips of approved runs hold for a month. `owners`: people whose pay of it only the Owner sees. */
export type MonthOfDues = { pf: PfPart[]; esi: EsiPart[]; owners: ReadonlySet<string>; /** A run of the Owner's pays something of it, whatever became of the run. */ hasOwnersRun: boolean; /** A run that others see too pays this month. */ isShown: boolean; /** Its run was sent back: what was paid or filed is still there, and nothing is owed until it is approved again. */ waits: boolean };
export type LoadedDues = {
  law: LawRow[]; pfSince: Date | null; esiSince: Date | null;
  /** When the pay of somebody of the company was hidden last, of those who are hidden now. A payment from before can hold it. */
  hiddenSince: Date | null;
  /** When those work here whose pay is hidden now. */
  hidden: Employment[];
  months: ReadonlyMap<string, MonthOfDues>;
};

/** The runs whose amounts are owed. The older payroll keeps none. */
export const APPROVED = { method: 'FULL', status: { in: ['APPROVED', 'PAID'] } } satisfies Prisma.PayrollRunWhereInput;

/** Every month with an approved run of the new payroll, or with something that was paid or filed for it, in one read. A month counts what every run holds of it, also one of a later month. */
export async function loadDues(db: Tx, companyId: string, today: Date): Promise<LoadedDues> {
  const from = monthsLater(today, -MONTHS);
  const kept = { where: { companyId, period: { gte: from } }, select: { period: true, ownerOnly: true } };
  const [law, payroll, hidden, runs, payslips, payments, files, ofOwner, onlyHidden] = await Promise.all([
    loadLawValues(db),
    db.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true, esiSince: true } }),
    db.employee.findMany({ where: { companyId, payHiddenAt: { not: null } }, orderBy: { payHiddenAt: 'desc' }, select: { payHiddenAt: true, joiningDate: true, exitDate: true } }),
    db.payrollRun.findMany({ where: { companyId, ...APPROVED }, select: { id: true, periodYear: true, periodMonth: true, ownerOnly: true } }),
    db.payslip.findMany({
      where: { companyId, run: APPROVED, OR: [{ forYear: { gt: from.getUTCFullYear() } }, { forYear: from.getUTCFullYear(), forMonth: { gt: from.getUTCMonth() } }] },
      select: {
        employeeId: true, forYear: true, forMonth: true, run: { select: { ownerOnly: true } }, employee: { select: { payHiddenAt: true } }, statutory: true,
        lines: { where: { kind: 'PF_MISSED' }, select: { detail: true } },
      },
    }),
    db.hrDuePayment.findMany(kept),
    db.hrDueFile.findMany(kept),
    ownersMonths(db, companyId),
    runsOnlyOwnerSees(db, { companyId, ...APPROVED }),
  ]);
  const months = new Map<string, { pf: PfPart[]; esi: EsiPart[]; owners: Set<string>; hasOwnersRun: boolean; isShown: boolean; waits: boolean }>();
  const monthOf = (start: Date) => {
    const key = monthText(start);
    const month = months.get(key) ?? { pf: [], esi: [], owners: new Set<string>(), hasOwnersRun: ofOwner.has(key), isShown: false, waits: false };
    months.set(key, month);
    return month;
  };
  for (const { id, periodYear, periodMonth, ownerOnly } of runs) {
    const { start } = payMonth(periodYear, periodMonth);
    if (start >= from) monthOf(start).isShown ||= !(ownerOnly || onlyHidden.has(id));
  }
  for (const { employeeId, forYear, forMonth, run, employee, statutory, lines } of payslips) {
    const whose = { employeeId, isOwners: run.ownerOnly || employee.payHiddenAt !== null };
    const touched = [payMonth(forYear, forMonth).start];
    // The run of a later month can pay this one, when it had none or left the person out.
    if (!whose.isOwners) monthOf(touched[0]).isShown = true;
    for (const row of statutory) {
      const month = monthOf(row.month);
      touched.push(row.month);
      if (!whose.isOwners) month.isShown = true;
      const pf = pfPart(row, whose);
      if (pf) month.pf.push(pf);
      if (row.esiEmployee) month.esi.push({ ...whose, employee: row.esiEmployee, employer: row.esiEmployer! });
    }
    for (const { detail: stored } of lines) {
      const detail = stored as LineDetail | null;
      if (detail?.of !== 'PF_MISSED') continue;
      const start = new Date(`${detail.month}-01`);
      touched.push(start);
      monthOf(start).pf.push(missedPfPart(detail, whose, law));
    }
    if (whose.isOwners) for (const start of touched) monthOf(start).owners.add(employeeId);
  }
  const owed = new Set(months.keys());
  for (const { period, ownerOnly } of [...payments, ...files]) {
    const month = monthOf(period);
    month.waits = !owed.has(monthText(period));
    // What everybody was told of before stays with them.
    month.isShown ||= !ownerOnly;
  }
  for (const key of months.keys()) if (key < monthText(from)) months.delete(key);
  return { law, pfSince: payroll?.pfSince ?? null, esiSince: payroll?.esiSince ?? null, hiddenSince: hidden[0]?.payHiddenAt ?? null, hidden, months };
}
