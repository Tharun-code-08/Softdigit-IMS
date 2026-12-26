import { Prisma, type SalaryComponent } from '@prisma/client';
import { loadPayDaysOf } from '../../hr-months/pay-days';
import { ruleOn } from '../../hr-settings/company-rules';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';
import { loadLawValues } from '../../hr-settings/law-values';
import { monthOf, type PayMonth } from '../month-pay';
import { dayBefore, NOT_CORRECTED } from '../pay-lines';
import { monthsLater } from '../pay-months';
import { isOwners, type WhoseMonth } from '../run/whose-month';
import { loadWhose } from '../run/whose-month.loader';
import { groupBy } from '../run-staff';
import { loadTaxFacts } from '../statutory/tax-facts';
import { isFundMonth, mostPeople, twelveMonthsTo } from '../statutory/welfare-fund';
import { FINISHED, finishedPay, FOR_EARLIER_MONTHS, MONTHS_BACK, stillOwed } from './finished';
import type { MonthPart, RunRules } from './month-lines';
import type { MonthCompany, MonthPerson } from './person-month';

type Tx = Prisma.TransactionClient;

export type LoadedPart = MonthPart & Pick<SalaryComponent, 'code' | 'isActive'>;
/**
 * `payHiddenAt`: only the Owner hears of whoever has one. `whose`: whose run holds the month. In a month of HR's nothing is said of
 * what a run of the Owner's holds of the person, because HR reads what comes of it.
 */
export type LoadedPerson = MonthPerson & { userId: string | null; payHiddenAt: Date | null; whose: WhoseMonth };
/** `rules`: null when nobody has chosen where the days of the month come from. */
export type LoadedMonth = Omit<MonthCompany, 'parts'> & { rules: RunRules | null; parts: ReadonlyMap<string, LoadedPart>; people: LoadedPerson[] };

const maternityOf = (facts: { maternityPaidBy: string | null; maternitySaidOn: Date | null } | undefined): MonthPerson['maternity'] =>
  (facts?.maternityPaidBy && facts.maternitySaidOn ? { paidBy: facts.maternityPaidBy as 'COMPANY' | 'ESI', saidOn: facts.maternitySaidOn } : null);

const INPUT = { id: true, kind: true, componentId: true, amount: true, number: true, missedMonth: true, paidBy: true, consent: true, enteredAt: true } satisfies Prisma.HrPayInputSelect;

/** Six days earlier: a week that ends in the month began then at the earliest. */
const weekBefore = (start: Date) => new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), -5));

/**
 * The closed days of a month, and of the last week before it: a day off in that week can still be paid. That week is read with what HR
 * changed since the month before was paid, because the payslip of now is the first that decides about the day off. The whole month before
 * is read only when something was typed for it: these numbers have no date.
 */
async function loadClosed(db: Tx, companyId: string, employeeIds: string[], { start, end }: PayMonth, before: Date) {
  const theirs = { companyId, employeeId: { in: employeeIds } };
  const typed = await db.hrPayInput.findMany({ where: { ...theirs, month: before, takenOutAt: null, kind: { in: ['UNPAID_DAYS', 'HOURS'] } }, select: { employeeId: true, ...INPUT } });
  const usual = await db.hrUsualShift.findMany({ where: theirs, select: { employeeId: true, validFrom: true, weeklyOffs: true } });
  const [earlier, own, lines] = [
    await loadPayDaysOf(db, companyId, employeeIds, [typed.length ? before : weekBefore(start), dayBefore(start)], 'NOW'), await loadPayDaysOf(db, companyId, employeeIds, [start, end], 'LOCKED'),
    await db.payslipLine.findMany({
      where: { detail: { path: ['paidAhead'], not: Prisma.AnyNull }, payslip: { companyId, employeeId: { in: employeeIds }, forYear: before.getUTCFullYear(), forMonth: before.getUTCMonth() + 1, run: { status: { not: 'DRAFT' } } } },
      select: { detail: true, payslip: { select: { employeeId: true } } },
    }),
  ];
  return {
    typedOf: (id: string) => typed.filter((one) => one.employeeId === id),
    usualOf: (id: string) => usual.filter((one) => one.employeeId === id),
    daysOf: (id: string) => [...(earlier.get(id) ?? []), ...(own.get(id) ?? [])],
    paidAheadOf: (id: string) => lines.filter(({ payslip }) => payslip.employeeId === id).flatMap(({ detail }) => (detail as { paidAhead?: string[] } | null)?.paidAhead ?? []),
  };
}

