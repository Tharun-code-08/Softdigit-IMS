import { Injectable } from '@nestjs/common';
import type { HrRequestStatus, Prisma } from '@prisma/client';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { firstOpenDay } from '../hr-setup/refusals';
import { rosterDays } from '../hr-setup/roster-day';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { loadRoster } from '../hr-setup/roster.loader';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { asOfDay, balanceOf } from './balance';
import { countHalves, halfKey } from './leave-halves';
import { firstChangeable } from './leave-plan';
import { noSuchLeave } from './leave-refusals';
import type { LeaveDetailDto, LeaveRowDto, ListLeaveDto } from './leave-requests.dto';
import { hasBalance } from './leave-rules';
import { daysOf, type LeaveBefore } from './leave-writes';
import { leaveFactsOf, loadLeavePeople, loginNames, touching } from './leave.loader';

const PAGE = 50;
const MOST_AWAY = 20;
const MOST_PAST = 5;

const ROW = {
  id: true, status: true, reason: true, askedAt: true, version: true,
  decidedBy: { select: { name: true } },
  leave: { select: { firstDay: true, lastDay: true, part: true, takenOut: true, type: { select: { id: true, name: true, shortName: true } } } },
  leaveDays: { select: { date: true, half: true, paid: true } },
  employee: { select: { id: true, name: true, employeeCode: true, designation: true, userId: true, shop: { select: { id: true, shopName: true } } } },
} satisfies Prisma.HrRequestSelect;
type Row = Prisma.HrRequestGetPayload<{ select: typeof ROW }>;

/** The leave that is recorded, and everything about one of it. */
@Injectable()
export class LeaveListService {
  constructor(private readonly prisma: PrismaService) {}

  /** The one that was recorded last comes first. */
  async list(user: RequestUser, { take = PAGE, cursor, ...query }: ListLeaveDto) {
    const companyId = requireCompanyId(user);
    await leaveFactsOf(this.prisma, companyId);
    const rows = await this.prisma.hrRequest.findMany({
      where: matching(companyId, query), select: ROW, orderBy: [{ askedAt: 'desc' }, { id: 'desc' }], take: take + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items.map(rowOf), meta };
  }

  async one(user: RequestUser, id: string): Promise<LeaveDetailDto> {
    const companyId = requireCompanyId(user);
    const facts = await leaveFactsOf(this.prisma, companyId);
    const { types, start, today } = facts;
    const found = await this.prisma.hrRequest.findFirst({ where: { id, companyId, kind: 'LEAVE' }, select: { ...ROW, steps: { orderBy: [{ at: 'asc' }, { id: 'asc' }] } } });
    if (!found) throw noSuchLeave();
    const { steps, employee, ...request } = found;
    const { firstDay: from, lastDay: to, part, type: { id: typeId } } = request.leave!;
    const takenOut = request.leave!.takenOut.map(formatDay);
    const [[person], roster, nameOf, away, past] = await Promise.all([
      loadLeavePeople(this.prisma, companyId, [employee.id]),
      loadRoster(this.prisma, companyId, [employee.id], from, to),
      loginNames(this.prisma, steps.flatMap(({ byId }) => byId ?? [])),
      this.alsoAway(companyId, found),
      this.past(companyId, found, today),
    ]);
    const first = firstChangeable(firstOpenDay(today), facts);
    const isOwn = isOwnRecord(user, employee);
    const type = types.find((one) => one.id === typeId)!;
    const isApproved = request.status === 'APPROVED';
    return {
      ...rowOf(found),
      version: request.version,
      canChange: isApproved && to >= first && !(isOwn && to <= today) && !user.apiKeyId && !user.supportSessionId,
      firstOpenDay: formatDay(first),
      halves: request.leaveDays.map((half) => ({ ...half, date: formatDay(half.date) })).sort((a, b) => (halfKey(a) < halfKey(b) ? -1 : 1)),
      takenOut,
      notCounted: isApproved ? countHalves({ from, to, part, takenOut }, rosterDays(roster.people.get(employee.id)!, roster.holidays, from, to)).notCounted : [],
      left: hasBalance(type.kind) ? balanceOf(person, type, start, asOfDay(person, start, today)).left : null,
      steps: steps.map(({ kind, at, byId, comment, before }) => ({ kind, at: at.toISOString(), by: byId && nameOf(byId), comment, before: before as LeaveBefore | null })),
      away, past,
    };
  }

  /** Who else of the same home shop is on leave on the days that count, never on which leave. */
  private async alsoAway(companyId: string, { employee: { id, shop }, leaveDays }: Row): Promise<LeaveDetailDto['away']> {
    if (!shop || !leaveDays.length) return [];
    const days = await this.prisma.hrLeaveDay.findMany({
      where: { companyId, date: { in: leaveDays.map(({ date }) => date) }, employeeId: { not: id }, employee: { shopId: shop.id } },
      distinct: ['employeeId', 'date'], orderBy: [{ employee: { name: 'asc' } }, { employeeId: 'asc' }, { date: 'asc' }],
      select: { employeeId: true, date: true, employee: { select: { name: true } } },
    });
    return [...groupBy(days, ({ employeeId }) => employeeId).values()].slice(0, MOST_AWAY)
      .map((theirs) => ({ employeeId: theirs[0].employeeId, name: theirs[0].employee.name, dates: theirs.map(({ date }) => formatDay(date)) }));
  }

  private async past(companyId: string, { id, employee }: Row, today: Date): Promise<LeaveDetailDto['past']> {
    const yearAgo = new Date(Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), today.getUTCDate()));
    const rows = await this.prisma.hrRequest.findMany({
      where: { companyId, kind: 'LEAVE', employeeId: employee.id, id: { not: id }, leave: { lastDay: { gte: yearAgo } } }, orderBy: [{ leave: { firstDay: 'desc' } }, { id: 'desc' }], take: MOST_PAST, select: ROW,
    });
    return rows.map(rowOf).map(({ id, type, from, to, part, days, unpaidDays, status }) => ({ id, type, from, to, part, days, unpaidDays, status }));
  }
}

function matching(companyId: string, { status, typeId, employeeId, shopId, from, to, search }: Omit<ListLeaveDto, 'take' | 'cursor'>): Prisma.HrRequestWhereInput {
  // In LIKE _ and % stand for other letters.
  const text = search && { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
  return {
    companyId, kind: 'LEAVE', status, employeeId,
    leave: { typeId, ...(from && touching({ from: parseDay(from), to: null })), ...(to && { firstDay: { lte: parseDay(to) } }) },
    employee: { ...(shopId && { shopId: shopId === NO_SHOP ? null : shopId }), ...(text && { OR: [{ name: text }, { employeeCode: text }] }) },
  };
}

function rowOf({ id, status, reason, askedAt, decidedBy, leave, leaveDays, employee: { id: employeeId, name, employeeCode, designation, shop } }: Row): LeaveRowDto {
  const { type, firstDay, lastDay, part } = leave!;
  return {
    employeeId, name, employeeCode, designation, shop: shop && { id: shop.id, name: shop.shopName },
    id, type, from: formatDay(firstDay), to: formatDay(lastDay), part, ...daysOf(leaveDays), status: shownStatus(status), reason, askedAt: askedAt.toISOString(), by: decidedBy?.name ?? null,
  };
}

/** Nobody asks for leave yet, so nothing waits and nothing is rejected. */
const shownStatus = (status: HrRequestStatus) => (status === 'CANCELLED' ? 'CANCELLED' : 'APPROVED');
