import type { Prisma } from '@prisma/client';
import { loadLawValues } from '../../hr-settings/law-values';
import type { LineDetail } from '../month/month-lines';
import { payMonth } from '../month-pay';
import { halfYearStart, monthsLater, monthText } from '../pay-months';
import { loadPayDays } from '../run/pay-day.loader';
import { isFundMonth } from '../statutory/welfare-fund';
import { missedPfPart, pfPart } from './due-amounts';
import { type Due, dueId, dueOf, salaryMonthsOf } from './due-kinds';
import { type DueFacts, isFromBefore, type LoadedDues, NO_PARTS } from './due-rules';
import { ownersMonths } from './owners-months';
import { ptPart, type PtPart } from './tax-dues';
import { type PaidMonth, untakenTax } from './untaken-tax';

type Tx = Prisma.TransactionClient;

/** So many months are listed. */
const MONTHS = 24;

/** The runs whose amounts are owed. The older payroll keeps none. */
export const APPROVED = { method: 'FULL', status: { in: ['APPROVED', 'PAID'] } } satisfies Prisma.PayrollRunWhereInput;

/** The dues of every month with an approved run of the new payroll, and those for which something was paid or filed, in one read. A month counts what every run holds of it, also one of a later month. */
export async function loadDues(db: Tx, companyId: string, today: Date): Promise<LoadedDues> {
  const from = monthsLater(today, -MONTHS);
  const kept = { companyId, period: { gte: from } };
  const [law, payroll, hidden, runs, payslips, payments, files, ofOwner, places, payDays] = await Promise.all([
    loadLawValues(db),
    db.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true, esiSince: true } }),
    db.employee.findMany({ where: { companyId, payHiddenAt: { not: null } }, orderBy: { payHiddenAt: 'desc' }, select: { payHiddenAt: true, joiningDate: true, exitDate: true } }),
    db.payrollRun.findMany({ where: { companyId, ...APPROVED }, select: { periodYear: true, periodMonth: true, ownerOnly: true } }),
    db.payslip.findMany({
      where: { companyId, run: APPROVED, OR: [{ forYear: { gt: from.getUTCFullYear() } }, { forYear: from.getUTCFullYear(), forMonth: { gt: from.getUTCMonth() } }] },
      select: {
        id: true, employeeId: true, forYear: true, forMonth: true, run: { select: { ownerOnly: true } }, employee: { select: { payHiddenAt: true } }, statutory: true,
        lines: { where: { kind: { in: ['PF_MISSED', 'PROFESSIONAL_TAX', 'INCOME_TAX'] } }, select: { kind: true, amount: true, detail: true } },
      },
    }),
    db.hrDuePayment.findMany({ where: kept, select: { kind: true, period: true, ownerOnly: true, enteredAt: true, takenBackAt: true } }),
    db.hrDueFile.findMany({ where: kept, select: { kind: true, period: true, ownerOnly: true } }),
    ownersMonths(db, companyId),
    db.hrLocalBody.findMany({ where: { companyId }, select: { id: true, kind: true } }),
    loadPayDays(db, companyId, from, monthsLater(today, 0)),
  ]);
  const hiddenSince = hidden[0]?.payHiddenAt ?? null;
  const dues = new Map<string, DueFacts & { owners: Set<string> }>();
  // Until a run says when it was paid, its pay counts as paid on the day on which it is due.
  const paidIn = (month: Date) => monthsLater(payDays.dueOf(month), 0);
  const isBehind = ({ kind, period }: Due) => (month: Date) => ofOwner.has(monthText(month)) && (kind !== 'INCOME_TAX' || paidIn(month).getTime() === period.getTime());
  const at = (due: Due) => {
    const key = dueId(due);
    const facts = dues.get(key) ?? { due, parts: NO_PARTS(), owners: new Set<string>(), hasOwnersRun: salaryMonthsOf(due).some(isBehind(due)), isShown: false, waits: false, kept: null };
    dues.set(key, facts);
    return facts;
  };
  const pfAndEsi = (month: Date): Due[] => [dueOf('PF', month), dueOf('ESI', month)];
  /** All dues to which the pay of a month can bring something. */
  const duesOf = (month: Date): Due[] => [
    ...pfAndEsi(month), dueOf('PROFESSIONAL_TAX', halfYearStart(month)), dueOf('INCOME_TAX', paidIn(month)), ...(isFundMonth(law, payMonth(month.getUTCFullYear(), month.getUTCMonth() + 1)) ? [dueOf('WELFARE_FUND', month)] : []),
  ];
  const paid = new Map<string, PaidMonth[]>();
  /** A tax can be for an older half-year than the month that takes it, so it says itself who may hear of it. */
  const addTax = (part: PtPart) => {
    const facts = at(dueOf('PROFESSIONAL_TAX', part.halfYear));
    facts.parts.pt.push(part);
    if (part.isOwners) facts.owners.add(part.employeeId);
    else facts.isShown = true;
  };
  for (const { periodYear, periodMonth, ownerOnly } of runs) {
    const { start } = payMonth(periodYear, periodMonth);
    if (start >= from) for (const due of duesOf(start)) at(due).isShown ||= !ownerOnly;
  }
  for (const { id: payslipId, employeeId, forYear, forMonth, run, employee, statutory, lines } of payslips) {
    const whose = { employeeId, isOwners: run.ownerOnly || employee.payHiddenAt !== null };
    const month = payMonth(forYear, forMonth).start;
    const touched = duesOf(month);
    paid.set(employeeId, [...(paid.get(employeeId) ?? []), { month, isOwners: whose.isOwners }]);
    for (const row of statutory) {
      touched.push(...pfAndEsi(row.month));
      const pf = pfPart(row, whose);
      if (pf) at(dueOf('PF', row.month)).parts.pf.push(pf);
      if (row.esiEmployee) at(dueOf('ESI', row.month)).parts.esi.push({ ...whose, employee: row.esiEmployee, employer: row.esiEmployer! });
      if (row.welfareEmployer.gt(0)) at(dueOf('WELFARE_FUND', row.month)).parts.fund.push({ ...whose, employee: row.welfareEmployee, employer: row.welfareEmployer });
    }
    for (const { kind, amount, detail: stored } of lines) {
      const detail = stored as LineDetail | null;
      if (kind === 'INCOME_TAX' && amount.gt(0)) at(dueOf('INCOME_TAX', paidIn(month))).parts.income.push({ ...whose, payslipId, month, tax: amount });
      if (detail?.of === 'PROFESSIONAL_TAX') addTax(ptPart(amount, detail, whose));
      if (detail?.of !== 'PF_MISSED') continue;
      const start = new Date(`${detail.month}-01`);
      touched.push(...pfAndEsi(start));
      at(dueOf('PF', start)).parts.pf.push(missedPfPart(detail, whose, law));
    }
    for (const due of touched) {
      const { owners } = at(due);
      if (whose.isOwners) owners.add(employeeId);
    }
  }
  if (places.length) {
    const halfYears = [...dues.values()].filter(({ due: { kind, period } }) => kind === 'PROFESSIONAL_TAX' && period >= from).map(({ due }) => due.period).sort((a, b) => a.getTime() - b.getTime());
    for (const part of await untakenTax(db, companyId, halfYears, paid)) addTax(part);
  }
  const owed = new Set(dues.keys());
  // Others hear nothing of what the Owner has taken back.
  const told = payments.map(({ enteredAt, takenBackAt, ownerOnly, ...payment }) => ({ ...payment, ownerOnly: ownerOnly || (!!takenBackAt && isFromBefore(enteredAt, hiddenSince)) }));
  for (const { kind, period, ownerOnly } of [...told, ...files]) {
    const due = dueOf(kind, period);
    const facts = at(due);
    // The other months of a half-year can be approved while the one that took the tax is not.
    facts.waits = kind === 'PF' || kind === 'ESI' ? !owed.has(dueId(due)) : !Object.values(facts.parts).some((own) => own.length);
    if (facts.kept !== 'ALL') facts.kept = ownerOnly ? 'OWNER' : 'ALL';
    // What everybody was told of before stays with them.
    facts.isShown ||= !ownerOnly;
  }
  // The pay that was paid in the first month can be of the one before it, which is not read.
  for (const [key, { due: { kind, period } }] of dues) if (period < from || (kind === 'INCOME_TAX' && period.getTime() === from.getTime())) dues.delete(key);
  return { law, pfSince: payroll?.pfSince ?? null, esiSince: payroll?.esiSince ?? null, hiddenSince, hidden, kindOfPlace: (placeId) => places.find(({ id }) => id === placeId)?.kind ?? null, dues };
}
