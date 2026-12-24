import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import type { PrismaService } from '../../prisma/prisma.service';
import { recordHrChange } from '../employees/hr-history';
import { dropped } from './job-history';
import { isSame, RECORD_FIELDS } from './job-lines';
import { begun, edited, personDay, type Person } from './job-state';
import { assertNoNewCircle, loadState, saveState } from './job-store';
import { settleLogin, type Clock } from './leaver-login';

/** The first lines of an employee who was just added, and the last day when there is one already. */
export async function startJob(tx: Prisma.TransactionClient, person: Person, user: RequestUser): Promise<void> {
  const by = { id: user.id, now: new Date() };
  await saveState(tx, { person, lines: { jobs: [], shops: [] }, lastDay: null }, begun(person, by), by);
}

/**
 * Takes over what a save of the employee form changed of the job, with the employee locked. The form knows no days: a change
 * holds from today on, and changes that are coming stay. `isStrict`: the company has the job history. True: the record holds
 * another job than the one that was saved.
 */
export async function followForm(tx: Prisma.TransactionClient, db: PrismaService, { before, after, clock, user, isStrict }: { before: Person; after: Person; clock: Clock; user: RequestUser; isStrict: boolean }): Promise<boolean> {
  const today = businessDate(clock.now, clock.timeZone);
  const by = { id: user.id, now: clock.now };
  const stored = await loadState(tx, before);
  const next = edited(stored, after, today, by);
  if (isStrict && after.reportsToId && !isSame(before.reportsToId, after.reportsToId)) await assertNoNewCircle(tx, before, stored.lines, next.lines, personDay(before, today));
  await saveState(tx, { ...stored, person: after }, next, by);
  for (const changes of dropped(stored.lines, next)) await recordHrChange(tx, user, { action: 'JOB_CHANGE_TAKEN_BACK', employeeId: before.id, changes });
  if (isStrict) await settleLogin(tx, db, next, clock, user);
  return RECORD_FIELDS.some((field) => !isSame(next.person[field], after[field]));
}