/**
 * Everything that the payslips of a month are made from, in as many queries for 200 people as for one. `start`: its first day.
 * The people are those who can belong to it, and whoever has something typed for it. `employeeId`: only that person. `runId`: the
 * run that this is for. What its own payslips have taken does not count as taken, or calculated again they would take less.
 */
export async function loadMonth(db: Tx, companyId: string, start: Date, { runId, employeeId }: { runId?: string; employeeId?: string } = {}): Promise<LoadedMonth> {
  const month = monthOf(start);
  // A day off of the month before can be paid in this one, by the pay of that day.
  const lastWeek = weekBefore(start);
  const typed = { month: start, takenOutAt: null };
  const ofPerson = { companyId, employeeId };
  const lookedAt = { month: { gte: monthsLater(start, -MONTHS_BACK), lt: start } };
  const canBelong = {
    AND: [
      { OR: [{ joiningDate: null }, { joiningDate: { lte: month.end } }] },
      // At work with a last day in the past: they are named, so they must not be missing here.
      { OR: [{ exitDate: null }, { exitDate: { gte: month.start } }, { isActive: true, status: 'ACTIVE' }] },
    ],
  } satisfies Prisma.EmployeeWhereInput;
  const [employees, lines, parts, inputs, jobLines, facts, rules, law, payroll, pfCovers, esiCovers, owed, payslips, whoseOf, taxes] = await Promise.all([
    db.employee.findMany({
      where: { companyId, ...(employeeId ? { id: employeeId } : { OR: [canBelong, { payInputs: { some: typed } }] }) },
      orderBy: [{ employeeCode: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, employeeCode: true, userId: true, status: true, isActive: true, payType: true, joiningDate: true, exitDate: true, payHiddenAt: true, shopId: true },
    }),
    db.employeeSalaryStructureLine.findMany({
      where: { ...ofPerson, effectiveFrom: { lte: month.end }, AND: [NOT_CORRECTED, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: lastWeek } }] }] },
      orderBy: [{ componentId: 'asc' }, { effectiveFrom: 'asc' }],
      select: { employeeId: true, componentId: true, unit: true, amount: true, payType: true, effectiveFrom: true, effectiveTo: true, endReason: true, createdAt: true },
    }),
    db.salaryComponent.findMany({ where: { companyId }, select: { id: true, code: true, name: true, type: true, kind: true, wageGroup: true, percentOfId: true, reducedForUnpaid: true, countsForPt: true, taxable: true, isActive: true } }),
    db.hrPayInput.findMany({ where: { ...ofPerson, ...typed }, select: { employeeId: true, ...INPUT } }),
    db.hrJobLine.findMany({ where: ofPerson, select: { employeeId: true, validFrom: true, legalGroup: true, employmentType: true, apprentice: true } }),
    db.hrPersonStatutory.findMany({ where: { ...ofPerson, OR: [{ notPaidFrom: { not: null } }, { ptFreeReason: { not: null } }, { maternityPaidBy: { not: null } }] }, select: { employeeId: true, notPaidFrom: true, ptFreeReason: true, maternityPaidBy: true, maternitySaidOn: true } }),
    loadCompanyRules(db, companyId),
    loadLawValues(db),
    db.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true, esiSince: true, firstMonth: true, defaultShopId: true } }),
    db.hrPfCover.findMany({ where: ofPerson, select: { employeeId: true, month: true, cover: true, employeeOn: true, employerOn: true, proposed: true } }),
    db.hrEsiCover.findMany({ where: ofPerson, select: { employeeId: true, month: true, cover: true, until: true, proposed: true } }),
    db.hrOwed.findMany({ where: { ...ofPerson, kind: 'OTHER', month: { lt: start } }, select: { employeeId: true, id: true, month: true, componentId: true, amount: true, run: { select: { ownerOnly: true } } } }),
    // Also of later months, and of long ago when they took something that was owed.
    db.payslip.findMany({
      where: { ...ofPerson, run: { ...FINISHED, id: { not: runId } }, OR: [{ statutory: { some: lookedAt } }, { lines: { some: FOR_EARLIER_MONTHS } }] },
      select: {
        employeeId: true, run: { select: { ownerOnly: true } },
        statutory: { where: lookedAt, select: { month: true, wages: true, pfEmployee: true, pension: true, pfEmployer: true, insurance: true } },
        lines: { where: FOR_EARLIER_MONTHS, select: { owedId: true, amount: true, detail: true } },
      },
    }),
    loadWhose(db, companyId, start),
    loadTaxFacts(db, companyId, start, { runId, employeeIds: employeeId ? [employeeId] : null }),
  ]);
  // Everybody who worked here, not only those of this month. In the other months nobody asks.
  const everybody = isFundMonth(law, month) ? await db.employee.findMany({ where: { companyId }, select: { joiningDate: true, exitDate: true, status: true, isActive: true } }) : [];
  const byPerson = <T extends { employeeId: string }>(rows: T[]) => {
    const groups = groupBy(rows, (row) => row.employeeId);
    return (id: string) => groups.get(id) ?? [];
  };
  const [linesOf, inputsOf, jobsOf, factsOf] = [byPerson(lines), byPerson(inputs), byPerson(jobLines), byPerson(facts)];
  const [pfOf, esiOf, owedOf, payslipsOf] = [byPerson(pfCovers), byPerson(esiCovers), byPerson(owed), byPerson(payslips)];
  const daysFrom = ruleOn(rules, 'DAYS_FROM', month.start);
  const isClosed = daysFrom === 'ATTENDANCE';
  const [oneDayPay, cutsLate, before] = [ruleOn(rules, 'ONE_DAY_PAY', month.start), ruleOn(rules, 'CUT_LATE', month.start), monthsLater(start, -1)];
  const daysBefore = payroll?.firstMonth && before >= payroll.firstMonth ? ruleOn(rules, 'DAYS_FROM', before) : null;
  const closed = isClosed ? await loadClosed(db, companyId, employees.map(({ id }) => id), month, before) : null;
  return {
    rules: daysFrom && (isClosed ? { DAYS_FROM: 'ATTENDANCE', ONE_DAY_PAY: oneDayPay, CUT_LATE: cutsLate } : { DAYS_FROM: 'TYPED' }),
    attendance: isClosed ? { oneDayPay, cutsLate } : null, daysBefore,
    parts: new Map(parts.map((part) => [part.id, part])),
    law, pfSince: payroll?.pfSince ?? null, esiSince: payroll?.esiSince ?? null, firstMonth: payroll?.firstMonth ?? month.start, defaultShopId: payroll?.defaultShopId ?? null, shops: taxes.shops,
    mostPeople: mostPeople(everybody, twelveMonthsTo(month), month.end),
    people: employees.map(({ shopId, ...person }) => {
      const whose = whoseOf(person);
      const mayHold = ({ run }: { run: { ownerOnly: boolean } | null }) => isOwners(whose) || !run?.ownerOnly;
      const ofOwner = finishedPay(payslipsOf(person.id).filter((payslip) => !mayHold(payslip)));
      // The months of a run of the Owner's stay out, and what it has taken for an earlier month is taken.
      const finished = finishedPay(payslipsOf(person.id).map((payslip) => (mayHold(payslip) ? payslip : { ...payslip, statutory: [] })));
      const isOfOwner = (month: Date | null) => ofOwner.some((pay) => pay.month.getTime() === month?.getTime());
      return {
        ...person, whose, lines: linesOf(person.id), inputs: inputsOf(person.id).filter(({ missedMonth }) => !isOfOwner(missedMonth)), jobLines: jobsOf(person.id),
        notPaidFrom: factsOf(person.id)[0]?.notPaidFrom ?? null, pfCovers: pfOf(person.id), esiCovers: esiOf(person.id),
        // What a run of the Owner's has taken of a rest is taken, whoever pays the month.
        owed: stillOwed(owedOf(person.id).filter(mayHold), payslipsOf(person.id)), finished,
        ...taxes.of({ id: person.id, shopId }, isOwners(whose)), isFree: !!factsOf(person.id)[0]?.ptFreeReason,
        ...(closed && { closedDays: closed.daysOf(person.id), paidAhead: closed.paidAheadOf(person.id), typedBefore: closed.typedOf(person.id), usual: closed.usualOf(person.id), maternity: maternityOf(factsOf(person.id)[0]) }),
      };
    }),
  };
}
