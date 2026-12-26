import type { Prisma, SalaryComponent } from '@prisma/client';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { ruleOn } from '../../hr-settings/company-rules';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';
import { loadLawValues } from '../../hr-settings/law-values';
import type { FactsAction, HrChange } from '../../employees/hr-history';
import { monthOf, payMonth } from '../month-pay';
import { monthsLater, monthStart } from '../pay-months';
import { forMonthOf, heldMonths } from '../run/held';
import { isLastWay, isOwners, type MonthState, stateOf } from '../run/whose-month';
import { monthsInOwnersDrafts } from '../run/whose-month.loader';
import { groupBy } from '../run-staff';
import { loadTaxFacts } from '../statutory/tax-facts';
import { isFundMonth, mostPeople, twelveMonthsTo } from '../statutory/welfare-fund';
import { bookedOf, type DebtRow, debtsOf, FINISHED, finishedPay, FOR_EARLIER_MONTHS, MONTHS_BACK, planThen } from './finished';
import type { MonthPart, RunRules } from './month-lines';
import type { StoredSlip } from './old-month';
import type { MonthCompany } from './person-month';
import type { RunCompany, RunPerson } from './person-run';
import { awayDays, type FinishedRun, openMonth } from './whose-months';

type Tx = Prisma.TransactionClient;

export type LoadedPart = MonthPart & Pick<SalaryComponent, 'code' | 'isActive'>;
/**
 * `payHiddenAt`: only the Owner hears of whoever has one. `whose`: whose run holds the month, and `state`: how far the month is for this
 * person. In a month of HR's nothing is said of what a run of the Owner's holds of the person, because HR reads what comes of it; that it
 * is paid and taken always counts.
 */
export type LoadedPerson = RunPerson & { userId: string | null; payHiddenAt: Date | null; state: MonthState };
/** `rules`: null when nobody has chosen where the days of the month come from. */
type Loaded = { rules: RunRules | null; parts: ReadonlyMap<string, LoadedPart>; people: LoadedPerson[] };
export type LoadedMonth = Omit<MonthCompany, 'parts'> & Pick<RunCompany, 'finishedRuns'> & Loaded;
export type LoadedRun = Omit<RunCompany, 'parts'> & Loaded;

/** The run that something is worked out for. `id`: null for one that is not made yet. `reviewedAt`: null for a draft. */
export type ReadFor = { id: string | null; month: Date; reviewedAt: Date | null; /** Only for a leaver or an extra run: who is in it, and whether it is the Owner's. */ other?: { people: string[]; ownerOnly: boolean } };

/**
 * One month as it is now. `start`: its first day. The people are those who can belong to it, whoever has something typed for it, and whoever
 * has a payslip that holds it. `employeeId`: only that person, or these. Of earlier months only what is owed and what was taken is read.
 */
export async function loadMonth(db: Tx, companyId: string, start: Date, { employeeId }: { employeeId?: string | { in: string[] } } = {}): Promise<LoadedMonth> {
  const { mostPeople: most, ...loaded } = await load(db, companyId, start, { from: start, run: null, employeeId });
  return { ...loaded, mostPeople: most.get(start.getTime()) ?? 0 };
}

/**
 * A run with the months before it that are looked at again, in as many queries for 200 people as for one. What its own payslips have taken
 * and booked does not count as taken, or calculated again they would take less. While it is in review, neither does anything of a run that
 * was sent for review after it, so no run is out of date by itself.
 */
export const loadRun = (db: Tx, companyId: string, run: ReadFor): Promise<LoadedRun> => load(db, companyId, run.month, { from: monthsLater(run.month, -MONTHS_BACK), run, employeeId: run.other && { in: run.other.people } });

