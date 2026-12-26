import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { type EmployeeSecretKind, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import { loadLinesOf } from '../../employees/account-store';
import { leaveStartOf, loadLeavePeople, readTypes } from '../../hr-leave/leave.loader';
import { addUp, leftOverOf } from '../month/finished';
import { type MonthNow, monthOfRun, type RunNow, type RunOf } from '../month/month-now';
import { monthOf } from '../month-pay';
import { monthInWords, monthText } from '../pay-months';
import { hasMoneyMoved } from '../payments/payment-store';
import { groupBy } from '../run-staff';
import { later, rupees } from '../statutory/covers';
import { forMonthOf } from './held';
import { runInWords } from './other-runs';
import { loadDues } from './pay-day.loader';
import { type PrintedPerson, printedOf } from './printed';
import { seesOwnersRuns } from './whose-month';

type Tx = Prisma.TransactionClient;

/**
 * For a run that goes to review: which payslip holds which month, what is printed on each beside its lines, and what the next runs take:
 * what did not fit into the pay, and pay of earlier months that was too much. `now`: what is stored, as calculating gives it.
 */
export async function freezeRun(tx: Tx, run: RunNow, now: MonthNow, hasLeave: boolean): Promise<void> {
  const { id: runId, companyId } = run;
  const { parts, included } = now;
  const people = await loadPrinted(tx, companyId, now, hasLeave);
  const { companyName: name } = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true } });
  const [due, today] = [(await loadDues(tx, companyId, [run]))(run), await companyToday(tx, companyId)];
  const accountDay = due ? later(due, today) : today;
  const printed = included.map(({ person: { id }, month: of, lines }) => JSON.stringify(printedOf(people.get(id)!, { name, parts }, lines, monthOf(of), accountDay)));
  const months = included.map(({ month: of }) => forMonthOf(of));
  // The database lets one payslip hold the month of a person, and no second one.
  await tx.$executeRaw`
    UPDATE payslips p SET printed = v.printed::jsonb, holds_month = CASE WHEN v.holds THEN make_date(p.for_year, p.for_month, 1) END
    FROM unnest(${included.map(({ person }) => person.id)}::uuid[], ${months.map(({ forYear }) => forYear)}::int[], ${months.map(({ forMonth }) => forMonth)}::int[],
      ${included.map(({ holdsMonth }) => holdsMonth)}::boolean[], ${printed}::text[]) AS v(employee_id, for_year, for_month, holds, printed)
    WHERE p.employee_id = v.employee_id AND p.for_year = v.for_year AND p.for_month = v.for_month AND p.run_id = ${runId}::uuid`;

  const madeAt = new Date();
  const left = [...groupBy(included, ({ person }) => person.id)].flatMap(([employeeId, slips]) => leftOverOf(slips).map((one) => ({ ...one, id: randomUUID(), employeeId })));
  await tx.hrOwed.createMany({ data: left.map((one) => ({ ...one, companyId, runId, madeAt })) });
  // The lines that take some of it in this run say from now on what they take it from.
  for (const { id, employeeId, kind, month: of } of left) {
    if (kind !== 'OVERPAID') continue;
    await tx.payslipLine.updateMany({ where: { payslip: { runId, employeeId }, kind, owedId: null, detail: { path: ['month'], equals: monthText(of) } }, data: { owedId: id } });
  }
}

/** Whether another run has the month of somebody since this one was read. */
export function isHeldTwice(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const { cause } = (error.meta?.driverAdapterError ?? {}) as { cause?: { kind?: string; originalCode?: string } };
  return error.code === 'P2002' || cause?.kind === 'UniqueConstraintViolation' || cause?.originalCode === '23505' || error.meta?.code === '23505';
}

