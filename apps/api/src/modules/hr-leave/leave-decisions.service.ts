import { Injectable } from '@nestjs/common';
import { AuditAction, type HrRequest, type Prisma } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange } from '../employees/hr-history';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { NO_LONGER_HERE } from '../hr-settings/rule-values';
import { refused } from '../hr-setup/refusals';
import { formatDay } from '../payroll/pay-lines';
import { asStep } from './leave-asked';
import type { LeaveCount } from './leave-count';
import { isTooMuch, loadPlanning, tooMuch, whatItTakes, whyNotPossible } from './leave-plan';
import { ABOUT_THEM } from './leave-refusals';
import { countChanges, datesChanged, saveSettled, type Counted } from './leave-writes';
import { leaveOf, lockLeave, readLeaveFacts } from './leave.loader';
import { deciderOf } from './request-decider';
import { loadRequestPeople } from './request-people';
import { countChanged, decidedAlready, movedOn, noSuchRequest, onlyReject, ownerDecides, ownRequest } from './request-refusals';
import { answerRequest, lockRequest, nextAfter, waitsFor } from './request-store';
import { whyNotTheirs, type AskingPerson } from './request-turn';

type Tx = Prisma.TransactionClient;
export type Deciding = { decision: 'APPROVED' | 'REJECTED'; comment?: string; /** What the person who decides has seen; needed for a yes. */ seen?: Partial<Counted> };
/** `isFinal`: false when HR decides after this yes. */
export type LeaveDecided = { employeeId: string; name: string; isFinal: boolean; count: LeaveCount };

/** The yes and the no to a request for leave, by a manager, by HR and by the Owner. The first one that is the last word counts. */
@Injectable()
export class LeaveDecisionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** `isInApp`: only while the request waits for the caller. On the website HR and the Owner decide at any time. */
  async decide(user: RequestUser, id: string, { decision, comment, seen }: Deciding, { isInApp = false } = {}): Promise<LeaveDecided> {
    if (decision === 'REJECTED' && !comment) throw refused('comment', 'Write why. The person reads it.');
    if (decision === 'APPROVED' && (seen?.days === undefined || seen.unpaidDays === undefined)) throw refused('seen', 'Send the days that you have seen.');
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const found = await this.prisma.hrRequest.findFirst({ where: { id, companyId, kind: 'LEAVE' }, select: { employeeId: true } });
    if (!found) throw noSuchRequest();
    const { employeeId } = found;

    const done = await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, [employeeId]);
      await lockRequest(tx, companyId, id);
      const request = await tx.hrRequest.findUniqueOrThrow({ where: { id }, include: { leave: true, employee: { select: { id: true, userId: true, name: true } }, steps: { where: { kind: 'FILED' }, select: { byId: true } } } });
      if (request.status !== 'WAITING') throw decidedAlready(await decisionOf(tx, request));
      const people = await loadRequestPeople(tx, companyId, [employeeId]);
      const person = people.personOf(employeeId);
      const by = deciderOf(user, rules, request.employee);
      const waits = waitsFor(request);
      const refusal = whyNotTheirs({ waitsFor: waits, path: request.path!, person }, by);
      if (refusal === 'OWN_RECORD') throw ownRequest();
      if (refusal === 'OWNER_ONLY') throw ownerDecides();
      if (refusal || (isInApp && !isWith(waits, by))) throw movedOn(people.viewOf(waits));

      const facts = await readLeaveFacts(tx, companyId);
      const ask = leaveOf(request.leave!, employeeId);
      const planning = await loadPlanning(tx, companyId, facts, [employeeId], ask);
      const staff = planning.people.get(employeeId)!;
      const wanted = { requestId: id, typeId: ask.typeId, ask };
      const takes = whatItTakes(planning, staff, wanted);
      if (decision === 'APPROVED') {
        const problem = whyNotPossible(planning, staff, wanted, takes, ABOUT_THEM);
        if (problem) throw problem;
        const { open } = facts;
        if (takes.settled.added.some(({ date }) => date < formatDay(open))) throw onlyReject(open);
        if (takes.count.days !== seen!.days || takes.count.unpaidDays !== seen!.unpaidDays) throw countChanged(takes.count);
        if (request.leave!.notEnough === 'REFUSE' && isTooMuch(takes)) throw tooMuch(takes);
      }

      const now = new Date();
      const filedBy = request.steps[0]?.byId ?? null;
      const next = nextAfter(request, by, decision, { person, people: people.peopleOf(employeeId, filedBy), filedBy });
      await answerRequest(tx, request, by, { decision, comment: comment ?? null, now, before: asStep(ask, takes.count) }, next);
      if (!next) {
        const isYes = decision === 'APPROVED';
        if (isYes) await saveSettled(tx, { companyId, facts, changed: [{ person: staff, settled: takes.settled }], own: new Set([id]), actorId: user.id, now });
        const changes = [...datesChanged(takes.type.name, null, ask), ...countChanges(null, takes.count), ...(isYes && comment ? [{ field: 'comment', from: null, to: comment }] : [])];
        await recordHrChange(tx, user, { action: isYes ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED', employeeId, reason: isYes ? request.reason : comment, changes });
      }
      return { employeeId, name: request.employee.name, isFinal: !next, count: takes.count };
    }, PATIENT);
    // Never the days, the type or the reason: those are in the HR history, which only HR reads.
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_LEAVE_REQUEST', entityId: id, newValues: { event: decision === 'APPROVED' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED', isFinal: done.isFinal } });
    return done;
  }
}

/** Whether it waits for this login. Every Owner has what waits for the Owner. */
export const isWith = (waits: ReturnType<typeof waitsFor>, by: { userId: string; isOwner: boolean }): boolean => (waits.as === 'OWNER' ? by.isOwner : waits.userId === by.userId);
/** Whether somebody can decide it in the app now, as `decide` answers. They have it, and the person did not get the HR role since. */
export const mayDecide = (waits: ReturnType<typeof waitsFor>, by: { userId: string; isOwner: boolean }, person: AskingPerson): boolean =>
  isWith(waits, by) && whyNotTheirs({ waitsFor: waits, path: 'MANAGER', person }, { ...by, decidesForHr: false, isOwn: person.userId === by.userId }) === null;

/** Who decided about a request that waits no more. */
export async function decisionOf(db: Pick<Tx, 'hrRequestStep' | 'user'>, { id, status, decidedAt, decidedById }: Pick<HrRequest, 'id' | 'status' | 'decidedAt' | 'decidedById'>) {
  const step = await db.hrRequestStep.findFirst({ where: { requestId: id, kind: { in: ['APPROVED', 'REJECTED'] }, waitsAs: null }, orderBy: { at: 'desc' }, select: { inPlaceOfId: true } });
  const users = await db.user.findMany({ where: { id: { in: [decidedById, step?.inPlaceOfId].flatMap((one) => one ?? []) } }, select: { id: true, name: true } });
  const nameOf = (login: string) => users.find((user) => user.id === login)?.name ?? NO_LONGER_HERE;
  return { status: status as 'APPROVED' | 'REJECTED' | 'CANCELLED', at: decidedAt!.toISOString(), by: decidedById && nameOf(decidedById), inPlaceOf: step?.inPlaceOfId ? nameOf(step.inPlaceOfId) : null };
}
