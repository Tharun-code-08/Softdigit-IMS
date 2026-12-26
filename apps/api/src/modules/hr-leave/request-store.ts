import { type HrRequest, type HrRequestKind, Prisma } from '@prisma/client';
import { ruleOn, type RuleLine } from '../hr-settings/company-rules';
import type { PermissionBefore } from '../hr-permission/permission-writes';
import type { StepBefore } from './leave-writes';
import type { UnansweredDays } from './request-clock';
import { inPlaceOf, isFinal, whoHasIt, type Asked, type Decider, type People, type RequestPath, type WaitsFor } from './request-turn';

type Tx = Prisma.TransactionClient;

/** What a request keeps of the settings of the day on which the server has it. */
export type KeptRules = { path: RequestPath; unanswered: UnansweredDays | null };

const DECIDES = { LEAVE: 'DECIDES_LEAVE', CORRECTION: 'DECIDES_CORRECTION', PERMISSION: 'DECIDES_PERMISSION' } as const;
export const pathOn = (lines: readonly RuleLine[], kind: HrRequestKind, today: Date): RequestPath => ruleOn(lines, DECIDES[kind], today);

/** Without leave managers have no inbox: a correction goes to HR, and nobody is reminded. */
export function keptRules(lines: readonly RuleLine[], kind: HrRequestKind, today: Date, isLeaveOn: boolean): KeptRules {
  if (!isLeaveOn) return { path: 'HR_ONLY', unanswered: null };
  return { path: pathOn(lines, kind, today), unanswered: ruleOn(lines, 'UNANSWERED', today) };
}

export type NewRequest = {
  id: string; employeeId: string; key: string; reason: string;
  /** When the person asked, by their phone. */
  askedAt: Date;
  waitsFor: WaitsFor;
  /** Of leave and permission: what was asked for, and what it took then. */
  asked?: StepBefore | PermissionBefore;
};
/** The lines of requests that somebody has to decide about, each with its first step. `filedBy`: who sent them for the people. */
export async function addRequests(tx: Tx, { companyId, kind, kept, now, filedBy, requests }: { companyId: string; kind: HrRequestKind; kept: KeptRules; now: Date; filedBy: { id: string; isOwner: boolean } | null; requests: NewRequest[] }): Promise<void> {
  await tx.hrRequest.createMany({
    data: requests.map(({ id, employeeId, key, reason, askedAt, waitsFor }) => ({
      id, companyId, employeeId, kind, status: 'WAITING' as const, key, reason, askedAt, receivedAt: now, path: kept.path, unanswered: kept.unanswered ?? Prisma.DbNull, waitingSince: now, ...turnOf(waitsFor),
    })),
  });
  await tx.hrRequestStep.createMany({
    data: requests.flatMap(({ id: requestId, reason, askedAt, waitsFor, asked }): Prisma.HrRequestStepCreateManyInput[] => {
      const first = { companyId, requestId, waitsAs: waitsFor.as, waitsForId: waitsFor.userId };
      if (filedBy) return [{ ...first, kind: 'FILED', at: now, byId: filedBy.id, byAs: filedBy.isOwner ? 'OWNER' : 'HR', comment: reason, before: asked }];
      const sent = { ...first, kind: 'SENT' as const, at: askedAt, before: asked };
      return now.getTime() - askedAt.getTime() > A_MINUTE ? [sent, { companyId, requestId, kind: 'COUNTED', at: now }] : [sent];
    }),
  });
}
/** Sent so much later than it was asked, the server counted it at another time than the person pressed. */
const A_MINUTE = 60_000;

const turnOf = ({ as, userId }: WaitsFor) => ({ waitingAs: as, approverId: userId });
export const NOBODY = { waitingAs: null, approverId: null } as const;
type Turn = Pick<HrRequest, 'waitingAs' | 'approverId'>;
/** Of a request that waits. A login of HR can be missing in one that an older server took. */
export const waitsFor = ({ waitingAs, approverId }: Turn): WaitsFor => (waitingAs === 'OWNER' ? { as: 'OWNER', userId: null } : { as: waitingAs!, userId: approverId! });

