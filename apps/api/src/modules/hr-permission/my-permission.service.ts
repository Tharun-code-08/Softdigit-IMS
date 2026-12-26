import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { companyToday } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { alreadyDecided, requestNotFound } from '../attendance/correction-refusals';
import { firstDayToAsk, latestDay } from '../attendance/correction-requests';
import { MeService, type Headers, type Me } from '../attendance/me.service';
import { notAnEmployee } from '../attendance/punch-refusals';
import { readPhoneTime } from '../attendance/punch';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { assertOpen, closedDays, loadOpenDays } from '../hr-setup/month-lock';
import { assertOpenDay, firstOpenDay, refused } from '../hr-setup/refusals';
import { toMinutes } from '../hr-setup/shift-times';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { sentBefore } from '../hr-leave/leave-refusals';
import { leaveStartOf, lockLeave, readTypes, type LeaveFacts } from '../hr-leave/leave.loader';
import { MyLeaveService } from '../hr-leave/my-leave.service';
import { askCounts } from '../hr-leave/request-counts';
import { firstDayFor, loadHrMarks, loadRequestPeople } from '../hr-leave/request-people';
import { loginNames, loginsIn, OLDEST_FIRST, stepViews } from '../hr-leave/request-steps';
import { cancelRequest, lockRequest, waitsFor } from '../hr-leave/request-store';
import { planAsk, saveAsk, type NewAsk } from './permission-asked';
import { lengthOf, paidOf } from './permission-count';
import type { MyPermissionDetailDto, MyPermissionDto, MyPermissionPageDto, PermissionAskDto, PermissionCountDto, SendPermissionDto } from './permission.dto';
import { usedBefore, type PermissionCount } from './permission-plan';
import { askHrInstead, askTooFarBack, PERMISSION_TO_THEM, permissionNotHere } from './permission-refusals';
import { permissionCounts } from './permission-view';
import { asPermissionStep, payAgain, permissionChanges, type PermissionBefore } from './permission-writes';
import { loadOpenPermissions, loadWorkDays, monthAround, spanOn, clockTimesOf } from './permission.loader';
import { recordHrChange } from '../employees/hr-history';

type Tx = Prisma.TransactionClient;
/** Older than this, or in the future, the clock of the phone is wrong. */
const PHONE_TIME = 7 * 24 * 60 * 60_000;
const WITH_ALL = {
  permission: true, leave: { include: { type: { select: { id: true, shortName: true } } } }, steps: { orderBy: OLDEST_FIRST }, decidedBy: { select: { name: true } },
} satisfies Prisma.HrRequestInclude;
type Row = Prisma.HrRequestGetPayload<{ include: typeof WITH_ALL }>;
/** Permission, and half a day of leave that was asked for as permission. */
const ASKED = { OR: [{ kind: 'PERMISSION' as const }, { kind: 'LEAVE' as const, leave: { askedFrom: { not: null } } }] };

/** Leave as it is kept here; null while it has no first day. */
export async function leaveFactsIfAny(db: Tx, companyId: string, today: Date): Promise<LeaveFacts | null> {
  const start = await leaveStartOf(db, companyId, today);
  return start && { types: await readTypes(db, companyId), start, today, ...(await loadOpenDays(db, companyId, today)) };
}

