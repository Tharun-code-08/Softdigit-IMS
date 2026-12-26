import { type Prisma, RoleName } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { RequestUser } from '../../common/types/request-user';
import { recordHrChange } from '../employees/hr-history';
import { addAskedLeave, saveRecorded } from '../hr-leave/leave-asked';
import type { LeaveFacts } from '../hr-leave/leave.loader';
import type { DeciderView, RequestPeople } from '../hr-leave/request-people';
import { addRequests, keptRules, pathOn } from '../hr-leave/request-store';
import { whoHasIt, type WaitsFor } from '../hr-leave/request-turn';
import { ruleOn, type RuleLine } from '../hr-settings/company-rules';
import { isClosedFor } from '../hr-setup/month-lock';
import { formatDay } from '../payroll/pay-lines';
import { countOf, isOver, planHalfDay, planPermission, type HalfDayLeave, type OverChoice, type PermissionCount, type Planned } from './permission-plan';
import { halfDayNotPossible, type PermissionWords } from './permission-refusals';
import { asPermissionStep, permissionChanges, storedOf } from './permission-writes';
import type { AskedTimes } from './permission.loader';

type Tx = Prisma.TransactionClient;
export type NewAsk = { times: AskedTimes; over?: OverChoice; typeId?: string };
type About = {
  companyId: string; employeeId: string; timeZone: string; today: Date; settings: readonly RuleLine[]; people: RequestPeople;
  /** Null while leave has no first day here: then half a day of it is not possible. */
  facts: LeaveFacts | null;
  /** Null when the person asks. */
  filedBy: string | null;
  /** Somebody of HR about themself: half a day of leave then pays for nothing of theirs up to today. Not for what waits for somebody else. */
  isOwn: boolean;
  words: PermissionWords;
};
/** `waits`: null when it counts at once. `leave`: half a day of leave stands for it. */
export type PlannedAsk = { requestId: string; planned: Planned; leave: HalfDayLeave | null; halfDay: HalfDayLeave | null; waits: WaitsFor | null; decides: DeciderView | null; count: PermissionCount };

/** What somebody asks for, what it would take, and who would have it. `isAsked`: false when HR records it, and nobody decides. */
export async function planAsk(db: Tx, about: About, { times, over, typeId }: NewAsk, { isAsked }: { isAsked: boolean }): Promise<PlannedAsk> {
  const { companyId, employeeId, timeZone, today, settings, people, facts, filedBy, isOwn, words } = about;
  const requestId = randomUUID();
  const planned = await planPermission(db, { companyId, employeeId, timeZone }, { times, limits: ruleOn(settings, 'PERMISSION_LIMITS', today), sentBefore: isAsked ? new Date() : null }, words);
  const halfDay = facts && isOver(planned) ? await planHalfDay(db, companyId, facts, settings, { employeeId, requestId, date: times.date, half: planned.half, typeId, isOwn }) : null;
  const wantsLeave = over === 'HALF_DAY_LEAVE' && isOver(planned);
  if (wantsLeave && !halfDay) throw halfDayNotPossible();
  const leave = wantsLeave ? halfDay : null;
  // A manager could only be refused: the month has to be opened first, and that is for HR.
  const isPastManagers = isAsked && (await isClosedFor(db, companyId, employeeId, [formatDay(times.date)]));
  const whoHas = (kind: 'LEAVE' | 'PERMISSION') => (isAsked ? whoHasIt({ path: pathOn(settings, kind, today), person: people.personOf(employeeId), filedBy, isPastManagers }, people.peopleOf(employeeId, filedBy)) : null);
  const [waits, ofLeave] = [whoHas(leave ? 'LEAVE' : 'PERMISSION'), whoHas('LEAVE')];
  const decides = waits && people.viewOf(waits);
  return { requestId, planned, leave, halfDay, waits, decides, count: countOf(planned, { halfDay: halfDay && { ...halfDay.view, decides: ofLeave && people.viewOf(ofLeave) }, choice: leave ? 'HALF_DAY_LEAVE' : 'UNPAID', decides }) };
}

type Saving = { now: Date; askedAt: Date; key: string; reason: string; /** Whoever sent it for the person; null when they sent it themself. */ filedBy: RequestUser | null };
/** Saves what was planned, with the person locked, and for half a day of leave with the lock of leave. `user`: whose name stands in the history. */
export async function saveAsk(tx: Tx, user: RequestUser, { companyId, employeeId, today, settings, facts }: About, { requestId, planned, leave, waits }: PlannedAsk, { now, askedAt, key, reason, filedBy }: Saving): Promise<void> {
  if (leave) {
    const { fromMinute: askedFrom, toMinute: askedTo } = planned.times;
    const entry = { companyId, facts: facts!, now, askedAt, key, typeId: leave.typeId, ask: leave.ask, reason, askedTimes: { askedFrom, askedTo } };
    const one = { requestId, person: leave.person, settled: leave.takes.settled, count: leave.takes.count };
    if (waits) await addAskedLeave(tx, { ...entry, filedBy, planned: [{ ...one, waitsFor: waits }] });
    else await saveRecorded(tx, user, { ...entry, planned: [one] });
    return;
  }
  const asked = asPermissionStep(planned.times, planned);
  if (waits) {
    const by = filedBy && { id: filedBy.id, isOwner: filedBy.role === RoleName.OWNER };
    await addRequests(tx, { companyId, kind: 'PERMISSION', kept: keptRules(settings, 'PERMISSION', today, true), now, filedBy: by, requests: [{ id: requestId, employeeId, key, reason, askedAt, waitsFor: waits, asked }] });
  } else {
    await tx.hrRequest.create({ data: { id: requestId, companyId, employeeId, kind: 'PERMISSION', status: 'APPROVED', key, reason, askedAt, receivedAt: now, decidedAt: now, decidedById: user.id } });
    await tx.hrRequestStep.create({ data: { companyId, requestId, kind: 'RECORDED', at: now, byId: user.id, comment: reason } });
  }
  await tx.hrPermissionRequest.create({ data: { requestId, companyId, ...storedOf(planned) } });
  if (!waits || filedBy) await recordHrChange(tx, user, { action: waits ? 'PERMISSION_FILED' : 'PERMISSION_RECORDED', employeeId, reason, changes: permissionChanges(null, asked) });
}
