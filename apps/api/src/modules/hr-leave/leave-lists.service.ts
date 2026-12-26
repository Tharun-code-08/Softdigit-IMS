import { Injectable } from '@nestjs/common';
import { type HrLeavePart, Prisma } from '@prisma/client';
import { HrRules, isOwnRecord } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { loadPeople } from '../attendance/attendance.loader';
import { listPeople, personOf } from '../attendance/people';
import { firstOpenDay, refused } from '../hr-setup/refusals';
import { rosterDays } from '../hr-setup/roster-day';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { loadRoster } from '../hr-setup/roster.loader';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { asOfDay, balanceOf } from './balance';
import { byHalf, countHalves } from './leave-halves';
import { noSuchLeave } from './leave-refusals';
import type { AwayQueryDto, LeaveCalendarRowDto, LeaveDetailDto, LeaveMonthDto, LeaveMonthQueryDto, LeaveRowDto, ListLeaveDto, WhoIsAwayDto } from './leave-requests.dto';
import type { Counted } from './leave-writes';
import { leaveFactsOf, loadLeavePeople, type LeaveFacts } from './leave.loader';
import { daysOfLeave } from './request-counts';
import { isLeftToOwner } from './request-decider';
import { loadRequestPeople, type DeciderView } from './request-people';
import { loginNames, loginsIn, OLDEST_FIRST, stepViews } from './request-steps';
import { waitsFor } from './request-store';

const PAGE = 50;
const CALENDAR_PAGE = 60;
const MOST_AWAY = 20;
const SHOWN_PAST = 5;
const TYPE = { select: { id: true, name: true, shortName: true } } as const;
const WITH_LEAVE = {
  leave: { include: { type: TYPE } }, decidedBy: { select: { name: true } },
  employee: { select: { id: true, name: true, employeeCode: true, designation: true, userId: true, shopId: true, status: true, exitDate: true, shop: { select: { id: true, shopName: true } } } },
} satisfies Prisma.HrRequestInclude;
type Stored = Prisma.HrRequestGetPayload<{ include: typeof WITH_LEAVE }>;
const NOTHING: Counted = { days: 0, unpaidDays: 0 };

