import type { Prisma, SalaryComponent } from '@prisma/client';
import { ruleOn } from '../../hr-settings/company-rules';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';
import { loadLawValues } from '../../hr-settings/law-values';
import { monthOf } from '../month-pay';
import { NOT_CORRECTED } from '../pay-lines';
import { groupBy } from '../run-staff';
import type { MonthPart, RunRules } from './month-lines';
import type { MonthCompany, MonthPerson } from './person-month';

type Tx = Prisma.TransactionClient;

export type LoadedPart = MonthPart & Pick<SalaryComponent, 'code' | 'isActive'>;
/** `payHiddenAt`: whoever has one is in no run, and only the Owner hears of them. */
export type LoadedPerson = MonthPerson & { userId: string | null; payHiddenAt: Date | null };
/** `rules`: null when nobody has chosen where the days of the month come from. */
export type LoadedMonth = Omit<MonthCompany, 'parts'> & { rules: RunRules | null; parts: ReadonlyMap<string, LoadedPart>; people: LoadedPerson[] };

/**
 * Everything that the payslips of a month are made from, in as many queries for 200 people as for one. `start`: its first day.
 * The people are those who can belong to it, and whoever has something typed for it. With an id: only that person.
 */
export async function loadMonth(db: Tx, companyId: string, start: Date, employeeId?: string): Promise<LoadedMonth> {
  const month = monthOf(start);
  const typed = { month: start, takenOutAt: null };
  const ofPerson = { companyId, employeeId };
  const canBelong = {
    AND: [
      { OR: [{ joiningDate: null }, { joiningDate: { lte: month.end } }] },
      // At work with a last day in the past: they are named, so they must not be missing here.
      { OR: [{ exitDate: null }, { exitDate: { gte: month.start } }, { isActive: true, status: 'ACTIVE' }] },
    ],
  } satisfies Prisma.EmployeeWhereInput;
  const [employees, lines, parts, inputs, jobLines, facts, rules, law] = await Promise.all([
    db.employee.findMany({
      where: { companyId, ...(employeeId ? { id: employeeId } : { OR: [canBelong, { payInputs: { some: typed } }] }) },
      orderBy: [{ employeeCode: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, employeeCode: true, userId: true, status: true, isActive: true, payType: true, joiningDate: true, exitDate: true, payHiddenAt: true },
    }),
    db.employeeSalaryStructureLine.findMany({
      where: { ...ofPerson, effectiveFrom: { lte: month.end }, AND: [NOT_CORRECTED, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: month.start } }] }] },
      orderBy: [{ componentId: 'asc' }, { effectiveFrom: 'asc' }],
      select: { employeeId: true, componentId: true, unit: true, amount: true, payType: true, effectiveFrom: true, effectiveTo: true, endReason: true, createdAt: true },
    }),
    db.salaryComponent.findMany({ where: { companyId }, select: { id: true, code: true, name: true, type: true, kind: true, wageGroup: true, percentOfId: true, reducedForUnpaid: true, isActive: true } }),
    db.hrPayInput.findMany({ where: { ...ofPerson, ...typed }, select: { employeeId: true, id: true, kind: true, componentId: true, amount: true, number: true, missedMonth: true, paidBy: true, consent: true, enteredAt: true } }),
    db.hrJobLine.findMany({ where: ofPerson, select: { employeeId: true, validFrom: true, legalGroup: true } }),
    db.hrPersonStatutory.findMany({ where: { ...ofPerson, notPaidFrom: { not: null } }, select: { employeeId: true, notPaidFrom: true } }),
    loadCompanyRules(db, companyId),
    loadLawValues(db),
  ]);
  const byPerson = <T extends { employeeId: string }>(rows: T[]) => {
    const groups = groupBy(rows, (row) => row.employeeId);
    return (id: string) => groups.get(id) ?? [];
  };
  const [linesOf, inputsOf, jobsOf, factsOf] = [byPerson(lines), byPerson(inputs), byPerson(jobLines), byPerson(facts)];
  const daysFrom = ruleOn(rules, 'DAYS_FROM', month.start);
  return {
    rules: daysFrom && { DAYS_FROM: daysFrom },
    parts: new Map(parts.map((part) => [part.id, part])),
    law, pfSince: null, esiSince: null,
    people: employees.map((person) => ({
      ...person, lines: linesOf(person.id), inputs: inputsOf(person.id), jobLines: jobsOf(person.id), notPaidFrom: factsOf(person.id)[0]?.notPaidFrom ?? null,
      pfCovers: [], esiCovers: [], owed: [], finished: [],
    })),
  };
}