/** `from`: the first month of which the payslips are read with all their earnings. */
async function load(db: Tx, companyId: string, start: Date, { from, run, employeeId }: { from: Date; run: ReadFor | null; employeeId?: string | { in: string[] } }): Promise<LoadedRun> {
  const month = monthOf(start);
  const ofPerson = { companyId, employeeId };
  const back = monthsLater(start, -MONTHS_BACK);
  const lookedAt = { gte: back, lte: start };
  const reviewedAt = run?.reviewedAt ?? null;
  const otherRun = { ...FINISHED, ...(run?.id && { id: { not: run.id } }), ...(reviewedAt && { reviewedAt: { lt: reviewedAt } }) } satisfies Prisma.PayrollRunWhereInput;
  // What was paid back or closed after the review changes nothing of the run, and what was taken back since was there.
  const live = (reviewedAt ? { enteredAt: { lt: reviewedAt }, OR: [{ takenBackAt: null }, { takenBackAt: { gte: reviewedAt } }] } : { takenBackAt: null }) satisfies Prisma.HrOwedPaymentWhereInput;
  const canBelong = {
    AND: [
      { OR: [{ joiningDate: null }, { joiningDate: { lte: month.end } }] },
      // At work with a last day in the past: they are named, so they must not be missing here.
      { OR: [{ exitDate: null }, { exitDate: { gte: month.start } }, { isActive: true, status: 'ACTIVE' }] },
    ],
  } satisfies Prisma.EmployeeWhereInput;
  const [employees, entries, parts, inputs, jobLines, facts, rules, law, payroll, pfCovers, esiCovers, owed, payslips, ownPayslips, runs, held, drafted, timeZone, lastDays, marks] = await Promise.all([
    db.employee.findMany({
      where: { companyId, ...(employeeId ? { id: employeeId } : { OR: [canBelong, { payInputs: { some: { month: start, runId: null, takenOutAt: null } } }, { payslips: { some: { holdsMonth: start } } }] }) },
      orderBy: [{ employeeCode: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, employeeCode: true, userId: true, status: true, isActive: true, payType: true, joiningDate: true, exitDate: true, payHiddenAt: true, shopId: true, createdAt: true },
    }),
    // All of them: a line that was taken out or replaced says what was known at an earlier moment.
    db.employeeSalaryStructureLine.findMany({
      where: ofPerson, orderBy: [{ componentId: 'asc' }, { effectiveFrom: 'asc' }],
      select: {
        employeeId: true, id: true, componentId: true, unit: true, amount: true, payType: true, effectiveFrom: true, effectiveTo: true, endReason: true, createdAt: true, typedOn: true, endedOn: true, endedAt: true, voidedAt: true,
      },
    }),
    db.salaryComponent.findMany({ where: { companyId }, select: { id: true, code: true, name: true, type: true, kind: true, wageGroup: true, percentOfId: true, reducedForUnpaid: true, countsForPt: true, taxable: true, isActive: true } }),
    db.hrPayInput.findMany({
      // PF of an earlier month can be typed for another month that is not paid yet either.
      where: { ...ofPerson, runId: null, takenOutAt: null, OR: [{ month: { gte: from, lte: start } }, { kind: 'PF_MISSED', month: { gte: back, lte: start } }] },
      select: { employeeId: true, id: true, month: true, kind: true, componentId: true, amount: true, number: true, missedMonth: true, paidBy: true, consent: true, reason: true, enteredAt: true },
    }),
    db.hrJobLine.findMany({ where: ofPerson, select: { employeeId: true, validFrom: true, legalGroup: true, employmentType: true, apprentice: true } }),
    db.hrPersonStatutory.findMany({ where: { ...ofPerson, OR: [{ notPaidFrom: { not: null } }, { ptFreeReason: { not: null } }] }, select: { employeeId: true, notPaidFrom: true, ptFreeReason: true } }),
    loadCompanyRules(db, companyId),
    loadLawValues(db),
    db.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true, esiSince: true, firstMonth: true, defaultShopId: true } }),
    db.hrPfCover.findMany({ where: ofPerson, select: { employeeId: true, month: true, cover: true, employeeOn: true, employerOn: true, proposed: true } }),
    db.hrEsiCover.findMany({ where: ofPerson, select: { employeeId: true, month: true, cover: true, until: true, proposed: true } }),
    db.hrOwed.findMany({
      where: { ...ofPerson, OR: [{ kind: 'ADVANCE' }, { kind: 'OVERPAID', run: otherRun }, { kind: 'OTHER', month: run?.other ? { lte: start } : { lt: start }, run: otherRun }] },
      select: {
        employeeId: true, id: true, kind: true, month: true, componentId: true, amount: true, givenOn: true, monthlyCut: true, firstCut: true, skipped: true, parts: true, changedAt: true, run: { select: { ownerOnly: true } },
        payments: { where: live, select: { how: true, amount: true } },
      },
    }),
    // Also of later months, and of long ago when they took something that was owed.
    db.payslip.findMany({
      where: { ...ofPerson, run: otherRun, OR: [{ statutory: { some: { month: lookedAt } } }, { lines: { some: FOR_EARLIER_MONTHS } }] },
      select: {
        employeeId: true, forYear: true, forMonth: true, holdsMonth: true, run: { select: { id: true, ownerOnly: true, reviewedAt: true, approvedAt: true } },
        statutory: { where: { month: lookedAt }, omit: { payslipId: true, companyId: true } },
        lines: {
          where: { OR: [...FOR_EARLIER_MONTHS.OR, { kind: 'ARREARS' }, { type: 'EARNING', payslip: { OR: [{ holdsMonth: { gte: from, lte: start } }, { run: { type: { not: 'MONTHLY' } } }] } }] },
          select: { kind: true, source: true, componentId: true, owedId: true, name: true, type: true, amount: true, detail: true, wageGroup: true, countsForPt: true, taxable: true, month: true },
        },
      },
    }),
    // What a run in review has taken of each advance.
    run?.id && reviewedAt ? db.payslip.findMany({ where: { ...ofPerson, runId: run.id }, select: { employeeId: true, forYear: true, forMonth: true, lines: { where: { kind: 'ADVANCE' }, select: { owedId: true, detail: true } } } }) : [],
    db.payrollRun.findMany({ where: { companyId, type: 'MONTHLY', ...FINISHED }, select: { id: true, periodYear: true, periodMonth: true, ownerOnly: true, reviewedAt: true } }),
    // Of either payroll: before its start a month can be on trial here.
    heldMonths(db, companyId, { employeeId, OR: [{ holdsMonth: lookedAt }, forMonthOf(start)] }),
    monthsInOwnersDrafts(db, companyId, { employeeId }),
    companyTimeZone(db, companyId),
    db.hrLastDay.findMany({ where: { ...ofPerson, takenBackAt: { gte: from } }, select: { employeeId: true, day: true, takenBackAt: true } }),
    db.hrHistory.findMany({
      where: { ...ofPerson, action: 'PERSON_FACTS_SET' satisfies FactsAction, createdAt: { gte: from }, changes: { array_contains: [{ field: 'notPaidFrom' }] } }, select: { employeeId: true, changes: true, createdAt: true },
    }),
  ]);
  const firstMonth = payroll?.firstMonth ?? start;
  const oldest = from > firstMonth ? from : firstMonth;
  const taxes = await loadTaxFacts(db, companyId, oldest < start ? oldest : start, { runId: run?.id ?? null, reviewedBefore: reviewedAt, employeeIds: employeeId ? (typeof employeeId === 'string' ? [employeeId] : employeeId.in) : null });
  // Everybody who worked here, not only those of this month. In the other months nobody asks.
  const fundMonths: Date[] = [];
  for (let day = from; day <= start; day = monthsLater(day, 1)) if (isFundMonth(law, monthOf(day))) fundMonths.push(day);
  const everybody = fundMonths.length ? await db.employee.findMany({ where: { companyId }, select: { joiningDate: true, exitDate: true, status: true, isActive: true } }) : [];

  const byPerson = <T extends { employeeId: string | null }>(rows: T[]) => {
    const groups = groupBy(rows, (row) => row.employeeId!);
    return (id: string) => groups.get(id) ?? [];
  };
  const [entriesOf, inputsOf, jobsOf, factsOf, pfOf] = [byPerson(entries), byPerson(inputs), byPerson(jobLines), byPerson(facts), byPerson(pfCovers)];
  const [esiOf, owedOf, payslipsOf, ownPayslipsOf, lastDaysOf, marksOf] = [byPerson(esiCovers), byPerson(owed), byPerson(payslips), byPerson(ownPayslips), byPerson(lastDays), byPerson(marks)];
  const dayOf = (at: Date) => businessDate(at, timeZone);
  const dayOrNull = (at: Date | null) => at && dayOf(at);
  const allFinished = runs.map(({ periodYear, periodMonth, ...one }) => ({ ...one, month: payMonth(periodYear, periodMonth).start }));
  const isOther = ({ id, reviewedAt: at }: (typeof allFinished)[number]) => id !== run?.id && (!reviewedAt || (!!at && at < reviewedAt));
  const finishedRuns: FinishedRun[] = allFinished.filter(isOther);
  const otherIds = new Set(finishedRuns.map(({ id }) => id));
  const isThis = (day: Date) => day.getTime() === start.getTime();
  const isHrFinished = allFinished.some((one) => !one.ownerOnly && isThis(one.month));

  const daysFrom = ruleOn(rules, 'DAYS_FROM', month.start);
  return {
    rules: daysFrom && { DAYS_FROM: daysFrom },
    parts: new Map(parts.map((part) => [part.id, part])),
    law, pfSince: payroll?.pfSince ?? null, esiSince: payroll?.esiSince ?? null, firstMonth, defaultShopId: payroll?.defaultShopId ?? null, shops: taxes.shops, finishedRuns,
    mostPeople: new Map(fundMonths.map((day) => [day.getTime(), mostPeople(everybody, twelveMonthsTo(monthOf(day)), monthOf(day).end)])),
    people: employees.map(({ shopId, createdAt, ...person }) => {
      const { id, payHiddenAt } = person;
      const isHidden = payHiddenAt !== null;
      const [holding, ownersDrafts] = [held.get(id) ?? [], drafted.get(id) ?? []];
      const taken = holding.find((one) => isThis(one.month));
      const whose = { isHidden, taken, isLastWay: isLastWay({ isHidden, inOwnersDraft: ownersDrafts.some(isThis), isHrFinished }) };
      const open = openMonth({ whose, ownersDrafts }, { finishedRuns: allFinished }, start);
      const isTheirs = run?.other?.ownerOnly ?? isOwners(whose);

      const slips = payslipsOf(id).map(({ forYear, forMonth, holdsMonth, employeeId: _employeeId, ...slip }): StoredSlip => ({ ...slip, month: payMonth(forYear, forMonth).start, holdsMonth: holdsMonth !== null }));
      const earlier = slips.map((slip) => ({ ...slip, statutory: slip.statutory.filter((row) => row.month < start) }));
      const mayHold = ({ ownerOnly }: { ownerOnly: boolean }) => isTheirs || !ownerOnly;
      const ofOwner = finishedPay(earlier.filter(({ run: of }) => !mayHold(of)));
      // The months of a run of the Owner's stay out, and what it has taken for an earlier month is taken.
      const finished = finishedPay(earlier.map((slip) => (mayHold(slip.run) ? slip : { ...slip, statutory: [] })));
      const isOfOwner = (day: Date | null) => ofOwner.some((pay) => pay.month.getTime() === day?.getTime());
      const own = ownPayslipsOf(id).map(({ forYear, forMonth, lines }) => ({ month: payMonth(forYear, forMonth).start, lines }));
      const rows = owedOf(id).map(({ run: of, employeeId: _employeeId, changedAt, ...one }): DebtRow => {
        const row = { ...one, ownerOnly: of?.ownerOnly ?? false };
        return reviewedAt && changedAt && changedAt > reviewedAt ? planThen(row, own) : row;
      });
      const typed = inputsOf(id).filter(({ missedMonth }) => !isOfOwner(missedMonth));
      const pay = entriesOf(id);
      return {
        ...person, whose, state: stateOf(taken, open.isMissed),
        entries: pay.map((line) => ({ ...line, endTypedOn: dayOrNull(line.endedAt), voidedOn: dayOrNull(line.voidedAt) })),
        lines: pay.filter(({ endReason, effectiveFrom, effectiveTo }) => endReason !== 'CORRECTED' && effectiveFrom <= month.end && (!effectiveTo || effectiveTo >= from)),
        typed, inputs: typed.filter((input) => isThis(input.month)), jobLines: jobsOf(id),
        notPaidFrom: factsOf(id)[0]?.notPaidFrom ?? null, pfCovers: pfOf(id), esiCovers: esiOf(id),
        // What a run of the Owner's has taken of a rest is taken, whoever pays the month.
        ...debtsOf(rows.filter(mayHold), slips), booked: bookedOf(rows), finished, slips,
        held: holding.filter(({ runId }) => runId !== run?.id).map((one) => ({ ...one, isLater: !otherIds.has(one.runId) })), ownersDrafts,
        addedIn: person.joiningDate ? null : monthsLater(dayOf(createdAt), 0),
        away: awayDays(lastDaysOf(id).map(({ day, takenBackAt }) => ({ day, backOn: dayOf(takenBackAt!) })), marksOf(id).flatMap(({ changes, createdAt: at }) => markBack(changes as HrChange[], dayOf(at)))),
        ...taxes.of({ id, shopId }, isTheirs), isFree: !!factsOf(id)[0]?.ptFreeReason,
      };
    }),
  };
}

/** A mark "not paid through payroll" that was taken away, or moved to a later month. */
function markBack(changes: HrChange[], backOn: Date): { from: Date; backOn: Date }[] {
  const { from, to } = changes.find(({ field }) => field === 'notPaidFrom') ?? {};
  return from && (!to || to > from) ? [{ from: monthStart(from), backOn }] : [];
}
