import { type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { recordHrChanges } from '../employees/hr-history';
import { ruleOn, type RuleLine, type RuleValues } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { formatDay } from '../payroll/pay-lines';
import type { LeaveCount } from './leave-count';
import type { LeaveAsk } from './leave-halves';
import type { Settled } from './leave-settle';
import { countChanges, datesChanged, saveSettled, type StepBefore } from './leave-writes';
import type { LeaveFacts, LeaveStaff } from './leave.loader';
import { addRequests, keptRules } from './request-store';
import type { WaitsFor } from './request-turn';

type Tx = Prisma.TransactionClient;
type New = { companyId: string; facts: LeaveFacts; now: Date; askedAt: Date; key: string; typeId: string; ask: LeaveAsk; reason: string; /** Of half a day that was asked for as permission. */ askedTimes?: { askedFrom: number; askedTo: number } };
type Planned = { requestId: string; person: LeaveStaff; settled: Settled; count: LeaveCount };

export const notEnoughOn = (lines: readonly RuleLine[], today: Date): RuleValues['NOT_ENOUGH_LEAVE'] => ruleOn(lines, 'NOT_ENOUGH_LEAVE', today);

/** The dates of a leave and what they take, as a step keeps them. */
export const asStep = ({ from, to, part }: LeaveAsk, { days, unpaidDays }: Pick<LeaveCount, 'days' | 'unpaidDays'>): StepBefore => ({ from: formatDay(from), to: formatDay(to), part, days, unpaidDays });

/** Leave that counts at once: HR recorded it, or an Owner asked for it. With the locks of lockLeave. */
export async function saveRecorded(tx: Tx, user: RequestUser, { companyId, facts, now, askedAt, key, typeId, ask, reason, askedTimes, planned }: New & { planned: Planned[] }): Promise<void> {
  await tx.hrRequest.createMany({
    data: planned.map(({ requestId, person }) => ({ id: requestId, companyId, employeeId: person.id, kind: 'LEAVE' as const, status: 'APPROVED' as const, key, reason, askedAt, receivedAt: now, decidedAt: now, decidedById: user.id })),
  });
  await tx.hrLeaveRequest.createMany({ data: planned.map(({ requestId }) => ({ requestId, companyId, typeId, firstDay: ask.from, lastDay: ask.to, part: ask.part, ...askedTimes })) });
  await tx.hrRequestStep.createMany({ data: planned.map(({ requestId }) => ({ companyId, requestId, kind: 'RECORDED' as const, at: now, byId: user.id, comment: reason })) });
  await saveSettled(tx, { companyId, facts, changed: planned, own: new Set(planned.map(({ requestId }) => requestId)), actorId: user.id, now });
  const people = planned.map(({ person, count }) => ({ employeeId: person.id, changes: [...datesChanged(nameOf(facts, typeId), null, ask), ...countChanges(null, count)] }));
  await recordHrChanges(tx, user, { action: 'LEAVE_RECORDED', reason, people });
}

/** Leave that somebody has to decide about. `filedBy`: who sent it for these people; null when they asked themselves. */
export async function addAskedLeave(tx: Tx, { companyId, facts, now, askedAt, key, typeId, ask, reason, askedTimes, filedBy, planned }: New & { filedBy: RequestUser | null; planned: (Omit<Planned, 'settled'> & { waitsFor: WaitsFor })[] }): Promise<void> {
  const lines = await loadCompanyRules(tx, companyId);
  await addRequests(tx, {
    companyId, kind: 'LEAVE', kept: keptRules(lines, 'LEAVE', facts.today, true), now, filedBy: filedBy && { id: filedBy.id, isOwner: filedBy.role === RoleName.OWNER },
    requests: planned.map(({ requestId: id, person, waitsFor, count }) => ({ id, employeeId: person.id, key, reason, askedAt, waitsFor, asked: asStep(ask, count) })),
  });
  await tx.hrLeaveRequest.createMany({ data: planned.map(({ requestId }) => ({ requestId, companyId, typeId, firstDay: ask.from, lastDay: ask.to, part: ask.part, notEnough: notEnoughOn(lines, facts.today), ...askedTimes })) });
  if (!filedBy) return;
  const people = planned.map(({ person, count }) => ({ employeeId: person.id, changes: [...datesChanged(nameOf(facts, typeId), null, ask), ...countChanges(null, count)] }));
  await recordHrChanges(tx, filedBy, { action: 'LEAVE_FILED', reason, people });
}

const nameOf = ({ types }: LeaveFacts, typeId: string): string => types.find(({ id }) => id === typeId)!.name;