/** The permission of the person in the HR app: how many of the month are used, what they ask for, and what became of it. */
@Injectable()
export class MyPermissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
    private readonly leave: MyLeaveService,
  ) {}

  async list(user: RequestUser, headers: Headers, month?: string): Promise<MyPermissionPageDto> {
    const me = await this.open(user, headers);
    const { companyId, employeeId } = me;
    const today = await companyToday(this.prisma, companyId);
    const isNow = !month || month === formatDay(today).slice(0, 7);
    const [first, last] = monthAround(isNow ? today : parseDay(`${month}-01`));
    const days = { gte: first, ...(!isNow && { lte: last }) };
    const [settings, person, used, rows] = await Promise.all([
      loadCompanyRules(this.prisma, companyId),
      this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { joiningDate: true } }),
      this.prisma.hrPermissionRequest.count({ where: { companyId, date: { gte: first, lte: last }, request: { employeeId, status: 'APPROVED' } } }),
      this.prisma.hrRequest.findMany({ where: { companyId, employeeId, AND: [ASKED, { OR: [{ permission: { date: days } }, { leave: { firstDay: days } }] }] }, include: WITH_ALL }),
    ]);
    if (!person) throw notAnEmployee();
    const firstDay = await firstDayFor(this.prisma, companyId, employeeId, latestDay(firstDayToAsk(settings, today), person.joiningDate));
    const requests = (await this.tell(me, today, rows)).sort((a, b) => `${b.date} ${b.from}`.localeCompare(`${a.date} ${a.from}`));
    return { month: formatDay(first).slice(0, 7), used, ...ruleOn(settings, 'PERMISSION_LIMITS', today), firstDay: formatDay(firstDay), requests };
  }

  /** What it would take, and who would decide. Nothing is saved. */
  async preview(user: RequestUser, headers: Headers, body: PermissionAskDto): Promise<PermissionCountDto> {
    const me = await this.open(user, headers);
    // Without a choice the answer says whether half a day is possible; with one that is not, it is refused only when it is sent.
    return (await this.plan(this.prisma, me, askOf({ ...body, over: undefined }))).asked.count;
  }

  /** The same key gives the same request. What an Owner asks for counts at once. */
  async ask(user: RequestUser, headers: Headers, { key, reason, phoneTime, ...body }: SendPermissionDto): Promise<MyPermissionDto> {
    const me = await this.open(user, headers);
    const { companyId, employeeId, userId } = me;
    const phone = readPhoneTime(phoneTime);
    if (!phone) throw refused('phoneTime', 'Send a time like 2026-12-24T08:58:03.120+05:30.');
    const id = await this.prisma.$transaction(async (tx) => {
      // Before the person, because half a day of leave may stand for it.
      await lockLeave(tx, companyId, [employeeId]);
      const known = await tx.hrRequest.findUnique({ where: { employeeId_key: { employeeId, key } }, include: WITH_ALL });
      if (known) {
        if (!isSame(known, { ...body, reason })) throw sentBefore();
        return known.id;
      }
      const employee = await tx.employee.findFirst({ where: { id: employeeId, companyId }, select: { userId: true } });
      if (employee?.userId !== userId) throw notAnEmployee();
      const { about, asked } = await this.plan(tx, me, askOf(body));
      // What waits can be asked for. An Owner's own counts at once.
      const { date } = asked.planned.times;
      if (!asked.waits) await assertOpen(tx, companyId, [employeeId], [{ from: date, to: date }]);
      const now = new Date();
      const askedAt = phone <= now && now.getTime() - phone.getTime() <= PHONE_TIME ? phone : now;
      await saveAsk(tx, user, about, asked, { now, askedAt, key, reason, filedBy: null });
      return asked.requestId;
    }, PATIENT);
    return this.told(me, id);
  }

  async one(user: RequestUser, headers: Headers, id: string): Promise<MyPermissionDetailDto> {
    const me = await this.open(user, headers);
    const row = await this.rowOf(me, id);
    const [nameOf, [permission]] = await Promise.all([loginNames(this.prisma, loginsIn(row.steps)), this.tell(me, await companyToday(this.prisma, me.companyId), [row])]);
    const steps = stepViews<PermissionBefore>(row, row.steps, nameOf);
    return { ...permission, steps: row.permission ? steps : steps.map((step) => ({ ...step, before: null })) };
  }

  /** Takes back what waits, and cancels what is approved until the day before. A second time gives the same answer. */
  async cancel(user: RequestUser, headers: Headers, id: string): Promise<MyPermissionDto> {
    const me = await this.open(user, headers);
    const { companyId, employeeId, userId } = me;
    if ((await this.rowOf(me, id)).kind === 'LEAVE') {
      await this.leave.cancel(user, headers, id);
      return this.told(me, id);
    }
    await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, [employeeId]);
      await lockRequest(tx, companyId, id);
      const { status, permission, decidedAt, decidedBy } = await tx.hrRequest.findUniqueOrThrow({ where: { id }, include: WITH_ALL });
      if (status === 'CANCELLED') return;
      if (status === 'REJECTED') throw alreadyDecided({ status, by: decidedBy?.name ?? null, at: decidedAt!.toISOString() });
      const [now, today, { date }] = [new Date(), await companyToday(tx, companyId), permission!];
      if (status === 'APPROVED' && today >= date) throw askHrInstead();
      const before = asPermissionStep(permission!, permission!);
      await cancelRequest(tx, { id, companyId }, { kind: 'CANCELLED', by: userId, now, before });
      if (status === 'WAITING') return;
      await recordHrChange(tx, user, { action: 'PERMISSION_CANCELLED', employeeId, changes: permissionChanges(null, before) });
      const person = { id: employeeId, userId };
      await payAgain(tx, user, companyId, employeeId, date, { today, now, isOwn: isOwnRecord(user, person) && (await loadHrMarks(tx, companyId))(person) });
    }, PATIENT);
    return this.told(me, id);
  }

  private async open(user: RequestUser, headers: Headers): Promise<Me> {
    const me = await this.me.get(user, headers);
    if (!(await this.flags.isEnabled(me.companyId, 'hr-permission'))) throw permissionNotHere();
    return me;
  }

  private async plan(db: Tx, { companyId, employeeId, timeZone }: Me, ask: NewAsk) {
    const [today, settings, people] = [await companyToday(db, companyId), await loadCompanyRules(db, companyId), await loadRequestPeople(db, companyId, [employeeId])];
    const first = firstDayToAsk(settings, today);
    const { date } = ask.times;
    if (date < first) throw askTooFarBack(first, formatDay(first));
    assertOpenDay('date', formatDay(date), today);
    const about = { companyId, employeeId, timeZone, today, settings, people, facts: await leaveFactsIfAny(db, companyId, today), filedBy: null, isOwn: false, words: PERMISSION_TO_THEM };
    return { about, asked: await planAsk(db, about, ask, { isAsked: true }) };
  }

  private async rowOf({ companyId, employeeId }: Me, id: string): Promise<Row> {
    const row = await this.prisma.hrRequest.findFirst({ where: { id, companyId, employeeId, ...ASKED }, include: WITH_ALL });
    if (!row) throw requestNotFound();
    return row;
  }

  private async told(me: Me, id: string): Promise<MyPermissionDto> {
    return (await this.tell(me, await companyToday(this.prisma, me.companyId), [await this.rowOf(me, id)]))[0];
  }

  private async tell(me: Me, today: Date, rows: Row[]): Promise<MyPermissionDto[]> {
    if (!rows.length) return [];
    const { companyId, employeeId, userId } = me;
    const people = await loadRequestPeople(this.prisma, companyId, [employeeId]);
    const waitingFor = new Map(rows.map((row) => [row.id, row.waitingAs && people.viewOf(waitsFor(row))]));
    const decidesOf = (id: string) => waitingFor.get(id) ?? null;
    const [counts, leaveCounts] = await Promise.all([
      permissionCounts(this.prisma, companyId, rows.filter(({ permission }) => permission), { toPerson: true, decidesOf }), this.leaveCounts(me, today, rows.filter(({ leave }) => leave), decidesOf),
    ]);
    const closed = await closedDays(this.prisma, companyId, employeeId, rows.filter(({ status }) => status === 'WAITING').map((row) => formatDay(dateOf(row))));
    return rows.map((row): MyPermissionDto => {
      const { id, status, reason, leave, steps } = row;
      const date = dateOf(row);
      const isEntered = steps.some(({ kind, byId }) => (kind === 'FILED' || kind === 'RECORDED') && byId !== userId);
      return {
        id, date: formatDay(date), ...clockTimesOf(askedTimes(row)), status, count: (counts.get(id) ?? leaveCounts.get(id))!, asLeave: leave && { requestId: id, shortName: leave.type.shortName },
        waitingFor: decidesOf(id), reason: isEntered ? null : reason, cancel: cancelOf(status, date, today), monthClosed: status === 'WAITING' && closed.has(formatDay(date)),
      };
    });
  }

  /** Of half a day of leave that stands for a permission. */
  private async leaveCounts({ companyId, employeeId, timeZone }: Me, today: Date, rows: Row[], decidesOf: (id: string) => PermissionCount['decides']): Promise<Map<string, PermissionCount>> {
    const facts = rows.length ? await leaveFactsIfAny(this.prisma, companyId, today) : null;
    if (!facts) return new Map();
    const dates = rows.map(({ leave }) => leave!.firstDay.getTime());
    const [first, last] = [new Date(Math.min(...dates)), new Date(Math.max(...dates))];
    const [settings, counts, dayOf, open] = await Promise.all([
      loadCompanyRules(this.prisma, companyId), askCounts(this.prisma, { companyId, facts, timeZone }, employeeId, rows, decidesOf), loadWorkDays(this.prisma, companyId, [employeeId], first, last),
      loadOpenPermissions(this.prisma, companyId, [employeeId], monthAround(first)[0], monthAround(last)[1]),
    ]);
    return new Map(rows.map((row) => {
      const { id, leave, receivedAt } = row;
      const { firstDay: date, type, part } = leave!;
      const [from, to] = monthAround(date);
      const limits = ruleOn(settings, 'PERMISSION_LIMITS', receivedAt);
      const used = usedBefore(open.filter((one) => one.date >= from && one.date <= to), { requestId: id, sentBefore: receivedAt });
      const found = spanOn(dayOf(employeeId, date), askedTimes(row), timeZone);
      const minutes = found ? lengthOf(found.span, found.shift) : 0;
      const { unpaidMinutes, monthUsed } = paidOf(minutes, used, limits);
      const { balance, unpaidDays } = counts.get(id)!;
      const halfDay = { typeId: type.id, shortName: type.shortName, left: balance?.now ?? null, part: part as 'FIRST' | 'SECOND', unpaidDays, decides: decidesOf(id) };
      return [id, { ...limits, minutes, used, usedAfter: used, over: { why: monthUsed ? 'MONTH_USED' : 'TOO_LONG', minutes: unpaidMinutes, choice: 'HALF_DAY_LEAVE', halfDay }, decides: decidesOf(id) }];
    }));
  }
}

