import type { Prisma } from '@prisma/client';
import { formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import type { AttendanceDb } from './attendance.loader';
import type { Clock } from './day-changes';
import { extraPeriod, viewOf, type ExtraView, type LoadedFacts } from './extra-days';
import { loadDays, type PersonDays } from './person-days';

type Db = Pick<Prisma.TransactionClient, 'hrExtraTime' | 'hrHolidayWork' | 'hrJobLine'>;
type AskedPeople = { companyId: string; employeeIds: string[]; from: Date; to: Date; clock: Clock };

/** What the rules on extra time need for the days from `from` to `to` of these people, in a fixed number of queries. */
export async function loadExtra(db: AttendanceDb & Db & Pick<Prisma.TransactionClient, 'hrCorrectionRequest'>, { companyId, employeeIds, from, to, clock }: AskedPeople): Promise<Map<string, { theirs: PersonDays; view: ExtraView }>> {
  const [first, last] = extraPeriod(from, to);
  const [daysOf, factsOf, requests] = await Promise.all([
    loadDays(db, { companyId, employeeIds, from: first, to: last, now: clock.now, timeZone: clock.timeZone }),
    loadExtraFacts(db, companyId, employeeIds, first, last),
    db.hrCorrectionRequest.findMany({ where: { companyId, employeeId: { in: employeeIds }, status: 'WAITING', date: { gte: first, lte: last } }, select: { employeeId: true, date: true } }),
  ]);
  const askedOf = groupBy(requests, ({ employeeId }) => employeeId);
  return new Map([...daysOf].map(([id, theirs]) => {
    const asked = new Set((askedOf.get(id) ?? []).map(({ date }) => formatDay(date)));
    return [id, { theirs, view: viewOf(theirs.days, { ...factsOf.get(id)!, dateOfBirth: theirs.person.dateOfBirth, asked }, clock) }];
  }));
}

/**
 * What HR confirmed and entered about these days, and the legal group of each person: three reads, however many people and
 * days. A choice is there with the day of the work or with the other day. Nobody of another company is in the answer.
 */
export async function loadExtraFacts(db: Db, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<Map<string, LoadedFacts>> {
  const theirs = { companyId, employeeId: { in: employeeIds } };
  const onDays = { gte: from, lte: to };
  const [confirmations, choices, jobLines] = await Promise.all([
    db.hrExtraTime.findMany({
      where: { ...theirs, date: onDays },
      select: { id: true, employeeId: true, date: true, part: true, found: true, confirmed: true, reason: true, confirmedAt: true, confirmedBy: { select: { name: true } } },
    }),
    db.hrHolidayWork.findMany({
      where: { ...theirs, takenBackAt: null, OR: [{ date: onDays }, { otherDay: onDays }] },
      select: { id: true, employeeId: true, date: true, choice: true, madeBy: true, otherDay: true, enteredAt: true, enteredBy: { select: { name: true } } },
    }),
    db.hrJobLine.findMany({ where: theirs, select: { employeeId: true, validFrom: true, legalGroup: true } }),
  ]);
  const [confirmationsOf, choicesOf, linesOf] = [groupBy(confirmations, (row) => row.employeeId), groupBy(choices, (row) => row.employeeId), groupBy(jobLines, (row) => row.employeeId)];
  return new Map(employeeIds.map((id): [string, LoadedFacts] => [id, {
    confirmations: (confirmationsOf.get(id) ?? []).map((row) => ({
      id: row.id, date: formatDay(row.date), part: row.part, found: row.found, minutes: row.confirmed, reason: row.reason, by: row.confirmedBy?.name ?? null, at: row.confirmedAt,
    })),
    choices: (choicesOf.get(id) ?? []).map((row) => ({
      id: row.id, date: formatDay(row.date), choice: row.choice, otherDay: row.otherDay && formatDay(row.otherDay), madeBy: row.madeBy, by: row.enteredBy?.name ?? null, at: row.enteredAt,
    })),
    jobLines: (linesOf.get(id) ?? []).map(({ validFrom, legalGroup }) => ({ validFrom, legalGroup })),
  }]));
}
