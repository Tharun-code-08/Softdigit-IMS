import { Injectable } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { lockPeople } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange } from '../employees/hr-history';
import { decisionOf, isWith } from '../hr-leave/leave-decisions.service';
import { deciderOf } from '../hr-leave/request-decider';
import { loadRequestPeople } from '../hr-leave/request-people';
import { decidedAlready, movedOn, noSuchRequest, ownerDecides, ownRequest, seenNothing } from '../hr-leave/request-refusals';
import { answerRequest, lockRequest, nextAfter, waitsFor } from '../hr-leave/request-store';
import { whyNotTheirs } from '../hr-leave/request-turn';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { assertOpen, loadOpenDays, shareMonths } from '../hr-setup/month-lock';
import { refused } from '../hr-setup/refusals';
import { countOf, planPermission } from './permission-plan';
import { PERMISSION_ABOUT_THEM, permissionCountChanged, permissionTooOld } from './permission-refusals';
import { asPermissionStep, permissionChanges, storedOf } from './permission-writes';

export type SeenMinutes = { minutes?: number; unpaidMinutes?: number };
export type DecidingPermission = { decision: 'APPROVED' | 'REJECTED'; comment?: string; /** What the person who decides has seen; needed for a yes. */ seen?: SeenMinutes };

/** The yes and the no to a request for permission, by a manager, by HR and by the Owner. The first one that is the last word counts. */
@Injectable()
export class PermissionDecisionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** `isInApp`: only while the request waits for the caller. On the website HR and the Owner decide at any time. */
  async decide(user: RequestUser, id: string, { decision, comment, seen }: DecidingPermission, { isInApp = false } = {}): Promise<void> {
    if (decision === 'REJECTED' && !comment) throw refused('comment', 'Write why. The person reads it.');
    if (decision === 'APPROVED' && (seen?.minutes === undefined || seen.unpaidMinutes === undefined)) throw seenNothing();
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const found = await this.prisma.hrRequest.findFirst({ where: { id, companyId, kind: 'PERMISSION' }, select: { employeeId: true } });
    if (!found) throw noSuchRequest();
    const { employeeId } = found;

    const isFinal = await this.prisma.$transaction(async (tx) => {
      await shareMonths(tx, companyId);
      await lockPeople(tx, companyId, [employeeId]);
      await lockRequest(tx, companyId, id);
      const request = await tx.hrRequest.findUniqueOrThrow({ where: { id }, include: { permission: true, employee: { select: { id: true, userId: true } }, steps: { where: { kind: 'FILED' }, select: { byId: true } } } });
      if (request.status !== 'WAITING') throw decidedAlready(await decisionOf(tx, request));
      const people = await loadRequestPeople(tx, companyId, [employeeId]);
      const person = people.personOf(employeeId);
      const by = deciderOf(user, rules, request.employee);
      const waits = waitsFor(request);
      const refusal = whyNotTheirs({ waitsFor: waits, path: request.path!, person }, by);
      if (refusal === 'OWN_RECORD') throw ownRequest();
      if (refusal === 'OWNER_ONLY') throw ownerDecides();
      if (refusal || (isInApp && !isWith(waits, by))) throw movedOn(people.viewOf(waits));

      const { date, fromMinute, toMinute, longestMinutes, perMonth, paidMinutes, unpaidMinutes } = request.permission!;
      const times = { date, fromMinute, toMinute };
      const isYes = decision === 'APPROVED';
      const [now, today] = [new Date(), await companyToday(tx, companyId)];
      let before = asPermissionStep(times, { paidMinutes, unpaidMinutes });
      if (isYes) {
        const { open } = await loadOpenDays(tx, companyId, today);
        if (date < open) throw permissionTooOld(open);
        await assertOpen(tx, companyId, [employeeId], [{ from: date, to: date }]);
        const planned = await planPermission(tx, { companyId, employeeId, timeZone: await companyTimeZone(tx, companyId) }, { times, limits: { longestMinutes, perMonth }, requestId: id, sentBefore: null }, PERMISSION_ABOUT_THEM);
        if (planned.minutes !== seen!.minutes || planned.unpaidMinutes !== seen!.unpaidMinutes) throw permissionCountChanged(countOf(planned));
        before = asPermissionStep(times, planned);
        await tx.hrPermissionRequest.update({ where: { requestId: id }, data: storedOf(planned) });
      }
      const filedBy = request.steps[0]?.byId ?? null;
      const next = nextAfter(request, by, decision, { person, people: people.peopleOf(employeeId, filedBy), filedBy });
      await answerRequest(tx, request, by, { decision, comment: comment ?? null, now, before }, next);
      if (!next) {
        const changes = [...permissionChanges(null, before), ...(isYes && comment ? [{ field: 'comment', from: null, to: comment }] : [])];
        await recordHrChange(tx, user, { action: isYes ? 'PERMISSION_APPROVED' : 'PERMISSION_REJECTED', employeeId, reason: isYes ? request.reason : comment, changes });
      }
      return !next;
    }, PATIENT);
    // Never the times or the reason: those are in the HR history, which only HR reads.
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_PERMISSION_REQUEST', entityId: id, newValues: { event: decision === 'APPROVED' ? 'PERMISSION_APPROVED' : 'PERMISSION_REJECTED', isFinal } });
  }
}