const dateOf = ({ permission, leave }: Row): Date => permission?.date ?? leave!.firstDay;
const askedTimes = ({ permission, leave }: Row) => permission ?? { fromMinute: leave!.askedFrom!, toMinute: leave!.askedTo! };
export const askOf = ({ date, from, to, over, typeId }: PermissionAskDto): NewAsk => ({ times: { date: parseDay(date), fromMinute: toMinutes(from), toMinute: toMinutes(to) }, over, typeId });

function cancelOf(status: Row['status'], date: Date, today: Date): MyPermissionDto['cancel'] {
  if (status === 'WAITING' || (status === 'APPROVED' && today < date)) return 'HERE';
  return status === 'APPROVED' && date >= firstOpenDay(today) ? 'ASK_HR' : 'NONE';
}

/** By what the person sent: HR can have changed the times since. */
function isSame(row: Row, asked: PermissionAskDto & { reason: string }): boolean {
  if (row.kind === 'CORRECTION' || (row.kind === 'LEAVE' && row.leave!.askedFrom === null)) return false;
  const sent = row.permission ? (row.steps.find(({ kind }) => kind === 'SENT')?.before as PermissionBefore | undefined) : undefined;
  const { date, from, to } = sent ?? { date: formatDay(row.permission?.date ?? row.leave!.firstDay), ...clockTimesOf(askedTimes(row)) };
  return row.reason === asked.reason && date === asked.date && from === asked.from && to === asked.to;
}
