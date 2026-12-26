import { Injectable } from '@nestjs/common';
import { type HrLeavePart, type HrRequestKind, type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AttendanceChangesService } from '../attendance/attendance-changes.service';
import { loadPeople } from '../attendance/attendance.loader';
import { askedOf } from '../attendance/correction-requests';
import { MeService, type Headers } from '../attendance/me.service';
import { listPeople, personOf } from '../attendance/people';
import { addDays, loadDays } from '../attendance/person-days';
import { period } from '../hr-setup/refusals';
import { rosterDays } from '../hr-setup/roster-day';
import { formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { PermissionDecisionsService } from '../hr-permission/permission-decisions.service';
import { clockTimesOf } from '../hr-permission/permission.loader';
import { permissionCounts } from '../hr-permission/permission-view';
import type { PermissionBefore } from '../hr-permission/permission-writes';
import { decisionOf, isWith, LeaveDecisionsService, mayDecide } from './leave-decisions.service';
import { leaveNotHere } from './leave-refusals';
import type { StepBefore } from './leave-writes';
import { leaveFactsOf } from './leave.loader';
import { askCounts, daysOfLeave } from './request-counts';
import { loadRequestPeople, type RequestPeople } from './request-people';
import { decidedAlready, movedOn, noSuchRequest, notPossible } from './request-refusals';
import { loginNames, loginsIn, OLDEST_FIRST, stepViews } from './request-steps';
import { waitsFor } from './request-store';
import type { DecideTeamRequestDto, ListTeamRequestsDto, TeamCalendarQueryDto, TeamCalendarRowDto, TeamRequestDetailDto, TeamRequestDto } from './team.dto';

const PAGE = 50;
const SHOWN_DAYS = 30;
const SHOWN_PAST = 5;
const MOST_DAYS = 62;
const CALENDAR_PAGE = 60;
const WITH_ALL = {
  leave: { include: { type: { select: { id: true, name: true, shortName: true } } } }, correction: true, permission: true, steps: { orderBy: OLDEST_FIRST },
  employee: { select: { name: true, employeeCode: true, designation: true, status: true, exitDate: true, shopId: true, shop: { select: { id: true, shopName: true } }, reportsTo: { select: { userId: true, reportsTo: { select: { userId: true } } } } } },
} satisfies Prisma.HrRequestInclude;
type Row = Prisma.HrRequestGetPayload<{ include: typeof WITH_ALL }>;
/** Whoever asks, as request-turn.ts knows them. */
type Caller = { companyId: string; userId: string; isOwner: boolean; isHr: boolean; /** What the company has. */ kinds: HrRequestKind[] };

/** Whoever has this request now. */
export const waitingFor = ({ userId, isOwner }: Pick<Caller, 'userId' | 'isOwner'>): Prisma.HrRequestWhereInput => ({ status: 'WAITING', OR: [{ approverId: userId }, ...(isOwner ? [{ waitingAs: 'OWNER' as const }] : [])] });
/** The others: somebody else has it, or it is decided. Not as NOT, which leaves out a request without an approver. */
const notWaitingFor = ({ userId, isOwner }: Caller): Prisma.HrRequestWhereInput => ({
  OR: [{ status: { not: 'WAITING' } }, { AND: [{ OR: [{ approverId: null }, { approverId: { not: userId } }] }, ...(isOwner ? [{ waitingAs: { not: 'OWNER' as const } }] : [])] }],
});
/** Whoever has it or had it once. */
const everWaitedFor = (caller: Caller): Prisma.HrRequestWhereInput => ({
  OR: [waitingFor(caller), { steps: { some: { OR: [{ waitsForId: caller.userId }, ...(caller.isOwner ? [{ waitsAs: 'OWNER' as const }] : [])] } } }],
});

/** Managers, and the Owner, in the HR app: the requests that wait for them, and who of their people is away. */
@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
    private readonly decisions: LeaveDecisionsService,
    private readonly permissions: PermissionDecisionsService,
    private readonly changes: AttendanceChangesService,
  ) {}

  async list(user: RequestUser, headers: Headers, { tab = 'waiting', cursor }: ListTeamRequestsDto): Promise<{ data: TeamRequestDto[]; meta: { nextCursor: string | null; limit: number; hasMore: boolean } }> {
    const caller = await this.open(user, headers);
    const { companyId, kinds } = caller;
    const ofKind = { kind: { in: kinds } };
    const page = { take: PAGE + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }), include: WITH_ALL };
    const since = addDays(new Date(), -SHOWN_DAYS);
    const rows = tab === 'waiting'
      ? await this.prisma.hrRequest.findMany({ where: { companyId, ...ofKind, ...waitingFor(caller) }, orderBy: [{ waitingSince: 'asc' }, { id: 'asc' }], ...page })
      : await this.prisma.hrRequest.findMany({
        where: { companyId, ...ofKind, AND: [everWaitedFor(caller), notWaitingFor(caller), { OR: [{ decidedAt: { gte: since } }, { status: 'WAITING', steps: { some: { kind: { in: ['MOVED', 'APPROVED'] }, at: { gte: since } } } }] }] },
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], ...page,
      });
    const { items, meta } = buildMeta(rows, PAGE);
    return { data: await this.tell(caller, items), meta };
  }

  async one(user: RequestUser, headers: Headers, id: string): Promise<TeamRequestDetailDto> {
    return this.detail(await this.open(user, headers), id);
  }

  async decide(user: RequestUser, headers: Headers, id: string, { decision, comment, seen }: DecideTeamRequestDto): Promise<TeamRequestDetailDto> {
    const caller = await this.open(user, headers);
    const { kind } = await this.assertTheirs(caller, id);
    if (kind === 'LEAVE') await this.decisions.decide(user, id, { decision, comment, seen }, { isInApp: true });
    else if (kind === 'PERMISSION') await this.permissions.decide(user, id, { decision, comment, seen }, { isInApp: true });
    else {
      const { results: [{ problem }] } = await this.changes.decideRequests(user, { ids: [id], decision, comment }, { isInApp: true });
      if (problem) {
        // Somebody else can have been faster.
        await this.assertTheirs(caller, id);
        throw notPossible(problem);
      }
    }
    return this.detail(caller, id);
  }

  /** Their own people; for an Owner everybody. */
  async calendar(user: RequestUser, headers: Headers, { cursor, ...dates }: TeamCalendarQueryDto) {
    const { companyId, isOwner, userId } = await this.open(user, headers);
    const [from, to] = period(dates, MOST_DAYS);
    const ids = isOwner ? undefined : (await this.prisma.employee.findMany({ where: { companyId, reportsTo: { userId } }, select: { id: true } })).map(({ id }) => id);
    const { items, meta } = buildMeta(await listPeople(this.prisma, companyId, { from, to, ids, shopDay: to, cursor, take: CALENDAR_PAGE + 1 }), CALENDAR_PAGE);
    const facts = await loadPeople(this.prisma, companyId, items.map(({ id }) => id), from, to);
    const data = items.flatMap((one): TeamCalendarRowDto[] => {
      const theirs = facts.get(one.id);
      if (!theirs) return [];
      const days = rosterDays(theirs.person, theirs.holidays, from, to);
      const leave = days.flatMap(({ date }) => {
        const halves = theirs.leave.get(date);
        return halves ? [{ date, part: partOf(!!halves.first, !!halves.second) }] : [];
      });
      const only = (kind: string) => days.filter((day) => day.kind === kind).map(({ date }) => date);
      return [{ ...personOf(one, theirs, to), leave, off: only('OFF'), notHere: only('NOT_WORKING'), holidays: days.flatMap(({ date, holiday }) => (holiday === null ? [] : [{ date, name: holiday }])) }];
    });
    return { data, meta };
  }

  /** Whoever leads nobody gets empty lists. Without an employee record, as an Owner can be, there is no phone to look at. */
  private async open(user: RequestUser, headers: Headers): Promise<Caller> {
    await this.me.forTeam(user, headers);
    const companyId = requireCompanyId(user);
    if (!(await this.flags.isEnabled(companyId, 'hr-leave'))) throw leaveNotHere();
    const hasPermission = await this.flags.isEnabled(companyId, 'hr-permission');
    return { companyId, userId: user.id, isOwner: user.role === RoleName.OWNER, isHr: !!user.isHr, kinds: ['LEAVE', 'CORRECTION', ...(hasPermission ? ['PERMISSION' as const] : [])] };
  }

  private async assertTheirs(caller: Caller, id: string): Promise<Row> {
    const row = await this.rowOf(caller, id);
    if (row.status !== 'WAITING') throw decidedAlready(await decisionOf(this.prisma, row));
    const waits = waitsFor(row);
    if (!isWith(waits, caller)) throw movedOn((await loadRequestPeople(this.prisma, caller.companyId, [row.employeeId])).viewOf(waits));
    return row;
  }

  private async rowOf(caller: Caller, id: string): Promise<Row> {
    const row = await this.prisma.hrRequest.findFirst({ where: { id, companyId: caller.companyId, kind: { in: caller.kinds }, ...everWaitedFor(caller) }, include: WITH_ALL });
    if (!row) throw noSuchRequest();
    return row;
  }

  private async detail(caller: Caller, id: string): Promise<TeamRequestDetailDto> {
    const { companyId } = caller;
    const row = await this.rowOf(caller, id);
    const { employeeId, employee, leave, correction, permission } = row;
    const isTheirs = isWith(waitsFor(row), caller) || leads(caller, row);
    const steps = isTheirs ? row.steps : untilItLeft(caller, row.steps);
    const [[shown], nameOf, timeZone] = await Promise.all([this.tell(caller, [row]), loginNames(this.prisma, loginsIn(steps)), companyTimeZone(this.prisma, companyId)]);
    const sentWith = steps.find(({ kind }) => kind === 'SENT' || kind === 'FILED')?.before;
    const asked = sentWith as StepBefore | null | undefined;
    const base = {
      ...shown, reason: row.reason, noticeUntil: isTheirs && employee.status === 'ON_NOTICE' && employee.exitDate ? formatDay(employee.exitDate) : null,
      count: null, permissionCount: null, changedSinceSent: false, away: [], past: [], day: null,
      // What a permission was before a change is in other fields than the dates of leave.
      steps: stepViews(row, steps, nameOf).map((step) => (permission ? { ...step, before: null } : step)),
    };
    // Whoever leads them no more sees what was asked and answered, and nothing of today.
    if (!isTheirs) return { ...base, count: shown.leave && { days: shown.leave.days, unpaidDays: shown.leave.unpaidDays, balance: null, nextYear: null, notCounted: [], work: null, enough: true, decides: null } };
    if (correction) {
      const days = await loadDays(this.prisma, { companyId, employeeIds: [employeeId], from: correction.date, to: correction.date, now: new Date(), timeZone });
      const [day] = days.get(employeeId)?.days ?? [];
      if (!day) return base;
      const { state, checkIn, checkOut, closedAt, punches } = day;
      return { ...base, day: { state, checkIn, checkOut, closedAt, marks: [...new Set(punches.flatMap(({ marks }) => marks))] } };
    }
    if (permission) {
      const permissionCount = (await permissionCounts(this.prisma, companyId, [row], { decidesOf: () => shown.waitingFor })).get(id)!;
      const was = sentWith as PermissionBefore | null | undefined;
      const isAnother = !!was && (was.minutes !== permissionCount.minutes || was.unpaidMinutes !== (permissionCount.over?.minutes ?? 0));
      return { ...base, permissionCount, changedSinceSent: row.status === 'WAITING' && isAnother };
    }
    const facts = await leaveFactsOf(this.prisma, companyId, leaveNotHere);
    const [counts, away, past] = await Promise.all([
      askCounts(this.prisma, { companyId, facts, timeZone }, employeeId, [row], () => shown.waitingFor), this.awayWith(companyId, row), this.pastOf(companyId, row),
    ]);
    const count = counts.get(id)!;
    return { ...base, count, away, past, changedSinceSent: row.status === 'WAITING' && !!asked && !!leave && (asked.days !== count.days || asked.unpaidDays !== count.unpaidDays) };
  }

  private async tell(caller: Caller, rows: Row[]): Promise<TeamRequestDto[]> {
    if (!rows.length) return [];
    const { companyId, userId } = caller;
    const [people, nameOf, { days }, minutes] = await Promise.all([
     
      loadRequestPeople(this.prisma, companyId, [...new Set(rows.map(({ employeeId }) => employeeId))]), loginNames(this.prisma, rows.flatMap(({ decidedById }) => decidedById ?? [])),
      daysOfLeave(this.prisma, companyId, () => leaveFactsOf(this.prisma, companyId, leaveNotHere), rows.filter(({ leave }) => leave)),
      permissionCounts(this.prisma, companyId, rows.filter(({ permission }) => permission)),
    ]);
    return rows.map((row): TeamRequestDto => {
      const { id, kind, status, employeeId, employee, askedAt, waitingSince, leave, correction, permission, steps } = row;
      const answer = steps.filter(({ byId, kind: of }) => byId === userId && (of === 'APPROVED' || of === 'REJECTED')).at(-1);
      return {
        id, kind, status, employeeId, name: employee.name, employeeCode: employee.employeeCode, designation: employee.designation, shop: employee.shop && { id: employee.shop.id, name: employee.shop.shopName },
        askedAt: askedAt.toISOString(), waitingSince: status === 'WAITING' ? waitingSince!.toISOString() : null, ...turnOf(caller, row, people),
        yourAnswer: answer ? (answer.kind as 'APPROVED' | 'REJECTED') : null, decided: decidedOf(caller, row, nameOf),
        leave: leave && { type: leave.type, from: formatDay(leave.firstDay), to: formatDay(leave.lastDay), part: leave.part, ...pick(days.get(id)!) },
        correction: correction && { ...askedOf(correction), date: formatDay(correction.date) },
        permission: permission && { date: formatDay(permission.date), ...clockTimesOf(permission), minutes: minutes.get(id)!.minutes, unpaidMinutes: minutes.get(id)!.over?.minutes ?? 0 },
      };
    });
  }

  /** People of the same home shop as today with approved leave on the days of this one, by the day. */
  private async awayWith(companyId: string, { employeeId, employee, leave }: Row): Promise<TeamRequestDetailDto['away']> {
    const halves = await this.prisma.hrLeaveDay.findMany({
      where: { companyId, date: { gte: leave!.firstDay, lte: leave!.lastDay }, employeeId: { not: employeeId }, employee: { shopId: employee.shopId } },
      orderBy: { date: 'asc' }, select: { date: true, half: true, employeeId: true, employee: { select: { name: true } } },
    });
    return [...groupBy(halves, ({ date }) => formatDay(date))].map(([date, ofDay]) => ({
      date,
      people: [...groupBy(ofDay, (half) => half.employeeId).values()]
        .map((theirs) => ({ name: theirs[0].employee.name, part: partOf(theirs.some(({ half }) => half === 'FIRST'), theirs.some(({ half }) => half === 'SECOND')) })).sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }

  private async pastOf(companyId: string, { id, employeeId, leave }: Row): Promise<TeamRequestDetailDto['past']> {
    const { firstDay } = leave!;
    const since = new Date(Date.UTC(firstDay.getUTCFullYear() - 1, firstDay.getUTCMonth(), firstDay.getUTCDate()));
    const rows = await this.prisma.hrRequest.findMany({
      where: { companyId, employeeId, id: { not: id }, kind: 'LEAVE', status: { not: 'WAITING' }, leave: { lastDay: { gte: since }, firstDay: { lte: leave!.lastDay } } }, orderBy: [{ leave: { firstDay: 'desc' } }, { id: 'desc' }], take: SHOWN_PAST, include: { leave: true },
    });
    const { days } = await daysOfLeave(this.prisma, companyId, () => leaveFactsOf(this.prisma, companyId), rows);
    return rows.map((row) => ({ from: formatDay(row.leave!.firstDay), to: formatDay(row.leave!.lastDay), part: row.leave!.part, days: days.get(row.id)!.days, status: row.status }));
  }
}

/** Their manager, the one above, HR or an Owner. */
const leads = ({ userId, isOwner, isHr }: Caller, { employee: { reportsTo } }: Row): boolean => isOwner || isHr || reportsTo?.userId === userId || reportsTo?.reportsTo?.userId === userId;

/** What happened as long as somebody had the request, with the step that ended it. */
function untilItLeft({ userId }: Caller, steps: Row['steps']): Row['steps'] {
  const last = steps.map(({ waitsForId }) => waitsForId).lastIndexOf(userId);
  const next = steps.findIndex(({ kind, waitsAs }, at) => at > last && (waitsAs !== null || ENDS.includes(kind)));
  return next < 0 ? steps : steps.slice(0, next + 1);
}
const ENDS: Row['steps'][number]['kind'][] = ['APPROVED', 'REJECTED', 'CANCELLED', 'CANCELLED_BY'];

const pick = ({ days, unpaidDays }: { days: number; unpaidDays: number }) => ({ days, unpaidDays });
const partOf = (first: boolean, second: boolean): HrLeavePart => (first && second ? 'WHOLE' : first ? 'FIRST' : 'SECOND');

function turnOf(caller: Caller, row: Row, people: RequestPeople): Pick<TeamRequestDto, 'isYours' | 'waitingFor'> {
  if (row.status !== 'WAITING') return { isYours: false, waitingFor: null };
  const waits = waitsFor(row);
  return { isYours: mayDecide(waits, caller, people.personOf(row.employeeId)), waitingFor: people.viewOf(waits) };
}

function decidedOf({ userId }: Caller, { status, decidedAt, decidedById, steps }: Row, nameOf: (id: string) => string): TeamRequestDto['decided'] {
  if (status === 'WAITING' || !decidedAt) return null;
  const last = steps.filter(({ kind, waitsAs }) => ['APPROVED', 'REJECTED', 'CANCELLED', 'CANCELLED_BY'].includes(kind) && !waitsAs).at(-1);
  const isThemself = last?.kind === 'CANCELLED';
  return { status, at: decidedAt.toISOString(), by: !decidedById || isThemself ? null : nameOf(decidedById), as: last?.byAs ?? null, byYou: decidedById === userId, inPlaceOfYou: last?.inPlaceOfId === userId };
}
