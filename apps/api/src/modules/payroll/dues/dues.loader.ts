import type { Prisma } from '@prisma/client';
import { loadLawValues } from '../../hr-settings/law-values';
import type { LineDetail } from '../month/month-lines';
import { payMonth } from '../month-pay';
import { monthsLater, monthText } from '../pay-months';
import { missedPfPart, pfPart } from './due-amounts';
import { type Due, dueId, type DueKind, dueOf, dueOfId, salaryMonthsOf } from './due-kinds';
import { type DueFacts, type LoadedDues, NO_PARTS } from './due-rules';
import { ownersMonths } from './owners-months';

type Tx = Prisma.TransactionClient;

/** So many months are listed. */
const MONTHS = 24;

/** The runs whose amounts are owed. The older payroll keeps none. */
export const APPROVED = { method: 'FULL', status: { in: ['APPROVED', 'PAID'] } } satisfies Prisma.PayrollRunWhereInput;

/** The dues of every month with an approved run of the new payroll, and those for which something was paid or filed, in one read. A month counts what every run holds of it, also one of a later month. */
export async function loadDues(db: Tx, companyId: string, today: Date): Promise<LoadedDues> {
  const from = monthsLater(today, -MONTHS);
  const kept = { where: { companyId, period: { gte: from } }, select: { kind: true, period: true, ownerOnly: true } };
  const [law, payroll, hidden, runs, payslips, payments, files, ofOwner] = await Promise.all([
    loadLawValues(db),
    db.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true, esiSince: true } }),
    db.employee.aggregate({ where: { companyId }, _max: { payHiddenAt: true } }),
    db.payrollRun.findMany({ where: { companyId, ...APPROVED }, select: { periodYear: true, periodMonth: true, ownerOnly: true } }),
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
  ]);
  const dues = new Map<string, DueFacts & { owners: Set<string> }>();
  const at = (due: Due) => {
    const key = dueId(due);
    const facts = dues.get(key) ?? { due, parts: NO_PARTS(), owners: new Set<string>(), hasOwnersRun: salaryMonthsOf(due).some((month) => ofOwner.has(monthText(month))), isShown: false, waits: false };
    dues.set(key, facts);
    return facts;
  };
  /** The dues to which a salary month can bring something. */
  const duesOf = (month: Date): Due[] => [dueOf('PF', month), dueOf('ESI', month)];
  for (const { periodYear, periodMonth, ownerOnly } of runs) {
    const { start } = payMonth(periodYear, periodMonth);
    if (start >= from) for (const due of duesOf(start)) at(due).isShown ||= !ownerOnly;
  }
  for (const { employeeId, forYear, forMonth, run, employee, statutory, lines } of payslips) {
    const whose = { employeeId, isOwners: run.ownerOnly || employee.payHiddenAt !== null };
    const touched = duesOf(payMonth(forYear, forMonth).start);
    for (const row of statutory) {
      touched.push(...duesOf(row.month));
      const pf = pfPart(row, whose);
      if (pf) at(dueOf('PF', row.month)).parts.pf.push(pf);
      if (row.esiEmployee) at(dueOf('ESI', row.month)).parts.esi.push({ ...whose, employee: row.esiEmployee, employer: row.esiEmployer! });
    }
    for (const { detail: stored } of lines) {
      const detail = stored as LineDetail | null;
      if (detail?.of !== 'PF_MISSED') continue;
      const start = new Date(`${detail.month}-01`);
      touched.push(...duesOf(start));
      at(dueOf('PF', start)).parts.pf.push(missedPfPart(detail, whose, law));
    }
    for (const due of touched) {
      const { owners } = at(due);
      if (whose.isOwners) owners.add(employeeId);
    }
  }
  const owed = new Set(dues.keys());
  for (const { kind, period, ownerOnly } of [...payments, ...files]) {
    const due = dueOfId(dueId({ kind: kind as DueKind, period }));
    if (!due) continue;
    const facts = at(due);
    facts.waits = !owed.has(dueId(due));
    // What everybody was told of before stays with them.
    facts.isShown ||= !ownerOnly;
  }
  for (const [key, { due }] of dues) if (due.period < from) dues.delete(key);
  return { law, pfSince: payroll?.pfSince ?? null, esiSince: payroll?.esiSince ?? null, hiddenSince: hidden._max.payHiddenAt, dues };
}
