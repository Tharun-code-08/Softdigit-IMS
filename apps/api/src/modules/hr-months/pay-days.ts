import type { Prisma } from '@prisma/client';
import { NORMAL_DAY } from '../attendance/extra-days';
import { type Copy, loadCopies } from '../attendance/locked-days';
import type { PayDay } from '../attendance/pay-day';
import { monthOf } from '../attendance/person-days';
import { formatDay } from '../payroll/pay-lines';

/**
 * The days of a month for the pay, by the person. LOCKED: the copy, as the month was when it was closed. NOW: the same with what HR
 * changed since the month was paid; the difference between the two is paid or taken later. A day that is not closed is in neither.
 */
export async function loadPayDays(db: Pick<Prisma.TransactionClient, 'hrLockedDay' | 'hrPaidDayChange'>, companyId: string, employeeIds: string[], month: Date, which: 'LOCKED' | 'NOW'): Promise<Map<string, PayDay[]>> {
  return loadPayDaysOf(db, companyId, employeeIds, monthOf(month), which);
}

/**
 * With what the copy says beside the pay. `noAttendance`: a working day before attendance began in the shop, so nobody knows its hours.
 * `noShift`: on such a day the person had no usual shift yet, so it can have been a weekly day off. `holidayMinutes`: what was worked on a holiday with double pay, up to 8 hours.
 */
export type ClosedDay = PayDay & { noAttendance?: true; noShift?: true; holidayMinutes?: number };
type ReadCopy = Pick<Copy, 'pay'> & { day: Pick<Copy['day'], 'state' | 'kind' | 'workedMinutes'>; change: Pick<NonNullable<Copy['change']>, 'pay'> | null };
function closedDay({ day, pay, change }: ReadCopy, which: 'LOCKED' | 'NOW' | Date): ClosedDay {
  const of = which !== 'LOCKED' && change ? change.pay : pay;
  return {
    ...of, ...(day.state === 'NO_ATTENDANCE' && of.kind === 'SHIFT' && { noAttendance: true, ...(day.kind === 'NO_SHIFT' && { noShift: true }) }),
    ...(of.holidayHalves === 2 && { holidayMinutes: Math.min(NORMAL_DAY, day.workedMinutes) }),
  };
}

/** The same from one day to another, both included. A moment: with what HR had changed by then. */
export async function loadPayDaysOf(db: Parameters<typeof loadPayDays>[0], companyId: string, employeeIds: string[], [from, to]: readonly [Date, Date], which: 'LOCKED' | 'NOW' | Date): Promise<Map<string, ClosedDay[]>> {
  const copies = await loadCopies(db, companyId, employeeIds, from, to, which instanceof Date ? which : undefined);
  return new Map([...copies].map(([id, days]) => [id, [...days.values()].map((copy) => closedDay(copy, which)).sort((a, b) => a.date.localeCompare(b.date))]));
}

/** Days of one person, the first and the last one included. */
export type DaysOfPerson = { employeeId: string; from: Date; to: Date };
/** Spans of a person that share a day or follow each other are one, so that no day is read twice. */
function joined(spans: readonly DaysOfPerson[]): DaysOfPerson[] {
  const all: DaysOfPerson[] = [];
  for (const span of [...spans].sort((a, b) => a.employeeId.localeCompare(b.employeeId) || a.from.getTime() - b.from.getTime())) {
    const last = all.at(-1);
    if (last?.employeeId === span.employeeId && span.from.getTime() <= last.to.getTime() + 24 * 3600_000) last.to = span.to > last.to ? span.to : last.to;
    else all.push({ ...span });
  }
  return all;
}

/** What HR changed of a paid day, as the table has it. */
export type PaidDayChange = { employeeId: string; date: Date; pay: Prisma.JsonValue; enteredAt: Date; takenBackAt: Date | null };
/**
 * The days that are asked for, as they count now, in one query. Of each copy only what the pay needs is read. `changes`: of these people and
 * days, the oldest first. As everywhere, one counts only for the copy that stood when it was entered.
 */
export async function loadDaysNow(db: Pick<Prisma.TransactionClient, '$queryRaw'>, companyId: string, spans: readonly DaysOfPerson[], changes: readonly PaidDayChange[]): Promise<Map<string, ClosedDay[]>> {
  const days = new Map<string, ClosedDay[]>();
  if (!spans.length) return days;
  const asked = joined(spans);
  const rows = await db.$queryRaw<{ employeeId: string; date: string; state: ReadCopy['day']['state']; kind: ReadCopy['day']['kind']; workedMinutes: number; pay: PayDay; lockedAt: Date }[]>`
    SELECT k.employee_id AS "employeeId", to_char(k.date, 'YYYY-MM-DD') AS date, k.day->>'state' AS state, k.day->>'kind' AS kind, (k.day->>'workedMinutes')::float8 AS "workedMinutes", k.pay, l.locked_at AS "lockedAt"
    FROM unnest(${asked.map(({ employeeId }) => employeeId)}::uuid[], ${asked.map(({ from }) => formatDay(from))}::date[], ${asked.map(({ to }) => formatDay(to))}::date[]) AS s(employee_id, first, last)
      JOIN hr_locked_days k ON k.employee_id = s.employee_id AND k.date BETWEEN s.first AND s.last JOIN hr_month_locks l ON l.id = k.lock_id
    WHERE k.company_id = ${companyId}::uuid AND k.standing
    ORDER BY k.employee_id, k.date`;
  // The last one of a day wins.
  const changeOf = new Map(changes.filter(({ takenBackAt }) => !takenBackAt).map((change) => [`${change.employeeId} ${formatDay(change.date)}`, change]));
  for (const { employeeId, date, state, kind, workedMinutes, pay, lockedAt } of rows) {
    const change = changeOf.get(`${employeeId} ${date}`);
    const isOfCopy = !!change && change.enteredAt >= lockedAt;
    const day = closedDay({ day: { state, kind, workedMinutes }, pay, change: isOfCopy ? { pay: change.pay as unknown as PayDay } : null }, 'NOW');
    const theirs = days.get(employeeId);
    if (theirs) theirs.push(day);
    else days.set(employeeId, [day]);
  }
  return days;
}

/** The same for one person. */
export const payDays = async (db: Parameters<typeof loadPayDays>[0], companyId: string, employeeId: string, month: Date, which: 'LOCKED' | 'NOW'): Promise<PayDay[]> =>
  (await loadPayDays(db, companyId, [employeeId], month, which)).get(employeeId) ?? [];

/** So many months back a paid day can still change. */
const MONTHS_BACK = 12;
export const isTooLongAgo = (month: Date, today: Date): boolean => month < new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - MONTHS_BACK, 1));
