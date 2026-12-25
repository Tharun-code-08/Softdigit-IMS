import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { companyToday } from '../../common/utils/tenant-today';
import type { PrismaService } from '../../prisma/prisma.service';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { entriesOf } from './balance';
import { leaveStartOf, leaveTypesOf, loadLeavePeople, lockLeave, readLeaveFacts, type LeaveFacts, type LeaveStaff } from './leave.loader';

/**
 * Writes down the days that are due by the rules. Every balance counts them already, so this changes no number: it settles
 * what somebody was given, whatever changes later.
 */
type Facts = LeaveFacts & { people: readonly LeaveStaff[] };

const dueCredits = ({ people, types, start, today }: Facts) =>
  people.flatMap((person) => types.flatMap((type) => entriesOf(person, type, start, today))
    .flatMap(({ id, typeId, kind, key, day, days }) => (id ? [] : [{ employeeId: person.id, typeId, kind, key, day, days }])));

/** In a transaction that has locked these people with lockLeave, and read the facts after that. */
export async function writeDueCredits(tx: Pick<Prisma.TransactionClient, 'hrLeaveLine'>, companyId: string, facts: Facts, now: Date): Promise<number> {
  const due = dueCredits(facts);
  if (!due.length) return 0;
  const { count } = await tx.hrLeaveLine.createMany({ data: due.map((credit) => ({ ...credit, companyId, enteredAt: now })), skipDuplicates: true });
  return count;
}

/** For everybody in the company, or for these people. Answers how many credits it wrote. Twice, or two at once, writes them once. */
export async function giveDueCredits(prisma: PrismaService, companyId: string, employeeIds?: string[]): Promise<number> {
  const today = await companyToday(prisma, companyId);
  const start = await leaveStartOf(prisma, companyId, today);
  if (!start || start.from > today) return 0;
  // Without a lock first: mostly nobody has anything due.
  const [types, people] = await Promise.all([leaveTypesOf(prisma, companyId), loadLeavePeople(prisma, companyId, employeeIds)]);
  const ids = [...new Set(dueCredits({ people, types, start, today }).map(({ employeeId }) => employeeId))];
  if (!ids.length) return 0;
  return prisma.$transaction(async (tx) => {
    await lockLeave(tx, companyId, ids);
    return writeDueCredits(tx, companyId, { ...(await readLeaveFacts(tx, companyId)), people: await loadLeavePeople(tx, companyId, ids) }, new Date());
  }, PATIENT);
}

const logger = new Logger('LeaveCredits');

/**
 * For somebody who was added, or has another joining day. Only once that is saved: it has the lock of the person, and here
 * the lock of leave comes first. When it fails, the job of the next hour does it.
 */
export async function giveCreditsSoon(prisma: PrismaService, companyId: string, employeeIds: string[]): Promise<void> {
  try {
    await giveDueCredits(prisma, companyId, employeeIds);
  } catch (error) {
    logger.error(`The days of leave of ${employeeIds.length} employee(s) of company ${companyId} were not written yet: ${error instanceof Error ? error.message : String(error)}`);
  }
}