/** By the id of the person. */
async function loadPrinted(tx: Tx, companyId: string, { included }: MonthNow, hasLeave: boolean): Promise<Map<string, PrintedPerson>> {
  const ids = included.map(({ person }) => person.id);
  const rows = await tx.employee.findMany({
    where: { companyId, id: { in: ids } },
    select: {
      id: true, name: true, employeeCode: true, fatherOrHusband: true, fatherOrHusbandName: true, joiningDate: true, exitDate: true, designation: true,
      department: { select: { name: true } }, shop: { select: { id: true, shopName: true } },
      jobLines: { select: { validFrom: true, designation: true, department: { select: { name: true } } } },
      homeShops: { select: { validFrom: true, shop: { select: { id: true, shopName: true } } } },
      secrets: { where: { kind: { in: ['UAN', 'ESI_NUMBER'] } }, select: { kind: true, hint: true } },
    },
  });
  const accounts = await loadLinesOf(tx, companyId, ids);
  const leave = hasLeave ? await loadLeave(tx, companyId, ids) : null;
  const payOf = new Map(included.map(({ person: { id, lines } }) => [id, lines]));
  return new Map(rows.map(({ id, designation, department, shop, jobLines, homeShops, secrets, ...person }) => {
    const endingOf = (kind: EmployeeSecretKind) => secrets.find((secret) => secret.kind === kind)?.hint || null;
    // Without lines the record holds on every day.
    const jobs = jobLines.length ? jobLines : [{ validFrom: null, designation, department }];
    const homes = homeShops.length ? homeShops : [{ validFrom: null, shop }];
    const theirs = leave?.people.get(id);
    return [id, {
      ...person, jobLines: jobs.map((line) => ({ ...line, department: line.department?.name ?? null })), homeShops: homes.map((line) => ({ validFrom: line.validFrom, shopId: line.shop?.id ?? null, shop: line.shop?.shopName ?? null })),
      pay: payOf.get(id)!, accounts: accounts.get(id) ?? [], uanEnding: endingOf('UAN'), esiEnding: endingOf('ESI_NUMBER'),
      leave: leave && theirs ? { person: theirs, types: leave.types, start: leave.start } : null,
    }];
  }));
}

/** Null: the company has not said from when on leave is kept here. */
async function loadLeave(tx: Tx, companyId: string, ids: string[]) {
  const start = await leaveStartOf(tx, companyId, await companyToday(tx, companyId));
  if (!start) return null;
  const people = await loadLeavePeople(tx, companyId, ids);
  return { start, types: await readTypes(tx, companyId), people: new Map(people.map((person) => [person.id, person])) };
}

/** For a run that goes back to draft. A draft of a later month that has taken something of it keeps its line, and is out of date. */
export async function unfreezeRun(tx: Tx, { id: runId, companyId }: RunOf): Promise<void> {
  await tx.payslip.updateMany({ where: { companyId, runId }, data: { printed: Prisma.DbNull, holdsMonth: null } });
  // assertNothingStandsOnIt has seen that nothing is paid back. What was taken back holds nothing any more, and the history keeps it.
  await tx.hrOwedPayment.deleteMany({ where: { companyId, owed: { runId }, takenBackAt: { not: null } } });
  await tx.hrOwed.deleteMany({ where: { companyId, runId } });
}

/**
 * Refuses to send a run back while a finished one that was sent for review after it stands on it: it has settled a month of this one too, has
 * booked pay of such a month as too much, or has taken what was left over here or PF that is missing for one of its months. A run of the
 * Owner's is named to nobody else, who hears of one of HR's as if it were the only one.
 */
