import type { Prisma } from '@prisma/client';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { rosterDays } from '../hr-setup/roster-day';
import type { AttendanceDb, PersonFacts } from './attendance.loader';
import type { Clock } from './day-changes';
import { extraPeriod, latest, viewOf, type ExtraFacts, type ExtraView, type LoadedFacts } from './extra-days';
import { asLockedForExtra, withCopies } from './locked-days';
import { loadDays, type PersonDays } from './person-days';

type Db = Pick<Prisma.TransactionClient, 'hrLockedDay' | 'hrPaidDayChange' | 'hrExtraTime' | 'hrHolidayWork' | 'hrJobLine' | 'hrCorrectionRequest'>;
type AskedPeople = { companyId: string; employeeIds: string[]; from: Date; to: Date; clock: Clock };

/**
 * What the rules on extra time need for the days from `from` to `to` of these people, in a fixed number of queries. In `view` a day
 * whose month is closed is as it was then, also for its week; `theirs` has every day as it is now.
 */
export async function loadExtra(db: AttendanceDb & Db, { companyId, employeeIds, from, to, clock }: AskedPeople): Promise<Map<string, { theirs: PersonDays; view: ExtraView }>> {
  const [first, last] = extraPeriod(from, to);
  const [daysOf, factsOf] = await Promise.all([
    loadDays(db, { companyId, employeeIds, from: first, to: last, now: clock.now, timeZone: clock.timeZone }),
    loadExtraFacts(db, companyId, employeeIds, first, last),
  ]);
  const closed = await withCopies(db, companyId, daysOf, first, last, asLockedForExtra);
  return new Map([...daysOf].map(([id, theirs]) => [id, { theirs, view: extraViewOf(closed.get(id)!, factsOf.get(id)!, clock) }]));
}

export function extraViewOf({ person, days }: PersonDays, facts: LoadedFacts, clock: Clock): ExtraView {
  // The choice made a day off of the shift in the roster. Once that day is gone from it, the shift no longer counts either.
  const inRoster = new Set(person.person.days.map(({ date }) => formatDay(date)));
  const choices = facts.choices.map((one) => ({ ...one, hadShift: one.hadShift && one.otherDay !== null && inRoster.has(one.otherDay) }));
  return viewOf(days, { ...facts, choices, dateOfBirth: person.dateOfBirth, planned: plannedBy(person) }, clock);
}

/** The day by the holidays, the usual shift and the weekly days off, as if nobody had changed it in the roster. */
export function plannedBy({ person, holidays }: Pick<PersonFacts, 'person' | 'holidays'>): ExtraFacts['planned'] {
  const unchanged = { ...person, days: [] };
  return (date) => rosterDays(unchanged, holidays, parseDay(date), parseDay(date))[0];
}

/**
 * What HR confirmed and entered about these days, the requests that got no yes, and the legal group of each person: four reads, however many people and
 * days. A choice is there with the day of the work or with the other day. Nobody of another company is in the answer.
 */
export async function loadExtraFacts(db: Db, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<Map<string, LoadedFacts>> {
  const theirs = { companyId, employeeId: { in: employeeIds } };
  const onDays = { gte: from, lte: to };
  const [confirmations, choices, jobLines, requests] = await Promise.all([
    db.hrExtraTime.findMany({
      where: { ...theirs, date: onDays },
      select: { id: true, employeeId: true, date: true, part: true, found: true, confirmed: true, reason: true, confirmedAt: true, confirmedBy: { select: { name: true } } },
    }),
    db.hrHolidayWork.findMany({
      where: { ...theirs, takenBackAt: null, OR: [{ date: onDays }, { otherDay: onDays }] },
      select: { id: true, employeeId: true, date: true, choice: true, madeBy: true, otherDay: true, shiftBeforeId: true, enteredAt: true, enteredBy: { select: { name: true } } },
    }),
    db.hrJobLine.findMany({ where: theirs, select: { employeeId: true, validFrom: true, legalGroup: true } }),
    db.hrCorrectionRequest.findMany({ where: { ...theirs, date: onDays, status: { not: 'APPROVED' } }, select: { employeeId: true, date: true, status: true, decidedAt: true } }),
  ]);
  const [confirmationsOf, choicesOf, linesOf] = [groupBy(confirmations, (row) => row.employeeId), groupBy(choices, (row) => row.employeeId), groupBy(jobLines, (row) => row.employeeId)];
  const requestsOf = groupBy(requests, (row) => row.employeeId);
  return new Map(employeeIds.map((id): [string, LoadedFacts] => [id, {
    confirmations: (confirmationsOf.get(id) ?? []).map((row) => ({
      id: row.id, date: formatDay(row.date), part: row.part, found: row.found, minutes: row.confirmed, reason: row.reason, by: row.confirmedBy?.name ?? null, at: row.confirmedAt,
    })),
    choices: (choicesOf.get(id) ?? []).map((row) => ({
      id: row.id, date: formatDay(row.date), choice: row.choice, otherDay: row.otherDay && formatDay(row.otherDay), hadShift: row.shiftBeforeId !== null, madeBy: row.madeBy, by: row.enteredBy?.name ?? null, at: row.enteredAt,
    })),
    jobLines: (linesOf.get(id) ?? []).map(({ validFrom, legalGroup }) => ({ validFrom, legalGroup })),
    asked: new Set((requestsOf.get(id) ?? []).filter(({ status }) => status === 'WAITING').map(({ date }) => formatDay(date))),
    answered: new Map([...groupBy(requestsOf.get(id) ?? [], ({ date }) => formatDay(date))].map(([date, rows]) => [date, latest(rows.map(({ decidedAt }) => decidedAt))])),
  }]));
}
