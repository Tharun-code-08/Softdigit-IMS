import { ConflictException } from '@nestjs/common';
import { type EmployeeSecretKind, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import { loadLinesOf } from '../../employees/account-store';
import { leaveStartOf, loadLeavePeople, readTypes } from '../../hr-leave/leave.loader';
import { FINISHED } from '../month/finished';
import { type MonthNow, monthOfRun, type RunOf } from '../month/month-now';
import { monthInWords, monthText } from '../pay-months';
import { later } from '../statutory/covers';
import { loadPayDays } from './pay-day.loader';
import { type PrintedPerson, printedOf } from './printed';
import { seesOwnersRuns } from './whose-month';

type Tx = Prisma.TransactionClient;

/** For a run that goes to review: what is printed on each payslip beside its lines, and what did not fit into the pay, which the next months take. `now`: what is stored, as calculating gives it. */
export async function freezeRun(tx: Tx, { id: runId, companyId }: RunOf, now: MonthNow, hasLeave: boolean): Promise<void> {
  const { month, parts, included } = now;
  const people = await loadPrinted(tx, companyId, now, hasLeave);
  const { companyName: name } = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true } });
  const { dueOf } = await loadPayDays(tx, companyId, month.start, month.start);
  const accountDay = later(dueOf(month.start), await companyToday(tx, companyId));
  const printed = included.map(({ person: { id }, lines }) => JSON.stringify(printedOf(people.get(id)!, { name, parts }, lines, month, accountDay)));
  await tx.$executeRaw`
    UPDATE payslips p SET printed = v.printed::jsonb
    FROM unnest(${included.map(({ person }) => person.id)}::uuid[], ${printed}::text[]) AS v(employee_id, printed)
    WHERE p.employee_id = v.employee_id AND p.run_id = ${runId}::uuid`;

  const madeAt = new Date();
  // A rest that an earlier month left over stays in the row of that month.
  await tx.hrOwed.createMany({
    data: included.flatMap(({ person, lines }) => lines.flatMap(({ componentId, detail }) =>
      (detail?.of === 'CUT' ? [{ companyId, employeeId: person.id, kind: 'OTHER' as const, month: month.start, componentId, amount: detail.left, runId, madeAt }] : []))),
  });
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
  await tx.payslip.updateMany({ where: { companyId, runId }, data: { printed: Prisma.DbNull } });
  await tx.hrOwed.deleteMany({ where: { companyId, runId } });
}

/**
 * Refuses to send a run back while a finished one has taken what was left over here, or PF that is missing for this month. A run of the
 * Owner's is named to nobody else, who hears of one of HR's as if it were the only one.
 */
export async function assertNothingStandsOnIt(tx: Tx, user: RequestUser, run: RunOf): Promise<void> {
  const { start } = monthOfRun(run);
  const seesAll = seesOwnersRuns(user);
  const others = await tx.payrollRun.findMany({
    where: {
      companyId: run.companyId, id: { not: run.id }, ...FINISHED,
      payslips: { some: { OR: [
        { lines: { some: { owed: { runId: run.id } } } },
        { employee: { payslips: { some: { runId: run.id } } }, lines: { some: { kind: 'PF_MISSED', detail: { path: ['month'], equals: monthText(start) } } } },
      ] } },
    },
    orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }, { ownerOnly: 'asc' }],
    select: { id: true, periodYear: true, periodMonth: true, ownerOnly: true },
  });
  if (!others.length) return;
  const other = others.find(({ ownerOnly }) => seesAll || !ownerOnly);
  if (!other) throw new ConflictException({ message: 'Only the Owner can send this run back now.', code: 'OWNER_DECIDES' });
  const { id, ownerOnly } = other;
  const month = monthOfRun(other).start;
  throw new ConflictException({
    message: `${ownerOnly ? 'Your own run' : 'The run'} for ${monthInWords(month)} already stands on this one: it takes what was left over here, or PF that was missed. Send that run back first.`,
    code: 'LATER_RUN_USES_IT', details: { run: { id, month: monthText(month), ownerOnly } },
  });
}