/** What HR reads about leave: the list, one of them, the calendar, and who is away on a day. */
@Injectable()
export class LeaveListsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Newest first. */
  async list(user: RequestUser, { take = PAGE, ...query }: ListLeaveDto) {
    const companyId = requireCompanyId(user);
    const { items, meta } = buildMeta(await this.page(companyId, query, take + 1), take);
    const ids = items.map(({ id }) => id);
    const requests = await this.prisma.hrRequest.findMany({ where: { companyId, id: { in: ids } }, include: WITH_LEAVE });
    const waiting = requests.filter(({ status }) => status === 'WAITING');
    const [counts, people] = await Promise.all([
      this.daysOf(companyId, () => leaveFactsOf(this.prisma, companyId), requests),
      waiting.length ? loadRequestPeople(this.prisma, companyId, waiting.map(({ employeeId }) => employeeId)) : null,
    ]);
    const requestOf = new Map(requests.map((request) => [request.id, request]));
    // Somebody can be deleted since the page was read.
    return { data: ids.flatMap((id): LeaveRowDto[] => {
      const request = requestOf.get(id);
      return request ? [rowOf(request, counts.days.get(id)!, request.waitingAs && people!.viewOf(waitsFor(request)))] : [];
    }), meta };
  }

  async one(user: RequestUser, id: string): Promise<LeaveDetailDto> {
    const companyId = requireCompanyId(user);
    const request = await this.prisma.hrRequest.findFirst({ where: { id, companyId, kind: 'LEAVE' }, include: { ...WITH_LEAVE, steps: { orderBy: OLDEST_FIRST } } });
    if (!request?.leave) throw noSuchLeave();
    const { employeeId, employee, leave, steps } = request;
    const facts = await leaveFactsOf(this.prisma, companyId);
    const { types, start, today } = facts;
    const isWaiting = request.status === 'WAITING';
    const ask = { from: leave.firstDay, to: leave.lastDay, part: leave.part, takenOut: leave.takenOut.map(formatDay) };
    const [[person], stored, roster, away, past, nameOf, { days, takes }, people] = await Promise.all([
      loadLeavePeople(this.prisma, companyId, [employeeId]),
      this.prisma.hrLeaveDay.findMany({ where: { companyId, requestId: id }, select: { date: true, half: true, paid: true } }),
      loadRoster(this.prisma, companyId, [employeeId], ask.from, ask.to),
      this.awayWith(companyId, request),
      this.pastOf(companyId, request),
      loginNames(this.prisma, loginsIn(steps)), this.daysOf(companyId, async () => facts, [request]), loadRequestPeople(this.prisma, companyId, [employeeId]),
    ]);
    const count = takes.get(id)?.count ?? null;
    const halves = stored.map(({ date, ...half }) => ({ ...half, date: formatDay(date) })).sort(byHalf);
    const { notCounted } = countHalves(ask, rosterDays(roster.people.get(employeeId)!, roster.holidays, ask.from, ask.to));
    const open = firstOpenDay(today);
    const mayChange = !user.apiKeyId && !user.supportSessionId && (!isOwnRecord(user, employee) || halves.some(({ date }) => date > formatDay(today)));
    return {
      ...rowOf(request, days.get(id)!, request.waitingAs && people.viewOf(waitsFor(request))),
      version: request.version, canChange: request.status === 'APPROVED' && mayChange, firstOpenDay: formatDay(open < start.from ? start.from : open),
      halves, takenOut: ask.takenOut, notCounted,
      left: balanceOf(person, types.find((type) => type.id === leave.typeId)!, start, asOfDay(person, start, today)).left,
      count, onlyOwner: isWaiting && isLeftToOwner(new HrRules(user, true), employee, people.personOf(employeeId).worksForHr),
      noticeUntil: employee.status === 'ON_NOTICE' && employee.exitDate ? formatDay(employee.exitDate) : null,
      steps: stepViews(request, steps, nameOf),
      away, past,
    };
  }

  /** One row a person, with the leave that counts, days off and holidays. */
  async calendar(user: RequestUser, { month, shopId, cursor }: LeaveMonthQueryDto) {
    const companyId = requireCompanyId(user);
    const from = parseDay(`${month}-01`);
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
    const [today, listed] = await Promise.all([companyToday(this.prisma, companyId), listPeople(this.prisma, companyId, { from, to, shopId, shopDay: to, cursor, take: CALENDAR_PAGE + 1 })]);
    const { items, meta } = buildMeta(listed, CALENDAR_PAGE);
    const ids = items.map(({ id }) => id);
    const [facts, asked] = await Promise.all([
      loadPeople(this.prisma, companyId, ids, from, to),
      this.prisma.hrLeaveRequest.findMany({ where: { companyId, firstDay: { lte: to }, lastDay: { gte: from }, request: { status: 'WAITING', employeeId: { in: ids } } }, orderBy: { firstDay: 'asc' }, include: { type: TYPE, request: { select: { employeeId: true } } } }),
    ]);
    const waitingOf = groupBy(asked, ({ request }) => request.employeeId);
    const people = items.flatMap((one): LeaveCalendarRowDto[] => {
      const theirs = facts.get(one.id);
      if (!theirs) return [];
      const days = rosterDays(theirs.person, theirs.holidays, from, to);
      const leave = [...theirs.leave].flatMap(([date, { first, second }]) => [...(first ? [{ date, half: 'FIRST' as const, ...first }] : []), ...(second ? [{ date, half: 'SECOND' as const, ...second }] : [])]);
      return [{
        ...personOf(one, theirs, to),
        off: days.filter(({ kind }) => kind === 'OFF').map(({ date }) => date), notHere: days.filter(({ kind }) => kind === 'NOT_WORKING').map(({ date }) => date),
        holidays: days.flatMap(({ date, holiday }) => (holiday === null ? [] : [{ date, name: holiday }])), leave: leave.sort(byHalf),
        waiting: (waitingOf.get(one.id) ?? []).map(({ requestId, type, firstDay, lastDay, part }) => ({ requestId, type, from: formatDay(firstDay), to: formatDay(lastDay), part })),
      }];
    });
    return { data: { month, today: formatDay(today), people } satisfies LeaveMonthDto, meta };
  }

  /** Everybody who works here and does not work on this day, by name. It can hang on the wall, so it never names a type of leave. */
  async away(user: RequestUser, { date, shopId }: AwayQueryDto): Promise<WhoIsAwayDto> {
    const companyId = requireCompanyId(user);
    const day = parseDay(date);
    const shop = shopId && shopId !== NO_SHOP ? await this.prisma.shop.findFirst({ where: { companyId, id: shopId }, select: { id: true, shopName: true } }) : null;
    if (shopId && shopId !== NO_SHOP && !shop) throw refused('shopId', 'Choose a shop from the list, or "none".');
    const listed = await listPeople(this.prisma, companyId, { from: day, to: day, shopId, shopDay: day });
    const facts = await loadPeople(this.prisma, companyId, listed.map(({ id }) => id), day, day);
    const people = listed.flatMap(({ id, name, employeeCode, designation }): WhoIsAwayDto['people'] => {
      const theirs = facts.get(id);
      if (!theirs) return [];
      const [{ kind, holiday }] = rosterDays(theirs.person, theirs.holidays, day, day);
      const about = { employeeId: id, name, employeeCode, designation };
      if (kind === 'OFF') return [{ ...about, why: 'OFF', part: 'WHOLE' }];
      if (kind === 'HOLIDAY') return [{ ...about, why: 'HOLIDAY', part: 'WHOLE' }];
      const halves = theirs.leave.get(date);
      if (kind === 'NOT_WORKING' || holiday !== null || !halves) return [];
      const part: HrLeavePart = halves.first && halves.second ? 'WHOLE' : halves.first ? 'FIRST' : 'SECOND';
      return [{ ...about, why: 'LEAVE', part }];
    });
    return { date, shop: shop && { id: shop.id, name: shop.shopName }, people };
  }

  private page(companyId: string, { status, typeId, shopId, employeeId, from, to, search, cursor }: Omit<ListLeaveDto, 'take'>, take: number): Promise<{ id: string }[]> {
    const shop = shopId === NO_SHOP ? null : shopId;
    // Not ILIKE, where _ and % stand for other letters.
    const matching = Prisma.sql`AND (strpos(lower(e.name), lower(${search})) > 0 OR strpos(lower(e.employee_code), lower(${search})) > 0)`;
    return this.prisma.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM hr_requests r JOIN hr_leave_requests l ON l.request_id = r.id JOIN employees e ON e.id = r.employee_id
      WHERE r.company_id = ${companyId}::uuid AND r.kind = 'LEAVE' ${status ? Prisma.sql`AND r.status = ${status}::"HrRequestStatus"` : Prisma.empty}
        ${typeId ? Prisma.sql`AND l.type_id = ${typeId}::uuid` : Prisma.empty}
        ${employeeId ? Prisma.sql`AND r.employee_id = ${employeeId}::uuid` : Prisma.empty}
        ${from ? Prisma.sql`AND l.last_day >= ${from}::date` : Prisma.empty}
        ${to ? Prisma.sql`AND l.first_day <= ${to}::date` : Prisma.empty}
        ${shopId === undefined ? Prisma.empty : Prisma.sql`AND e.shop_id IS NOT DISTINCT FROM ${shop}::uuid`}
        ${search ? matching : Prisma.empty}
        ${cursor ? Prisma.sql`AND (r.asked_at, r.id) < (SELECT c.asked_at, c.id FROM hr_requests c WHERE c.id = ${cursor}::uuid AND c.company_id = ${companyId}::uuid)` : Prisma.empty}
      ORDER BY r.asked_at DESC, r.id DESC LIMIT ${take}`;
  }

  /** People of the same home shop as today, on the days of this leave. */
  private async awayWith(companyId: string, { employeeId, employee, leave }: Stored): Promise<LeaveDetailDto['away']> {
    const rows = await this.prisma.hrLeaveDay.findMany({
      where: { companyId, date: { gte: leave!.firstDay, lte: leave!.lastDay }, employeeId: { not: employeeId }, employee: { shopId: employee.shopId } },
      distinct: ['employeeId', 'date'], orderBy: { date: 'asc' }, select: { employeeId: true, date: true, employee: { select: { name: true } } },
    });
    const people = [...groupBy(rows, (row) => row.employeeId)].map(([id, days]) => ({ employeeId: id, name: days[0].employee.name, dates: days.map(({ date }) => formatDay(date)) }));
    return people.sort((a, b) => a.name.localeCompare(b.name)).slice(0, MOST_AWAY);
  }

  private async pastOf(companyId: string, { id, employeeId, leave }: Stored): Promise<LeaveDetailDto['past']> {
    const { firstDay } = leave!;
    const since = new Date(Date.UTC(firstDay.getUTCFullYear() - 1, firstDay.getUTCMonth(), firstDay.getUTCDate()));
    const requests = await this.prisma.hrRequest.findMany({
      where: { companyId, employeeId, id: { not: id }, kind: 'LEAVE', status: { not: 'WAITING' }, leave: { lastDay: { gte: since }, firstDay: { lt: dayAfter(leave!.lastDay) } } },
      orderBy: [{ leave: { firstDay: 'desc' } }, { id: 'desc' }], take: SHOWN_PAST, include: WITH_LEAVE,
    });
    const { days: counts } = await this.daysOf(companyId, () => leaveFactsOf(this.prisma, companyId), requests);
    return requests.map((request) => {
      const { type, from, to, days, status } = rowOf(request, counts.get(request.id)!, null);
      return { id: request.id, type, from, to, days, status };
    });
  }

  /** Leave that was cancelled takes nothing here. */
  private async daysOf(companyId: string, factsOf: () => Promise<LeaveFacts>, requests: Stored[]) {
    const { days, takes } = await daysOfLeave(this.prisma, companyId, factsOf, requests);
    for (const { id, status } of requests) if (status === 'CANCELLED') days.set(id, NOTHING);
    return { days, takes };
  }
}

function rowOf({ id, employee, leave, status, reason, askedAt, decidedBy }: Stored, { days, unpaidDays }: Counted, waitingFor: DeciderView | null): LeaveRowDto {
  const { type, firstDay, lastDay, part } = leave!;
  return {
    id, employeeId: employee.id, name: employee.name, employeeCode: employee.employeeCode, designation: employee.designation,
    shop: employee.shop && { id: employee.shop.id, name: employee.shop.shopName },
    type, from: formatDay(firstDay), to: formatDay(lastDay), part, days, unpaidDays, status,
    reason, askedAt: askedAt.toISOString(), by: decidedBy?.name ?? null, waitingFor,
  };
}