export async function assertNothingStandsOnIt(tx: Tx, user: RequestUser, run: RunNow): Promise<void> {
  const { id: runId, companyId, reviewedAt } = run;
  const seesAll = seesOwnersRuns(user);
  // A row without wages and taxes, as with a gratuity alone, needs nothing of the month. Arrears do, also of a part that adds nothing to the wages.
  // By a query, because the same month and the same person have to be compared in every row.
  const standing = await tx.$queryRaw<{ id: string }[]>`
    WITH own AS (SELECT p.id, p.employee_id, p.holds_month FROM payslips p WHERE p.run_id = ${runId}::uuid),
      settled AS (SELECT own.employee_id, s.month FROM own JOIN payslip_statutory s ON s.payslip_id = own.id),
      later AS (
        SELECT r.id FROM payroll_runs r
        WHERE r.company_id = ${companyId}::uuid AND r.id <> ${runId}::uuid AND r.method = 'FULL' AND r.status <> 'DRAFT' AND (${reviewedAt}::timestamptz IS NULL OR r.reviewed_at > ${reviewedAt}::timestamptz)
      )
    SELECT later.id FROM later WHERE
      EXISTS (SELECT 1 FROM payslips p JOIN payslip_statutory s ON s.payslip_id = p.id JOIN settled ON settled.employee_id = p.employee_id AND settled.month = s.month
        WHERE p.run_id = later.id AND (p.holds_month = s.month OR s.wages > 0 OR s.professional_tax > 0 OR s.professional_tax_before > 0 OR s.welfare_employee > 0 OR s.pf_wages > 0 OR s.esi_wages > 0))
      OR EXISTS (SELECT 1 FROM payslips p JOIN payslip_lines l ON l.payslip_id = p.id JOIN settled ON settled.employee_id = p.employee_id AND settled.month = l.month WHERE p.run_id = later.id AND l.kind = 'ARREARS')
      OR EXISTS (SELECT 1 FROM payslips p JOIN payslip_lines l ON l.payslip_id = p.id JOIN hr_owed o ON o.id = l.owed_id WHERE p.run_id = later.id AND o.run_id = ${runId}::uuid)
      OR EXISTS (SELECT 1 FROM hr_owed o JOIN own ON own.employee_id = o.employee_id AND own.holds_month = o.month WHERE o.run_id = later.id AND o.kind = 'OVERPAID')
      OR EXISTS (SELECT 1 FROM payslips p JOIN payslip_lines l ON l.payslip_id = p.id JOIN own ON own.employee_id = p.employee_id AND to_char(own.holds_month, 'YYYY-MM') = l.detail->>'month' WHERE p.run_id = later.id AND l.kind = 'PF_MISSED')`;
  const others = await tx.payrollRun.findMany({
    where: { companyId, id: { in: standing.map(({ id }) => id) } }, orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }, { ownerOnly: 'asc' }], select: { id: true, periodYear: true, periodMonth: true, ownerOnly: true, type: true },
  });
  if (others.length) {
    const other = others.find(({ ownerOnly }) => seesAll || !ownerOnly);
    if (!other) throw onlyOwnerNow();
    const { id, ownerOnly, type } = other;
    const month = monthOfRun(other).start;
    throw new ConflictException({
      message: `${type === 'MONTHLY' ? `${ownerOnly ? 'Your own run' : 'The run'} for ${monthInWords(month)}` : `${ownerOnly ? 'Your own' : 'The'} ${runInWords({ type, month })}`} already stands on this one: it takes what was left over here, or PF that was missed. ${(await hasMoneyMoved(tx, id)) ? 'Somebody was paid from that run, so it has to stay, and this one too. If that was recorded by mistake, say so at the payment there first.' : 'Send that run back first.'}`,
      code: 'LATER_RUN_USES_IT', details: { run: { id, month: monthText(month), ownerOnly, type } },
    });
  }
  await assertNothingPaidBack(tx, runId, companyId, seesAll || !run.ownerOnly);
}
const onlyOwnerNow = () => new ConflictException({ message: 'Only the Owner can send this run back now.', code: 'OWNER_DECIDES' });

/** Money that came back outside payroll, or a rest that was given up, belongs to a row that would go with the run. */
async function assertNothingPaidBack(tx: Tx, runId: string, companyId: string, mayTell: boolean): Promise<void> {
  const payments = await tx.hrOwedPayment.findMany({ where: { companyId, owed: { runId }, takenBackAt: null }, select: { amount: true } });
  if (!payments.length) return;
  if (!mayTell) throw onlyOwnerNow();
  throw new ConflictException({ message: `${rupees(addUp(payments.map(({ amount }) => amount)))} of what this run found was already paid back or given up. Take that back on the page Advances first.`, code: 'OWED_PAID_BACK' });
}
