import type { PayrollMethod, Prisma } from '@prisma/client';
import { formatDay } from '../pay-lines';
import { payMonth } from '../month-pay';
import { monthsLater } from '../pay-months';
import { groupBy } from '../run-staff';
import type { SlipLine } from './compare';
import type { Taken } from './whose-month';

type Tx = Prisma.TransactionClient;

/** The payslip that holds a month for somebody. `lastDay`, `days`: the last working day that it knew and the days it counts, null in the payroll of before. */
export type Held = { payslipId: string; runId: string; method: PayrollMethod; month: Date; reviewedAt: Date | null; lastDay: string | null; days: number | null };

/**
 * A month is held for somebody when a run that is past the draft, of either payroll, has a payslip of them for it. That is said in the
 * two queries of this file and nowhere else. The newest month before `month` that is held for each person, by their id: so the month
 * before is held exactly when it is that one. `withOwners`: also by a run of the Owner's, of which nobody else is told.
 */
export async function newestHeld(db: Pick<Tx, '$queryRaw'>, companyId: string, month: Date, withOwners: boolean): Promise<Map<string, Held>> {
  const rows = await db.$queryRaw<(Omit<Held, 'month'> & { employeeId: string; year: number; monthOfYear: number })[]>`
    SELECT DISTINCT ON (p.employee_id) p.employee_id AS "employeeId", p.id AS "payslipId", r.id AS "runId", r.method::text AS method, p.for_year AS year, p.for_month AS "monthOfYear",
      r.reviewed_at AS "reviewedAt", p.printed->>'lastDay' AS "lastDay", (p.printed->'days'->>'employed')::int AS days
    FROM payslips p JOIN payroll_runs r ON r.id = p.run_id
    WHERE p.company_id = ${companyId}::uuid AND r.status <> 'DRAFT' AND make_date(p.for_year, p.for_month, 1) < ${formatDay(month)}::date AND (${withOwners}::boolean OR NOT r.owner_only)
    ORDER BY p.employee_id, p.for_year DESC, p.for_month DESC, r.reviewed_at DESC NULLS LAST`;
  return new Map(rows.map(({ employeeId, year, monthOfYear, ...held }) => [employeeId, { ...held, month: payMonth(year, monthOfYear).start }]));
}

/** The months that are held for each person, by their id, each with the run that holds it. */
export async function heldMonths(db: Pick<Tx, 'payslip'>, companyId: string, which: Prisma.PayslipWhereInput): Promise<Map<string, (Taken & { month: Date })[]>> {
  const payslips = await db.payslip.findMany({
    where: { companyId, run: { status: { not: 'DRAFT' } }, AND: [which] }, select: { employeeId: true, forYear: true, forMonth: true, run: { select: { id: true, ownerOnly: true } } },
  });
  const held = groupBy(payslips, ({ employeeId }) => employeeId);
  return new Map([...held].map(([id, ofPerson]) => [id, ofPerson.map(({ forYear, forMonth, run }) => ({ runId: run.id, ownerOnly: run.ownerOnly, month: payMonth(forYear, forMonth).start }))]));
}

/** For the payslips of a month. */
export const forMonthOf = (day: Date) => ({ forYear: day.getUTCFullYear(), forMonth: day.getUTCMonth() + 1 }) satisfies Prisma.PayslipWhereInput;

export const SLIP_LINE = { componentId: true, kind: true, name: true, type: true, amount: true, detail: true } satisfies Prisma.PayslipLineSelect;

/** The lines of everybody for whom the month before `month` is held, by their id. */
export async function linesOfMonthBefore(db: Pick<Tx, 'payslipLine'>, held: ReadonlyMap<string, Held>, month: Date): Promise<Map<string, SlipLine[]>> {
  const before = monthsLater(month, -1).getTime();
  const payslips = [...held].flatMap(([employeeId, one]) => (one.month.getTime() === before ? [{ employeeId, id: one.payslipId }] : []));
  const lines = await db.payslipLine.findMany({ where: { payslipId: { in: payslips.map(({ id }) => id) } }, select: { ...SLIP_LINE, payslipId: true } });
  const linesOf = groupBy(lines, ({ payslipId }) => payslipId);
  return new Map(payslips.map(({ employeeId, id }) => [employeeId, (linesOf.get(id) ?? []) as SlipLine[]]));
}
