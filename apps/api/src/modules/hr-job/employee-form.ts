import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import type { PrismaService } from '../../prisma/prisma.service';
import { recordHrChange } from '../employees/hr-history';
import { assertLastDayFree } from '../payroll/run/leaver-day';
import { dropped } from './job-history';
import { isSame, moved, RECORD_FIELDS } from './job-lines';
import { managerLoop, managerLoopByLastDay } from './job-refusals';
import { begun, caughtUp, edited, ON_THE_OLD_FORM, startOfChange, type Person } from './job-state';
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
  // A line that moved along with the joining day is not gone.
  const gone = dropped(moved(caughtUp(stored, today, clock.now).lines, before.joiningDate, after.joiningDate, today), next);
  const hasNewManager = after.reportsToId !== null && !isSame(before.reportsToId, after.reportsToId);
  if (isStrict && (hasNewManager || gone.length)) {
    const [day] = [stored, next].map(({ person, lines }) => startOfChange(person, lines, today)).sort((a, b) => Number(a) - Number(b));
    await assertNoNewCircle(tx, before, stored.lines, next.lines, day, hasNewManager ? managerLoop : managerLoopByLastDay('exitDate'));
  }
  if (!isSame(next.person.exitDate, before.exitDate)) await assertLastDayFree(tx, user, before);
  await saveState(tx, { ...stored, person: after }, next, by, ON_THE_OLD_FORM, before);
  for (const changes of gone) await recordHrChange(tx, user, { action: 'JOB_CHANGE_TAKEN_BACK', employeeId: before.id, changes });
  if (isStrict) await settleLogin(tx, db, next, clock, user);
  return RECORD_FIELDS.some((field) => !isSame(next.person[field], after[field]));
}
