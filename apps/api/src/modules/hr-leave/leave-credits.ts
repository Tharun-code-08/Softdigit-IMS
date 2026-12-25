import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { firstOwnerId } from '../../common/auth/leaver-logins';
import { companyToday } from '../../common/utils/tenant-today';
import type { PrismaService } from '../../prisma/prisma.service';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { whoGetsSomething, writeDueCredits } from './due-credits';
import { payWhatFits } from './leave-recount';
import { leaveStartOf, leaveTypesOf, loadLeavePeople, lockLeave, readLeaveFacts, type LeaveStaff, type StoredType } from './leave.loader';

/**
 * Writes down the days that are due by the rules. Every balance counts them already, so this changes no number: it settles
 * what somebody was given, whatever changes later.
 */
/**
 * Without a joining day nobody knows which days are theirs, and a line stays forever. Their balance counts what they would get
 * without waiting, and once the day is typed they get the right days. Only what a change rests on is written before that.
 */
const withJoiningDay = (people: LeaveStaff[]) => people.filter(({ joiningDate }) => joiningDate);

/** For everybody, before a type goes into the archive, where nothing is due any more. In a transaction with the lock "leave". */
export async function writeDueCreditsOf(tx: Prisma.TransactionClient, companyId: string, type: StoredType, today: Date): Promise<void> {
  const start = await leaveStartOf(tx, companyId, today);
  if (!start) return;
  const facts = { types: [type], start, today };
  const ids = whoGetsSomething({ ...facts, people: await loadLeavePeople(tx, companyId) });
  if (!ids.length) return;
  await lockLeave(tx, companyId, ids);
  await writeDueCredits(tx, companyId, { ...facts, people: await loadLeavePeople(tx, companyId, ids) }, new Date());
}

/** For everybody in the company, or for these people. Answers how many credits it wrote. Twice, or two at once, writes them once. */
export async function giveDueCredits(prisma: PrismaService, companyId: string, employeeIds?: string[]): Promise<number> {
  const today = await companyToday(prisma, companyId);
  const start = await leaveStartOf(prisma, companyId, today);
  if (!start || start.from > today) return 0;
  // Without a lock first: mostly nobody has anything due.
  const [types, people] = await Promise.all([leaveTypesOf(prisma, companyId), loadLeavePeople(prisma, companyId, employeeIds)]);
  const ids = whoGetsSomething({ people: withJoiningDay(people), types, start, today });
  if (!ids.length) return 0;
  return prisma.$transaction(async (tx) => {
    await lockLeave(tx, companyId, ids);
    const written = await writeDueCredits(tx, companyId, { ...(await readLeaveFacts(tx, companyId)), people: withJoiningDay(await loadLeavePeople(tx, companyId, ids)) }, new Date());
    await payWhatFits(tx, { companyId, employeeIds: ids, by: () => firstOwnerId(tx, companyId) });
    return written;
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
