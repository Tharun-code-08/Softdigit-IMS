import type { Prisma } from '@prisma/client';
import { loadLawValues } from '../../hr-settings/law-values';
import type { LineDetail } from '../month/month-lines';
import { addUp } from '../month/finished';
import { payMonth } from '../month-pay';
import { halfYearStart, monthsLater, monthText } from '../pay-months';
import { takesProfessionalTax } from '../run/other-runs';
import { type DueRun, loadDues as loadRunDues, loadPayDays } from '../run/pay-day.loader';
import { runsOnlyOwnerSees } from '../seen-pay';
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

/** A leaver or an extra run without people is a draft that was given up. */
const HAS_PEOPLE = { OR: [{ type: 'MONTHLY' }, { people: { some: {} } }] } satisfies Prisma.PayrollRunWhereInput;

/** Pay in the sense of the taxes: without it a run takes none. A refund alone is no pay. Arrears say themselves how much of them is pay. */
const HAS_PAY = { type: 'EARNING', source: { not: 'ARREARS' }, wageGroup: { not: 'NEVER' }, amount: { gt: 0 } } satisfies Prisma.PayslipLineWhereInput;

const OF_RUN = { id: true, type: true, periodYear: true, periodMonth: true, lastDay: true } satisfies Prisma.PayrollRunSelect;

