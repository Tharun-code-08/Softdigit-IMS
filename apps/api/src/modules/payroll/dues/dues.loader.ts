import type { Prisma } from '@prisma/client';
import { loadLawValues } from '../../hr-settings/law-values';
import type { LineDetail } from '../month/month-lines';
import { addUp } from '../month/finished';
import { payMonth } from '../month-pay';
import { halfYearStart, monthsLater, monthText } from '../pay-months';
import { loadPayDays } from '../run/pay-day.loader';
import { isFundMonth } from '../statutory/welfare-fund';
import { missedPfPart, pfPart } from './due-amounts';
import { type Due, dueId, dueOf, salaryMonthsOf } from './due-kinds';
import { isFromBefore, isKnown, type Known, knownWith, type LoadedDues, NO_PARTS, type StoredDue } from './due-rules';
import { owedTax, type PaidMonth } from './owed-tax';
import { ownersMonths } from './owners-months';
import { ptPart, type PtPart } from './tax-dues';

type Tx = Prisma.TransactionClient;

/** So many months are listed. */
const MONTHS = 24;

/** The runs whose amounts are owed. The older payroll keeps none. */
export const APPROVED = { method: 'FULL', status: { in: ['APPROVED', 'PAID'] } } satisfies Prisma.PayrollRunWhereInput;

/** Pay in the sense of the taxes: without it a run takes none. A refund alone is no pay. */
const HAS_PAY = { type: 'EARNING', wageGroup: { not: 'NEVER' }, amount: { gt: 0 } } satisfies Prisma.PayslipLineWhereInput;

/** The dues of every month with an approved run of the new payroll, and those for which something was paid or filed, in one read. A month counts what every run holds of it, also one of a later month. */
export async function loadDues(db: Tx, companyId: string, today: Date): Promise<LoadedDues> {
  const from = monthsLater(today, -MONTHS);
  const kept = { companyId, period: { gte: from } };
  const [law, payroll, hidden, runs, payslips, payments, files, ofOwner, places, payDays] = await Promise.all([
    loadLawValues(db),
    db.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true, esiSince: true, firstMonth: true } }),
    db.employee.findMany({ where: { companyId, payHiddenAt: { not: null } }, orderBy: { payHiddenAt: 'desc' }, select: { payHiddenAt: true, joiningDate: true, exitDate: true } }),
    db.payrollRun.findMany({ where: { companyId, method: 'FULL' }, select: { periodYear: true, periodMonth: true, ownerOnly: true, status: true } }),
    db.payslip.findMany({
      where: { companyId, run: APPROVED, OR: [{ forYear: { gt: from.getUTCFullYear() } }, { forYear: from.getUTCFullYear(), forMonth: { gt: from.getUTCMonth() } }] },
      select: {
        id: true, employeeId: true, forYear: true, forMonth: true, run: { select: { ownerOnly: true } }, employee: { select: { payHiddenAt: true } }, statutory: true,
        _count: { select: { lines: { where: HAS_PAY } } },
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
  const dues = new Map<string, StoredDue & { owners: Set<string> }>();
  // Until a run says when it was paid, its pay counts as paid on the day on which it is due.
  const paidIn = (month: Date) => monthsLater(payDays.dueOf(month), 0);
  const isBehind = ({ kind, period }: Due) => (month: Date) => ofOwner.has(monthText(month)) && (kind !== 'INCOME_TAX' || paidIn(month).getTime() === period.getTime());
  const at = (due: Due) => {
    const key = dueId(due);
    const facts = dues.get(key) ?? { due, parts: NO_PARTS(), owners: new Set<string>(), hasOwnersRun: salaryMonthsOf(due).some(isBehind(due)), isShown: false, approved: null, open: null, kept: null };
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
    facts.approved = knownWith(facts.approved, part.isOwners);
    if (part.isOwners) facts.owners.add(part.employeeId);
    else facts.isShown = true;
  };
  const [open, openMonths] = [new Map<string, Known>(), new Map<string, Known>()];
  for (const { periodYear, periodMonth, ownerOnly, status } of runs) {
    const { start } = payMonth(periodYear, periodMonth);
    if (start < from) continue;
    const isOpen = status === 'DRAFT' || status === 'REVIEW';
    if (isOpen) openMonths.set(monthText(start), knownWith(openMonths.get(monthText(start)) ?? null, ownerOnly));
    for (const due of duesOf(start)) {
      if (isOpen) {
        open.set(dueId(due), knownWith(open.get(dueId(due)) ?? null, ownerOnly));
        continue;
      }
      const facts = at(due);
      facts.isShown ||= !ownerOnly;
      facts.approved = knownWith(facts.approved, ownerOnly);
    }
  }
  const takenTax: PtPart[] = [];
  for (const { id: payslipId, employeeId, forYear, forMonth, run, employee, statutory, lines, _count } of payslips) {
    const whose = { employeeId, isOwners: run.ownerOnly || employee.payHiddenAt !== null };
    const month = payMonth(forYear, forMonth).start;
    const touched = duesOf(month);
    paid.set(employeeId, [...(paid.get(employeeId) ?? []), {
      month, isOwners: whose.isOwners, hasPay: _count.lines > 0, tax: addUp(statutory.map(({ professionalTax }) => professionalTax)), taxBefore: addUp(statutory.map(({ professionalTaxBefore }) => professionalTaxBefore)),
    }]);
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
      if (detail?.of === 'PROFESSIONAL_TAX') takenTax.push(ptPart(amount, detail, whose));
      if (detail?.of !== 'PF_MISSED') continue;
      const start = new Date(`${detail.month}-01`);
      touched.push(...pfAndEsi(start));
      at(dueOf('PF', start)).parts.pf.push(missedPfPart(detail, whose, law));
    }
    for (const due of touched) {
      const facts = at(due);
      facts.approved = knownWith(facts.approved, run.ownerOnly);
      if (whose.isOwners) facts.owners.add(employeeId);
    }
  }
  const halfYears = [...dues.values()].filter(({ due: { kind, period } }) => kind === 'PROFESSIONAL_TAX' && period >= from).map(({ due }) => due.period).sort((a, b) => a.getTime() - b.getTime());
  const isOpen = (month: Date, isOwners: boolean) => isKnown(isOwners, openMonths.get(monthText(month)) ?? null);
  for (const part of places.length ? await owedTax(db, companyId, halfYears, { from, paid, taken: takenTax, payDay: payDays.dueOf, isOpen }) : takenTax) addTax(part);
  // Others hear nothing of what the Owner has taken back.
  const told = payments.map(({ enteredAt, takenBackAt, ownerOnly, ...payment }) => ({ ...payment, ownerOnly: ownerOnly || (!!takenBackAt && isFromBefore(enteredAt, hiddenSince)) }));
  for (const { kind, period, ownerOnly } of [...told, ...files]) {
    const due = dueOf(kind, period);
    const facts = at(due);
    facts.kept = knownWith(facts.kept, ownerOnly);
    // What everybody was told of before stays with them.
    facts.isShown ||= !ownerOnly;
  }
  for (const [key, facts] of dues) facts.open = open.get(key) ?? null;
  // The pay that was paid in the first month can be of the one before it, which is not read.
  for (const [key, { due: { kind, period } }] of dues) if (period < from || (kind === 'INCOME_TAX' && period.getTime() === from.getTime())) dues.delete(key);
  return { law, pfSince: payroll?.pfSince ?? null, esiSince: payroll?.esiSince ?? null, firstMonth: payroll?.firstMonth ?? null, hiddenSince, hidden, kindOfPlace: (placeId) => places.find(({ id }) => id === placeId)?.kind ?? null, dues };
}
