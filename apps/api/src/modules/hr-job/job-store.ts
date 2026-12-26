import type { Prisma } from '@prisma/client';
import { keepCreditsOf } from '../hr-leave/kept-credits';
import { recountLeave } from '../hr-leave/leave-recount';
import { cancelAfterLastDay, pickAgain } from '../hr-leave/request-moves';
import { isSame, LINE_FIELDS, newCircle, RECORD_FIELDS, type JobLine, type LineField, type Lines, type ShopLine } from './job-lines';
import { managerLoop } from './job-refusals';
import { ON_THE_OLD_FORM, type By, type JobState, type Person } from './job-state';
import { standsFor } from './leaver-login';

type Db = Pick<Prisma.TransactionClient, 'employee' | 'hrJobLine' | 'hrHomeShop' | 'hrLastDay'>;
export type Who = { companyId: string; employeeId: string };

export const PERSON = {
  id: true, companyId: true, name: true, userId: true, shopId: true, departmentId: true, designation: true, reportsToId: true, employmentType: true,
  joiningDate: true, exitDate: true, status: true, isActive: true, dateOfBirth: true, jobVersion: true,
} satisfies Record<keyof Person, true>;

const OF_A_LINE = { employeeId: true, validFrom: true, applied: true, reason: true, enteredById: true, enteredAt: true } as const;
const OLDEST_FIRST = { validFrom: { sort: 'asc', nulls: 'first' } } as const;