/** The dues of every month with an approved run of the new payroll, and those for which something was paid or filed, in one read. A month counts what every run holds of it, also one of a later month. */
export async function loadDues(db: Tx, companyId: string, today: Date): Promise<LoadedDues> {
  const from = monthsLater(today, -MONTHS);
  const kept = { companyId, period: { gte: from } };
  const [law, payroll, hidden, runs, payslips, payments, files, ofOwner, places, payDays, onlyHidden, openSlips, salaries] = await Promise.all([
    loadLawValues(db),
    db.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true, esiSince: true, firstMonth: true } }),
    db.employee.findMany({ where: { companyId, payHiddenAt: { not: null } }, orderBy: { payHiddenAt: 'desc' }, select: { payHiddenAt: true, joiningDate: true, exitDate: true } }),
    db.payrollRun.findMany({ where: { companyId, method: 'FULL', ...HAS_PEOPLE }, select: { ...OF_RUN, ownerOnly: true, status: true, bookedOn: true, pfAdmin: true, bookedPfAdmin: true, adminShopId: true }, orderBy: { id: 'asc' } }),
    db.payslip.findMany({
      where: { companyId, run: APPROVED, OR: [{ forYear: { gt: from.getUTCFullYear() } }, { forYear: from.getUTCFullYear(), forMonth: { gt: from.getUTCMonth() } }] },
      select: {
        id: true, employeeId: true, forYear: true, forMonth: true, holdsMonth: true, run: { select: { ...OF_RUN, ownerOnly: true, bookedOn: true } }, employee: { select: { payHiddenAt: true } }, statutory: true,
        _count: { select: { lines: { where: HAS_PAY } } },
        lines: { where: { kind: { in: ['PF_MISSED', 'PROFESSIONAL_TAX', 'INCOME_TAX', 'ARREARS'] } }, select: { kind: true, amount: true, detail: true } },
      },
    }),
    db.hrDuePayment.findMany({ where: kept, select: { kind: true, period: true, ownerOnly: true, enteredAt: true, takenBackAt: true } }),
    db.hrDueFile.findMany({ where: kept, select: { kind: true, period: true, ownerOnly: true } }),
    ownersMonths(db, companyId),
    db.hrLocalBody.findMany({ where: { companyId }, select: { id: true, kind: true } }),
    loadPayDays(db, companyId, from, monthsLater(today, 0)),
    runsOnlyOwnerSees(db, { companyId }),
    db.payslip.findMany({
      where: { companyId, run: { method: 'FULL', status: { in: ['DRAFT', 'REVIEW'] } } },
      select: { employeeId: true, forYear: true, forMonth: true, run: { select: { ownerOnly: true } }, employee: { select: { payHiddenAt: true } }, statutory: { select: { month: true } } },
    }),
    db.hrPayment.findMany({ where: { companyId, paidOn: { gte: from } }, select: { runId: true, employeeId: true, paidOn: true, state: true, run: { select: { ownerOnly: true } } } }),
  ]);
  const hiddenSince = hidden[0]?.payHiddenAt ?? null;
  const dues = new Map<string, StoredDue & { owners: Set<string> }>();
  const leaverDue = await loadRunDues(db, companyId, runs.filter(({ type }) => type === 'LEAVER'));
  /** The month in which the pay of a salary month is due. */
  const paidIn = (month: Date) => monthsLater(payDays.dueOf(month), 0);
  /** The same for a run. The law gives an extra run no day of its own, so it goes by the pay day of its month, as a monthly one does. */
  const runPaidIn = (run: DueRun) => {
    const leaver = run.type === 'LEAVER' ? leaverDue(run) : null;
    return leaver ? monthsLater(leaver, 0) : paidIn(payMonth(run.periodYear, run.periodMonth).start);
  };
  const paidOn = new Map(salaries.filter(({ state }) => state === 'PAID').map(({ runId, employeeId, paidOn: day }) => [`${runId} ${employeeId}`, day!]));
  /** The month in which somebody was paid by a run. Until then, also once the money came back, the one in which that pay is due. */
  const incomeMonth = (run: DueRun, employeeId: string) => {
    const day = paidOn.get(`${run.id} ${employeeId}`);
    return day ? monthsLater(day, 0) : runPaidIn(run);
  };
  const isBehind = ({ kind, period }: Due) => (month: Date) => ofOwner.has(monthText(month)) && (kind !== 'INCOME_TAX' || paidIn(month).getTime() === period.getTime());
  /** The months of income tax that a run of the Owner's belongs or belonged to. */
  const ownersTax = new Set([...salaries.filter(({ run }) => run.ownerOnly).map(({ paidOn: day }) => day!), ...runs.filter(({ ownerOnly }) => ownerOnly).map(runPaidIn)].map(monthText));
  const at = (due: Due) => {
    const key = dueId(due);
    const facts = dues.get(key) ?? { due, parts: NO_PARTS(), owners: new Set<string>(), hasOwnersRun: salaryMonthsOf(due).some(isBehind(due)) || (due.kind === 'INCOME_TAX' && ownersTax.has(monthText(due.period))), isShown: false, approved: null, open: null, kept: null };
    dues.set(key, facts);
    return facts;
  };
  const pfAndEsi = (month: Date): Due[] => [dueOf('PF', month), dueOf('ESI', month)];
  /** The dues to which the pay of a month can bring something, whichever run pays it. Income tax goes by the payment. */
  const duesOf = (month: Date): Due[] => [
    ...pfAndEsi(month), dueOf('PROFESSIONAL_TAX', halfYearStart(month)), ...(isFundMonth(law, payMonth(month.getUTCFullYear(), month.getUTCMonth() + 1)) ? [dueOf('WELFARE_FUND', month)] : []),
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
  const setOpen = (map: Map<string, Known>, key: string, isOwners: boolean) => map.set(key, knownWith(map.get(key) ?? null, isOwners));
  for (const run of runs) {
    const { id, periodYear, periodMonth, ownerOnly, status } = run;
    const { start } = payMonth(periodYear, periodMonth);
    if (start < from) continue;
    // One in which only somebody hidden is left is not there for others.
    const isOwners = ownerOnly || onlyHidden.has(id);
    const isOpen = status === 'DRAFT' || status === 'REVIEW';
    if (isOpen) setOpen(openMonths, monthText(start), isOwners);
    for (const due of [...duesOf(start), dueOf('INCOME_TAX', runPaidIn(run))]) {
      if (isOpen) {
        setOpen(open, dueId(due), isOwners);
        continue;
      }
      const facts = at(due);
      facts.isShown ||= !isOwners;
      facts.approved = knownWith(facts.approved, isOwners);
    }
    if (!isOpen) (at(dueOf('PF', start)).charges ??= []).push({ isOwners, isBooked: run.bookedOn !== null, amount: run.bookedPfAdmin ?? run.pfAdmin, shopId: run.adminShopId });
  }
  // A run can also hold the pay of earlier months, and arrears for them.
  for (const { employeeId, forYear, forMonth, run, employee, statutory } of openSlips) {
    const isOwners = run.ownerOnly || employee.payHiddenAt !== null;
    const month = payMonth(forYear, forMonth).start;
    setOpen(openMonths, `${employeeId} ${monthText(month)}`, isOwners);
    for (const due of [...duesOf(month), ...statutory.flatMap((row) => pfAndEsi(row.month))]) setOpen(open, dueId(due), isOwners);
  }
  const takenTax: PtPart[] = [];
  for (const { id: payslipId, employeeId, forYear, forMonth, run, holdsMonth, employee, statutory, lines, _count } of payslips) {
    const whose = { employeeId, isOwners: run.ownerOnly || employee.payHiddenAt !== null, payslipId, isBooked: run.bookedOn !== null };
    const month = payMonth(forYear, forMonth).start;
    const ofRun = payMonth(run.periodYear, run.periodMonth).start;
    const incomeTax = dueOf('INCOME_TAX', incomeMonth(run, employeeId));
    const touched = [...duesOf(month), incomeTax];
    const countedArrears = addUp(lines.map(({ detail }) => (detail as LineDetail | null)?.of === 'ARREARS' ? (detail as Extract<LineDetail, { of: 'ARREARS' }>).counts : null));
    paid.set(employeeId, [...(paid.get(employeeId) ?? []), {
      // A payslip with nothing but arrears takes no tax.
      month, run: ofRun, isOwners: whose.isOwners, isExtra: !takesProfessionalTax(run.type), hasPay: _count.lines > 0 || (holdsMonth !== null && countedArrears.gt(0)), tax: addUp(statutory.map(({ professionalTax }) => professionalTax)), taxBefore: addUp(statutory.map(({ professionalTaxBefore }) => professionalTaxBefore)),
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
      if (kind === 'INCOME_TAX' && amount.gt(0)) at(incomeTax).parts.income.push({ ...whose, payslipId, month, tax: amount });
      if (detail?.of === 'PROFESSIONAL_TAX') takenTax.push(ptPart(amount, detail, whose));
      if (detail?.of !== 'PF_MISSED') continue;
      const start = new Date(`${detail.month}-01`);
      const missed = at(dueOf('PF', start));
      missed.parts.pf.push(missedPfPart(detail, whose, law));
      missed.approved = knownWith(missed.approved, whose.isOwners);
      if (whose.isOwners) for (const due of pfAndEsi(start)) at(due).owners.add(employeeId);
    }
    for (const due of touched) {
      const facts = at(due);
      facts.approved = knownWith(facts.approved, whose.isOwners);
      if (whose.isOwners) facts.owners.add(employeeId);
      else facts.isShown = true;
    }
  }
  const halfYears = [...dues.values()].filter(({ due: { kind, period } }) => kind === 'PROFESSIONAL_TAX' && period >= from).map(({ due }) => due.period).sort((a, b) => a.getTime() - b.getTime());
  const isOpen = (employeeId: string, month: Date, isOwners: boolean) => [monthText(month), `${employeeId} ${monthText(month)}`].some((key) => isKnown(isOwners, openMonths.get(key) ?? null));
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
