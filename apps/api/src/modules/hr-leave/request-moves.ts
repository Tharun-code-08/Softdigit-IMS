import type { Prisma } from '@prisma/client';
import { recordHrChange } from '../employees/hr-history';
import { hasLeft } from '../employees/leaving';
import { cancelRequest, askedAgain, lockRequest, moveRequest, waitsFor } from './request-store';
import { loadRequestPeople, type RequestPeople } from './request-people';
import { staysWith, whoHasIt, type RequestPath, type WaitsFor } from './request-turn';
import { datesChanged, type StepBefore } from './leave-writes';
import { leaveOf } from './leave.loader';

type Tx = Prisma.TransactionClient;
export const WITH_FILER = { steps: { where: { kind: { in: ['SENT', 'FILED'] } } } } satisfies Prisma.HrRequestInclude;
export type Waiting = Prisma.HrRequestGetPayload<{ include: typeof WITH_FILER }>;
export const filerOf = ({ steps }: Pick<Waiting, 'steps'>): string | null => steps.find(({ kind }) => kind === 'FILED')?.byId ?? null;

/** Who gets a request instead of the one who has it. Null: it stays. `path`: another one than its own where the company has no path any more. */
export function nextInstead(request: Waiting, people: RequestPeople, path: RequestPath = request.path!): WaitsFor | null {
  const filedBy = filerOf(request);
  const asked = { ...askedAgain(request, people.personOf(request.employeeId), filedBy), path };
  const above = people.peopleOf(request.employeeId, filedBy);
  const now = waitsFor(request);
  if ((now.as !== 'MANAGER' || path !== 'HR_ONLY') && staysWith(now, asked, above)) return null;
  return whoHasIt(asked, above) ?? { as: 'OWNER', userId: null };
}

/**
 * Picks again who has requests of a manager, in the transaction that changes the manager: of `approverId` when they left, were
 * blocked or lost their login, of `employeeId` and of the people who report to them when that person has another manager now.
 * It locks nobody: whoever decides at this moment comes first.
 */
export async function pickAgain(tx: Tx, companyId: string, { approverId, employeeId }: { approverId?: string; employeeId?: string }, now = new Date()): Promise<void> {
  const requests = await tx.hrRequest.findMany({
    where: { companyId, status: 'WAITING', waitingAs: 'MANAGER', OR: [...(approverId ? [{ approverId }] : []), ...(employeeId ? [{ employeeId }, { employee: { reportsToId: employeeId } }] : [])] }, orderBy: { id: 'asc' }, include: WITH_FILER,
  });
  if (!requests.length) return;
  const people = await loadRequestPeople(tx, companyId, [...new Set(requests.map((request) => request.employeeId))]);
  for (const request of requests) {
    const next = nextInstead(request, people);
    if (next) await moveRequest(tx, request, next, { now, isUnanswered: false });
  }
}

const NOT_HERE_THEN = 'Cancelled by the system: the last working day is before this leave';
/** Leave that somebody asked for and that begins after their last day. With the person locked. `by`: whose name stands in the history. */
export async function cancelAfterLastDay(tx: Tx, companyId: string, person: { id: string; status: 'ACTIVE' | 'ON_NOTICE' | 'EXITED'; isActive: boolean; exitDate: Date | null }, by: () => Promise<string | null>, now = new Date()): Promise<void> {
  const { id: employeeId, exitDate } = person;
  if (!exitDate && !hasLeft(person)) return;
  const requests = await tx.hrRequest.findMany({ where: { companyId, employeeId, kind: 'LEAVE', status: 'WAITING', ...(exitDate && { leave: { firstDay: { gt: exitDate } } }) }, include: { ...WITH_FILER, leave: { include: { type: { select: { name: true } } } } } });
  for (const { id, leave, steps } of requests) {
    await lockRequest(tx, companyId, id);
    if (!(await tx.hrRequest.count({ where: { id, status: 'WAITING' } }))) continue;
    const actorId = await by();
    await cancelRequest(tx, { id, companyId }, { kind: 'CANCELLED_BY', by: actorId, comment: NOT_HERE_THEN, now, before: steps[0]?.before as StepBefore | undefined });
    if (actorId) await recordHrChange(tx, { id: actorId, companyId }, { action: 'LEAVE_CANCELLED', employeeId, reason: NOT_HERE_THEN, changes: datesChanged(leave!.type.name, null, leaveOf(leave!, employeeId)) });
  }
}
