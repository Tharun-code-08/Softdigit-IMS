import { ForbiddenException, Injectable } from '@nestjs/common';
import type { HrHistory } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { firstDayToAsk } from '../attendance/correction-requests';
import { MeService, type Headers, type Me } from '../attendance/me.service';
import { MyAttendanceService } from '../attendance/my-attendance.service';
import { addDays } from '../attendance/person-days';
import type { HrChange } from '../employees/hr-history';
import { formatDay } from '../payroll/pay-lines';
import { decidedInPlace, forManager, fromDay, fromHistory, fromRequest, fromStep, SHIFT_ACTIONS, TOLD_ACTIONS, type Notice } from './my-notices';
import type { MyNoticeDto } from './my-notices.dto';

const SHOWN_DAYS = 30;
const SHOWN_AT_MOST = 100;
const LINES_AT_MOST = 300;
type Line = Pick<HrHistory, 'id' | 'action' | 'changes' | 'createdAt'>;
/** Whose notices these are. They are the same on every phone. */
type Person = Omit<Me, 'deviceId'>;

const messagesOff = () => new ForbiddenException({ code: 'MESSAGES_OFF', message: 'Notices are not switched on for your company yet.' });

/** The list of notices in the HR app: what others did that concerns the person, and what became of their days. */
@Injectable()
export class MyNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
    private readonly attendance: MyAttendanceService,
  ) {}

  async list(user: RequestUser, headers: Headers): Promise<MyNoticeDto[]> {
    const me = await this.open(user, headers);
    return (await this.of(me, new Date())).map(({ at, ...notice }) => ({ ...notice, at: at.toISOString() }));
  }

  /** The same list for the job that tells the phone of it. It asks before whether the company has it switched on. */
  async of(person: Person, now: Date): Promise<(Notice & { isNew: boolean })[]> {
    const notices = await this.notices(person, now);
    const opened = await this.prisma.hrOpenedNotice.findMany({ where: { employeeId: person.employeeId, noticeId: { in: notices.map(({ id }) => id) } }, select: { noticeId: true } });
    const isOpened = new Set(opened.map(({ noticeId }) => noticeId));
    return notices.map((notice) => ({ ...notice, isNew: !isOpened.has(notice.id) }));
  }

  /** Of a notice that is not shown any more nothing is kept, and the app needs no other answer. */
  async markOpened(user: RequestUser, headers: Headers, id: string): Promise<void> {
    const me = await this.open(user, headers);
    if (!(await this.notices(me, new Date())).some((notice) => notice.id === id)) return;
    await this.prisma.hrOpenedNotice.createMany({ data: [{ companyId: me.companyId, employeeId: me.employeeId, noticeId: id }], skipDuplicates: true });
  }

  private async open(user: RequestUser, headers: Headers): Promise<Me> {
    const me = await this.me.get(user, headers);
    if (!(await this.flags.isEnabled(me.companyId, 'hr-messages'))) throw messagesOff();
    return me;
  }

  private async notices(me: Person, now: Date): Promise<Notice[]> {
    const today = businessDate(now, me.timeZone);
    const since = addDays(now, -SHOWN_DAYS);
    const hasAttendance = await this.flags.isEnabled(me.companyId, 'hr-attendance');
    const hasLeave = await this.flags.isEnabled(me.companyId, 'hr-leave');
    const [lines, ofDays, ofRequests] = await Promise.all([this.lines(me, today, since), hasAttendance ? this.ofDays(me, today, since, now) : [], hasLeave ? this.ofRequests(me, since) : []]);
    return [...lines.flatMap((line) => fromHistory(line, formatDay(today))), ...ofDays, ...ofRequests]
      .filter(({ at }) => at >= since)
      .sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? -1 : 1))
      .slice(0, SHOWN_AT_MOST);
  }

  /** What others did. Nobody is told of their own change; only a new phone is told, because it may be somebody else's. */
  private async lines({ companyId, employeeId, userId }: Person, today: Date, since: Date): Promise<Line[]> {
    const createdAt = { gte: since };
    const newest = { orderBy: [{ createdAt: 'desc' as const }, { id: 'asc' as const }], take: LINES_AT_MOST, select: { id: true, action: true, changes: true, createdAt: true } };
    const [own, ofShifts, firstPhone, employee] = await Promise.all([
      this.prisma.hrHistory.findMany({ where: { companyId, employeeId, createdAt, action: { in: TOLD_ACTIONS }, OR: [{ actorId: { not: userId } }, { action: 'PHONE_NEW' }] }, ...newest }),
      this.prisma.hrHistory.findMany({ where: { companyId, createdAt, action: { in: [...SHIFT_ACTIONS] }, actorId: { not: userId } }, ...newest }),
      this.prisma.hrHistory.findFirst({ where: { companyId, employeeId, action: 'PHONE_NEW' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }),
      this.prisma.employee.findFirst({ where: { companyId, id: employeeId }, select: { createdAt: true } }),
    ]);
    const shifts = ofShifts.length ? await this.shiftNames(companyId, employeeId, today) : new Set<string>();
    const isTheirs = ({ changes, createdAt: at }: Line) => {
      const name = (changes as HrChange[]).find(({ field }) => field === 'shift')?.to;
      return !!name && shifts.has(name) && !!employee && at >= employee.createdAt;
    };
    return [...own.filter(({ id }) => id !== firstPhone?.id), ...ofShifts.filter(isTheirs)];
  }

  /** The shifts the person works on now or later: the last usual one that has begun, the coming ones, and those of the roster. */
  private async shiftNames(companyId: string, employeeId: string, today: Date): Promise<Set<string>> {
    const shift = { select: { name: true } };
    const [usual, days] = await Promise.all([
      this.prisma.hrUsualShift.findMany({ where: { companyId, employeeId }, orderBy: { validFrom: 'desc' }, select: { validFrom: true, shift } }),
      this.prisma.hrRosterDay.findMany({ where: { companyId, employeeId, date: { gte: today } }, select: { shift } }),
    ]);
    const begun = usual.findIndex(({ validFrom }) => validFrom <= today);
    const holds = begun < 0 ? usual : usual.slice(0, begun + 1);
    return new Set([...holds, ...days].flatMap((one) => (one.shift ? [one.shift.name] : [])));
  }

  /** What others did with their requests, and as a manager what waits for them. */
  private async ofRequests({ companyId, employeeId, userId }: Person, since: Date): Promise<Notice[]> {
    const about = { select: { id: true, kind: true, employee: { select: { name: true } } } } as const;
    const [steps, waiting, inPlace] = await Promise.all([
      this.prisma.hrRequestStep.findMany({ where: { companyId, at: { gte: since }, request: { employeeId } }, orderBy: { at: 'desc' }, take: LINES_AT_MOST, include: { request: { select: { id: true, kind: true, leave: { select: { firstDay: true, lastDay: true } }, permission: { select: { date: true } } } } } }),
      this.prisma.hrRequest.findMany({
        where: { companyId, status: 'WAITING', waitingAs: 'MANAGER', approverId: userId },
        select: { id: true, kind: true, waitingSince: true, remindedAt: true, employee: { select: { name: true } }, steps: { where: { waitsForId: userId }, orderBy: { at: 'desc' }, take: 1, select: { at: true } } },
      }),
      this.prisma.hrRequestStep.findMany({ where: { companyId, at: { gte: since }, inPlaceOfId: userId }, orderBy: { at: 'desc' }, take: LINES_AT_MOST, select: { id: true, at: true, request: about } }),
    ]);
    return [
      ...steps.flatMap((step) => fromStep(step, userId)), ...waiting.flatMap((request) => forManager(request, request.steps[0]?.at ?? request.waitingSince!)), ...inPlace.map(({ request, ...step }) => decidedInPlace(step, request)),
    ];
  }

  private async ofDays(me: Person, today: Date, since: Date, now: Date): Promise<Notice[]> {
    const { companyId, employeeId, userId, timeZone } = me;
    const [{ person, days }, requests] = await Promise.all([
      this.attendance.load(me, addDays(businessDate(since, timeZone), -2), today, now),
      this.prisma.hrCorrectionRequest.findMany({
        where: { companyId, employeeId, OR: [{ status: 'WAITING' }, { decidedAt: { gte: since }, decidedById: { not: userId } }, { decidedAt: { gte: since }, decidedById: null }] },
        select: { id: true, status: true, date: true, decidedAt: true },
      }),
    ]);
    const waiting = new Map(requests.filter(({ status }) => status === 'WAITING').map(({ id, date }) => [formatDay(date), id]));
    const firstToAsk = formatDay(firstDayToAsk(person.settings, today));
    return [...requests.flatMap(fromRequest), ...days.flatMap((day) => fromDay(day, { now, timeZone, firstToAsk, waiting }))];
  }
}
