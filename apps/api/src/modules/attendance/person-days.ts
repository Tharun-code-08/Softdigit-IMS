import { formatDay } from '../payroll/pay-lines';
import { loadAllPunches, loadPeople, type AttendanceDb, type PersonFacts } from './attendance.loader';
import { attendanceDays, type Asked, type AttendanceFacts, type Day } from './day-result';
import { workDays } from './punch-days';

export const addDays = (day: Date, days: number) => new Date(day.getTime() + days * 24 * 3600_000);
/** The first and the last day of the month of a day. */
export const monthOf = (day: Date): [Date, Date] => [new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1)), new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0))];

export type PersonDays = {
  person: PersonFacts;
  facts: AttendanceFacts;
  /** From the first to the last day that was asked for, as HR sees them. */
  days: Day[];
  /** The same days with other corrections. */
  daysWith: (corrections: AttendanceFacts['corrections']) => Day[];
};
export type AskedPeople = Pick<Asked, 'now' | 'timeZone'> & { companyId: string; employeeIds: string[]; from: Date; to: Date };

/** The days of many people, in a fixed number of queries. With two more days on either side, because a check-in can belong to a day beside its own. */
export async function loadDays(db: AttendanceDb, { companyId, employeeIds, from, to, now, timeZone }: AskedPeople): Promise<Map<string, PersonDays>> {
  const [first, last] = [addDays(from, -2), addDays(to, 2)];
  const [people, came] = await Promise.all([loadPeople(db, companyId, employeeIds, first, last), loadAllPunches(db, companyId, employeeIds, first, last, timeZone)]);
  const asked: Asked = { from: formatDay(from), to: formatDay(to), now, timeZone, forHr: true };
  return new Map([...people].map(([id, person]) => {
    const facts = { days: workDays(person, first, last), ...came.get(id)! };
    const daysWith = (corrections: AttendanceFacts['corrections']) => attendanceDays({ ...facts, corrections }, asked);
    return [id, { person, facts, days: daysWith(facts.corrections), daysWith }];
  }));
}
