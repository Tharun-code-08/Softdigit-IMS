import type { Employee, EmployeeStatus, HrLastDay } from '@prisma/client';
import { hasLeft } from '../employees/leaving';
import { versionOn } from '../hr-setup/shift-times';
import { changeDays, factsOn, firstLines, isSame, moved, newIn, NOBODY, RECORD_FIELDS, withChange, withoutAfter, type EnteredBy, type JobChange, type JobLine, type Lines, type ShopLine } from './job-lines';

/**
 * The job of one person as a whole: the lines, the last day, and the employee's record, which holds a copy of both for all
 * other pages. No database here: what is stored goes in, and what should be stored comes out.
 */
export type Person = Pick<Employee, 'id' | 'companyId' | 'name' | 'userId' | (typeof RECORD_FIELDS)[number]
  | 'joiningDate' | 'exitDate' | 'status' | 'isActive' | 'dateOfBirth' | 'jobVersion'>;
/** `loginClosedAt`: when the server closed the login because of it. */
export type LastDay = Pick<HrLastDay, 'day' | 'kind' | 'reason' | 'enteredById' | 'enteredAt' | 'loginClosedAt'>;
export type JobState = { person: Person; lines: Lines; lastDay: LastDay | null };

/** Who does something, and when. Without an id it is the server itself. */
export type By = { id: string | null; now: Date };

export const ON_THE_OLD_FORM = 'Entered on the old form';

export const enteredBy = ({ id, now }: By, reason: string | null = null): EnteredBy => (id ? { reason, enteredById: id, enteredAt: now } : NOBODY);

type Period = Pick<Person, 'joiningDate' | 'exitDate' | 'status' | 'isActive'>;

/** The day whose lines the record shows: today, the joining day before that, and the last day of somebody who has left. */
export function personDay(person: Period, today: Date): Date {
  if (person.exitDate && hasLeft(person)) return person.exitDate;
  return person.joiningDate && person.joiningDate > today ? person.joiningDate : today;
}

/**
 * The day from which a change holds that came without one: the person's day. For somebody who is still on notice after the
 * last day it is that day, so nothing is lost when they are marked as left. Not when another change has started since: that
 * one would win.
 */
export function startOfChange(person: Period, lines: Lines, today: Date): Date {
  const { status, exitDate } = person;
  const isOver = status === 'ON_NOTICE' && exitDate !== null && exitDate < today && !changeDays(lines).some((day) => day > exitDate);
  return isOver ? exitDate : personDay(person, today);
}

/** The end of every change: nothing starts after the last day, and the record gets what holds on the person's day. */
export function settled({ person, lines, lastDay }: JobState, today: Date): JobState {
  const { exitDate } = person;
  const kept = exitDate && (exitDate >= today || hasLeft(person)) ? withoutAfter(lines, exitDate) : lines;
  const day = personDay(person, today);
  const marked = <T extends JobLine | ShopLine>(line: T): T => ({ ...line, applied: !line.validFrom || line.validFrom <= day });
  const { shopId, departmentId, designation, reportsToId, employmentType } = factsOn(kept, day);
  return {
    person: { ...person, shopId, departmentId, designation, reportsToId, employmentType },
    lines: { jobs: kept.jobs.map(marked), shops: kept.shops.map(marked) },
    lastDay,
  };
}

/** The last day follows the record, whoever changed that. By the day and not by the status: one that is still the same stays. */
function followed({ person, lines, lastDay }: JobState, { id, now }: By): JobState {
  const { exitDate } = person;
  if (isSame(lastDay?.day, exitDate)) return { person, lines, lastDay };
  return { person, lines, lastDay: exitDate && { day: exitDate, kind: 'OTHER', reason: ON_THE_OLD_FORM, enteredById: id, enteredAt: now, loginClosedAt: lastDay?.loginClosedAt ?? null } };
}

/** The state of somebody who was just added. */
export const begun = (person: Person, by: By): JobState => followed({ person, lines: firstLines(person), lastDay: null }, by);

/**
 * Before every change, every hour and at every start of the server. A line whose day has come goes into the record. Where
 * none has, the record counts: an older server changed it without a line, so the lines get that change from the person's
 * day on, without a name.
 */
export const upToDate = (stored: JobState, today: Date, now: Date): JobState => settled(caughtUp(stored, today, now), today);

/** The same before the last day cuts the lines. What goes with it is told in the history. */
export function caughtUp({ person, lines: stored, lastDay }: JobState, today: Date, now: Date): JobState {
  const first = firstLines(person);
  const whole = <T extends JobLine | ShopLine>(lines: T[], start: T[]): T[] => (lines.some(({ validFrom }) => !validFrom) ? lines : [...start, ...lines]);
  const lines = { jobs: whole(stored.jobs, first.jobs), shops: whole(stored.shops, first.shops) };
  const day = startOfChange(person, lines, today);
  const { shopId, departmentId, designation, reportsToId, employmentType } = person;
  const inRecord: JobChange = {
    ...(versionOn(lines.jobs, day)!.applied && { departmentId, designation, reportsToId, employmentType }),
    ...(versionOn(lines.shops, day)!.applied && { shopId }),
  };
  return followed({ person, lines: withChange(lines, day, newIn(lines, day, inRecord), NOBODY), lastDay }, { id: null, now });
}

/**
 * After an edit of the employee form, which knows no lines. `person` is the record as the form left it. What it changed of
 * the job holds from the person's day on. Never refuses.
 */
export function edited(stored: JobState, person: Person, today: Date, by: By): JobState {
  const { person: before } = stored;
  const start = upToDate(stored, today, by.now);
  // Compared with the record and not with the lines: the form sends every field, also one that a line of today changes.
  const change: JobChange = Object.fromEntries(RECORD_FIELDS.filter((field) => !isSame(person[field], before[field])).map((field) => [field, person[field]]));
  const day = startOfChange({ ...person, joiningDate: before.joiningDate }, start.lines, today);
  const lines = moved(withChange(start.lines, day, newIn(start.lines, day, change), enteredBy(by)), before.joiningDate, person.joiningDate, today);
  const isOther = Object.keys(change).length > 0 || !isSame(person.joiningDate, before.joiningDate) || !isSame(person.exitDate, before.exitDate) || hasLeft(person) !== hasLeft(before);
  return settled(followed({ person: { ...person, jobVersion: before.jobVersion + Number(isOther) }, lines, lastDay: start.lastDay }, by), today);
}

/** With another last day, or with none. The status follows it, and nobody is archived who still has days to work. */
export function withLastDay({ person, lines, lastDay: old }: JobState, entry: Omit<LastDay, 'loginClosedAt'> | null, today: Date): JobState {
  const isOver = entry !== null && entry.day < today;
  return settled({
    person: { ...person, exitDate: entry?.day ?? null, status: !entry ? 'ACTIVE' : isOver ? 'EXITED' : 'ON_NOTICE', isActive: isOver ? person.isActive : true },
    lines,
    lastDay: entry && { ...entry, loginClosedAt: old?.loginClosedAt ?? null },
  }, today);
}

/**
 * The two steps that the server takes by itself. Nobody is put on notice in the archive. Never for somebody who is active
 * with an old last day: whether they left, only HR knows.
 */
export function statusByClock({ status, isActive, exitDate }: Pick<Person, 'status' | 'isActive' | 'exitDate'>, today: Date): EmployeeStatus {
  if (!exitDate) return status;
  if (isActive && status === 'ACTIVE' && exitDate >= today) return 'ON_NOTICE';
  return status === 'ON_NOTICE' && exitDate < today ? 'EXITED' : status;
}