/** One change at a time to who reports to whom: two at once could make a circle. Before the lock of a person. */
export async function lockManagers(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`hr-managers:${companyId}`}, 0))`;
}

/** The person, locked until the transaction ends; null when the company has no such employee. */
export async function lockPerson(tx: Pick<Prisma.TransactionClient, '$queryRaw' | 'employee'>, { companyId, employeeId }: Who): Promise<Person | null> {
  await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  return tx.employee.findFirst({ where: { id: employeeId, companyId }, select: PERSON });
}

/** The job of one person as it is stored. */
export const loadState = async (db: Db, person: Person): Promise<JobState> => (await statesOf(db, { companyId: person.companyId, employeeId: person.id }, [person]))[0];
/** Of everybody in a company. */
export const loadStates = async (db: Db, companyId: string): Promise<JobState[]> => statesOf(db, { companyId }, await db.employee.findMany({ where: { companyId }, select: PERSON }));

/** Of these people. `where`: the same people, or all of the company. */
export async function statesOf(db: Db, where: { companyId: string; employeeId?: string | { in: string[] } }, people: Person[]): Promise<JobState[]> {
  const [jobs, shops, lastDays] = await Promise.all([
    db.hrJobLine.findMany({ where, orderBy: OLDEST_FIRST, select: { ...OF_A_LINE, departmentId: true, designation: true, reportsToId: true, employmentType: true, legalGroup: true, apprentice: true, ownFields: true } }),
    db.hrHomeShop.findMany({ where, orderBy: OLDEST_FIRST, select: { ...OF_A_LINE, shopId: true } }),
    db.hrLastDay.findMany({ where: { ...where, takenBackAt: null }, select: { employeeId: true, day: true, kind: true, reason: true, enteredById: true, enteredAt: true, loginClosedAt: true } }),
  ]);
  const [jobsOf, shopsOf, lastDayOf] = [byEmployee(jobs), byEmployee(shops), byEmployee(lastDays)];
  return people.map((person) => ({
    person,
    lines: { jobs: (jobsOf.get(person.id) ?? []).map((line) => ({ ...line, ownFields: line.ownFields.filter(isLineField) })), shops: shopsOf.get(person.id) ?? [] },
    lastDay: lastDayOf.get(person.id)?.[0] ?? null,
  }));
}

const isLineField = (field: string): field is LineField => (LINE_FIELDS as readonly string[]).includes(field);

export function byEmployee<T extends { employeeId: string }>(rows: T[]): Map<string, Omit<T, 'employeeId'>[]> {
  const groups = new Map<string, Omit<T, 'employeeId'>[]>();
  for (const { employeeId, ...row } of rows) {
    const group = groups.get(employeeId);
    if (group) group.push(row);
    else groups.set(employeeId, [row]);
  }
  return groups;
}

/** What the record holds of the job. */
const SAVED = [...RECORD_FIELDS, 'joiningDate', 'exitDate', 'status', 'isActive', 'jobVersion'] as const;

const asText = (line: object) => JSON.stringify(Object.entries(line).sort(([a], [b]) => (a < b ? -1 : 1)));
/** Lines that go, and lines to write. One that changes does both. */
function difference<T extends JobLine | ShopLine>(before: T[], after: T[]): { gone: T[]; written: T[] } {
  const [old, now] = [new Set(before.map(asText)), new Set(after.map(asText))];
  return { gone: before.filter((line) => !now.has(asText(line))), written: after.filter((line) => !old.has(asText(line))) };
}

function writes(stored: JobState, next: JobState) {
  return {
    jobs: difference(stored.lines.jobs, next.lines.jobs),
    shops: difference(stored.lines.shops, next.lines.shops),
    lastDay: next.lastDay !== stored.lastDay,
    record: Object.fromEntries(SAVED.filter((field) => !isSame(stored.person[field], next.person[field])).map((field) => [field, next.person[field]])),
  };
}

export function isStored(stored: JobState, next: JobState): boolean {
  const { jobs, shops, lastDay, record } = writes(stored, next);
  return !lastDay && !Object.keys(record).length && [jobs, shops].every(({ gone, written }) => !gone.length && !written.length);
}

/** Of these hangs on which days they work here, and which holidays are theirs. */
const MAKES_DAYS = ['joiningDate', 'exitDate', 'status', 'isActive', 'shopId'] as const satisfies readonly (typeof SAVED)[number][];

/**
 * Writes only what differs from what is stored, with the person locked. A last day that is replaced stays as taken back. `was`:
 * the record before all of it, when the caller has written some of it already. Other days of work count leave again.
 */
export async function saveState(tx: Prisma.TransactionClient, stored: JobState, next: JobState, by: By, takenBackReason: string | null = ON_THE_OLD_FORM, was: Person = stored.person): Promise<void> {
  const { id: employeeId, companyId } = stored.person;
  const who = { companyId, employeeId };
  const { jobs, shops, lastDay, record } = writes(stored, next);
  const days = (gone: (JobLine | ShopLine)[]) => ({ ...who, OR: gone.map(({ validFrom }) => ({ validFrom })) });
  if (jobs.gone.length) await tx.hrJobLine.deleteMany({ where: days(jobs.gone) });
  if (jobs.written.length) await tx.hrJobLine.createMany({ data: jobs.written.map((line) => ({ ...line, ...who })) });
  if (shops.gone.length) await tx.hrHomeShop.deleteMany({ where: days(shops.gone) });
  if (shops.written.length) await tx.hrHomeShop.createMany({ data: shops.written.map((line) => ({ ...line, ...who })) });
  if (lastDay) {
    await tx.hrLastDay.updateMany({ where: { ...who, takenBackAt: null }, data: { takenBackAt: by.now, takenBackById: by.id, takenBackReason } });
    if (next.lastDay) await tx.hrLastDay.create({ data: { ...next.lastDay, ...who } });
  }
  if (Object.keys(record).length) await tx.employee.update({ where: { id: employeeId }, data: { ...record, ...(by.id && { updatedById: by.id }) }, select: { id: true } });
  const hasOtherDays = shops.gone.length + shops.written.length > 0 || MAKES_DAYS.some((field) => !isSame(was[field], next.person[field]));
  if (hasOtherDays) await recountLeave(tx, { companyId, employeeIds: [employeeId], days: 'ALL', by: by.id ?? (() => standsFor(tx, next)) });
  const typeChanges = [...jobs.gone, ...jobs.written].length > 0;
  if (typeChanges || !isSame(was.joiningDate, next.person.joiningDate)) await keepCreditsOf(tx, companyId, employeeId, { joiningDate: was.joiningDate, jobLines: stored.lines.jobs });
  await cancelAfterLastDay(tx, companyId, next.person, async () => by.id ?? standsFor(tx, next), by.now);
  // Requests that they have as a manager, their own, and those of the people who report to them.
  await pickAgain(tx, companyId, { approverId: next.person.userId ?? undefined, employeeId }, by.now);
}

/**
 * Refuses managers who would report to each other in a circle, with the managers locked. One that is there already is no
 * reason to refuse anything.
 */
export async function assertNoNewCircle(tx: Pick<Prisma.TransactionClient, 'hrJobLine' | 'employee'>, { id, companyId }: Person, before: Lines, after: Lines, from: Date, refusal = managerLoop): Promise<void> {
  const everybody = byEmployee(await tx.hrJobLine.findMany({ where: { companyId }, select: { employeeId: true, validFrom: true, reportsToId: true } }));
  const circle = newCircle(everybody, id, before.jobs, after.jobs, from);
  if (!circle) return;
  const people = await tx.employee.findMany({ where: { companyId, id: { in: circle } }, select: { id: true, name: true } });
  throw refusal(circle.map((personId) => people.find((person) => person.id === personId)!.name));
}