/** The request, which nobody else changes until the transaction ends. After the lock of the person, and never before it. */
export async function lockRequest(tx: Pick<Tx, '$queryRaw'>, companyId: string, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM hr_requests WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR NO KEY UPDATE`;
}

type Moving = Turn & Pick<HrRequest, 'id' | 'companyId'>;
/** Somebody else gets it. Only while the one of before still has it: whoever decides at this moment comes first. */
export async function moveRequest(tx: Tx, request: Moving, to: WaitsFor, { now, isUnanswered }: { now: Date; isUnanswered: boolean }): Promise<boolean> {
  const { id, companyId, waitingAs, approverId } = request;
  const { count } = await tx.hrRequest.updateMany({ where: { id, companyId, status: 'WAITING', waitingAs, approverId }, data: { ...turnOf(to), ...(isUnanswered && { movedAt: now }) } });
  if (!count) return false;
  await tx.hrRequestStep.create({ data: { companyId, requestId: id, kind: 'MOVED', at: now, waitsAs: to.as, waitsForId: to.userId } });
  return true;
}

export type Answer = { decision: 'APPROVED' | 'REJECTED'; comment: string | null; now: Date; /** Of leave and permission: what was decided about. */ before?: StepBefore | PermissionBefore };
/** Who gets a request after this answer; null when nobody is asked any more. */
export function nextAfter(request: Turn & Pick<HrRequest, 'path'>, by: Decider, decision: Answer['decision'], { person, people, filedBy }: { person: Asked['person']; people: People; filedBy: string | null }): WaitsFor | null {
  if (isFinal({ waitsFor: waitsFor(request), path: request.path! }, by, decision)) return null;
  return whoHasIt({ path: request.path!, person, filedBy, isPastManagers: true }, people) ?? { as: 'OWNER', userId: null };
}

/** Writes an answer to a locked request. `next`: of nextAfter. The caller does what a yes brings with it that is the last word. */
export async function answerRequest(tx: Tx, request: Moving, by: Decider, { decision, comment, now, before }: Answer, next: WaitsFor | null): Promise<void> {
  const { id, companyId } = request;
  const change = { version: { increment: 1 }, changedById: by.userId, changedAt: now };
  await tx.hrRequest.update({
    where: { id },
    data: next ? { ...change, ...turnOf(next), waitingSince: now, remindedAt: null, ownerToldAt: null } : { ...change, ...NOBODY, status: decision, decidedAt: now, decidedById: by.userId },
  });
  await tx.hrRequestStep.create({
    data: {
      companyId, requestId: id, kind: decision, at: now, byId: by.userId, byAs: by.decidesForHr ? (by.isOwner ? 'OWNER' : 'HR') : 'MANAGER', inPlaceOfId: inPlaceOf({ waitsFor: waitsFor(request) }, by), comment, before,
      ...(next && { waitsAs: next.as, waitsForId: next.userId }),
    },
  });
}

/** `by`: null for the person themself, and for the server. */
export async function cancelRequest(tx: Tx, { id, companyId }: Pick<HrRequest, 'id' | 'companyId'>, { kind, by, comment, now, before }: { kind: 'CANCELLED' | 'CANCELLED_BY'; by: string | null; comment?: string; now: Date; before?: StepBefore | PermissionBefore }): Promise<void> {
  await tx.hrRequest.update({ where: { id }, data: { ...NOBODY, status: 'CANCELLED', decidedAt: now, decidedById: by, version: { increment: 1 }, changedById: by, changedAt: now } });
  await tx.hrRequestStep.create({ data: { companyId, requestId: id, kind, at: now, byId: by, comment, before } });
}

/** What whoHasIt is asked about a request that is there. No manager gets one that is past them. */
export const askedAgain = (request: Pick<HrRequest, 'path' | 'waitingAs'>, person: Asked['person'], filedBy: string | null): Asked => ({ path: request.path!, person, filedBy, isPastManagers: request.waitingAs !== 'MANAGER' });
