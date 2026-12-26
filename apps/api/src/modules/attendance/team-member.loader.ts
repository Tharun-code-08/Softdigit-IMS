import type { HrRequest } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { isWith } from '../hr-leave/leave-decisions.service';
import { leaveNotHere } from '../hr-leave/leave-refusals';
import { leaveFactsOf, leaveStartOf } from '../hr-leave/leave.loader';
import { daysOfLeave } from '../hr-leave/request-counts';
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

/** The request itself when it waits for the caller now, so that the app can open it. */
const approvalIdOf = (caller: Asks, request: Pick<HrRequest, 'id' | 'status' | 'waitingAs' | 'approverId'>): string | null =>
  request.status === 'WAITING' && isWith(waitsFor(request), caller) ? request.id : null;

/** Null while leave has no first day here. As far back as the person sees it themself. */
export async function memberLeave(db: PrismaService, caller: Asks, employeeId: string): Promise<TeamMemberLeaveDto | null> {
  const { companyId, today } = caller;
  if (!(await leaveStartOf(db, companyId, today))) return null;
  const since = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - SHOWN_MONTHS, today.getUTCDate()));
  const rows = await db.hrRequest.findMany({
    where: { companyId, employeeId, kind: 'LEAVE', OR: [{ status: 'WAITING' }, { leave: { lastDay: { gte: since } } }] },
    orderBy: [{ leave: { firstDay: 'desc' } }, { askedAt: 'desc' }, { id: 'desc' }], include: { leave: true },
  });
  const { days } = await daysOfLeave(db, companyId, () => leaveFactsOf(db, companyId, leaveNotHere), rows);
  return {
    requests: rows.map((row) => {
      const { id, status, leave } = row;
      return { id, from: formatDay(leave!.firstDay), to: formatDay(leave!.lastDay), part: leave!.part, days: days.get(id)!.days, status, approvalId: approvalIdOf(caller, row) };
    }),
  };
}

/** Half a day of leave that stands for a permission has none here, so it is only with the leave. */
export async function memberPermission(db: PrismaService, caller: Asks, employeeId: string): Promise<TeamMemberPermissionDto> {
  const { companyId, today } = caller;
  const [first, last] = monthAround(today);
  const [settings, used, rows] = await Promise.all([
    loadCompanyRules(db, companyId),
    db.hrPermissionRequest.count({ where: { companyId, date: { gte: first, lte: last }, request: { employeeId, status: 'APPROVED' } } }),
    db.hrRequest.findMany({
      where: { companyId, employeeId, kind: 'PERMISSION', OR: [{ status: 'WAITING' }, { permission: { date: { gte: first } } }] },
      orderBy: [{ permission: { date: 'desc' } }, { permission: { fromMinute: 'desc' } }, { id: 'desc' }], include: { permission: true },
    }),
  ]);
  const counts = await permissionCounts(db, companyId, rows);
  return {
    month: formatDay(first).slice(0, 7), used, limit: ruleOn(settings, 'PERMISSION_LIMITS', today).perMonth,
    requests: rows.map((row) => {
      const { id, status, permission } = row;
      return { id, date: formatDay(permission!.date), ...clockTimesOf(permission!), minutes: counts.get(id)!.minutes, status, approvalId: approvalIdOf(caller, row) };
    }),
  };
}
