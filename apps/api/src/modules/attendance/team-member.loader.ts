import type { HrRequest } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { mayDecide } from '../hr-leave/leave-decisions.service';
import { leaveNotHere } from '../hr-leave/leave-refusals';
import { leaveFactsOf, leaveStartOf } from '../hr-leave/leave.loader';
import { daysOfLeave } from '../hr-leave/request-counts';
import { loadHrMarks } from '../hr-leave/request-people';
import { waitsFor } from '../hr-leave/request-store';
import { permissionCounts } from '../hr-permission/permission-view';
import { clockTimesOf, monthAround } from '../hr-permission/permission.loader';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { formatDay } from '../payroll/pay-lines';
import { SHOWN_MONTHS } from './correction-requests';
import type { TeamMemberLeaveDto, TeamMemberPermissionDto } from './team-member.dto';

/** What a manager sees of the requests of one of their people. Never the type, the reason, a balance, or whether it is paid. */

type Asks = { companyId: string; userId: string; isOwner: boolean; today: Date };
/** `worksForHr`: by any login of theirs. Then only an Owner decides. */
export type Member = { id: string; userId: string | null; worksForHr: boolean };

export const loadMember = async (db: PrismaService, companyId: string, { id, userId }: Pick<Member, 'id' | 'userId'>): Promise<Member> =>
  ({ id, userId, worksForHr: (await loadHrMarks(db, companyId))({ id, userId }) });

/** The request itself when it waits for the caller now, so that the app can open it. */
const approvalIdOf = (caller: Asks, { userId, worksForHr }: Member, request: Pick<HrRequest, 'id' | 'status' | 'waitingAs' | 'approverId'>): string | null =>
  request.status === 'WAITING' && mayDecide(waitsFor(request), caller, { userId, isOwner: false, worksForHr }) ? request.id : null;

/** Null while leave has no first day here. As far back as the person sees it themself. */
export async function memberLeave(db: PrismaService, caller: Asks, member: Member): Promise<TeamMemberLeaveDto | null> {
  const { companyId, today } = caller;
  if (!(await leaveStartOf(db, companyId, today))) return null;
  const since = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - SHOWN_MONTHS, today.getUTCDate()));
  const rows = await db.hrRequest.findMany({
    where: { companyId, employeeId: member.id, kind: 'LEAVE', OR: [{ status: 'WAITING' }, { leave: { lastDay: { gte: since } } }] },
    orderBy: [{ leave: { firstDay: 'desc' } }, { askedAt: 'desc' }, { id: 'desc' }], include: { leave: true },
  });
  const { days } = await daysOfLeave(db, companyId, () => leaveFactsOf(db, companyId, leaveNotHere), rows);
  return {
    requests: rows.map((row) => {
      const { id, status, leave } = row;
      return { id, from: formatDay(leave!.firstDay), to: formatDay(leave!.lastDay), part: leave!.part, days: days.get(id)!.days, status, approvalId: approvalIdOf(caller, member, row) };
    }),
  };
}

/** Half a day of leave that stands for a permission has none here, so it is only with the leave. */
export async function memberPermission(db: PrismaService, caller: Asks, member: Member): Promise<TeamMemberPermissionDto> {
  const { companyId, today } = caller;
  const [first, last] = monthAround(today);
  const [settings, approved, rows] = await Promise.all([
    loadCompanyRules(db, companyId),
    db.hrPermissionRequest.count({ where: { companyId, date: { gte: first, lte: last }, request: { employeeId: member.id, status: 'APPROVED' } } }),
    db.hrRequest.findMany({
      where: { companyId, employeeId: member.id, kind: 'PERMISSION', OR: [{ status: 'WAITING' }, { permission: { date: { gte: first } } }] },
      orderBy: [{ permission: { date: 'desc' } }, { permission: { fromMinute: 'desc' } }, { id: 'desc' }], include: { permission: true },
    }),
  ]);
  const counts = await permissionCounts(db, companyId, rows);
  const limit = ruleOn(settings, 'PERMISSION_LIMITS', today).perMonth;
  return {
    // One more than the limit would say that it is unpaid.
    month: formatDay(first).slice(0, 7), used: Math.min(approved, limit), limit,
    requests: rows.map((row) => {
      const { id, status, permission } = row;
      return { id, date: formatDay(permission!.date), ...clockTimesOf(permission!), minutes: counts.get(id)!.minutes, status, approvalId: approvalIdOf(caller, member, row) };
    }),
  };
}
