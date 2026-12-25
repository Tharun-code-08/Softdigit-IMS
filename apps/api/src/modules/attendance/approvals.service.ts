import { Injectable } from '@nestjs/common';
import { RoleName, type HrCorrectionRequest } from '@prisma/client';
import { HrOffice, HrRules } from '../../common/auth/hr-office.service';
import { payLoginsAmong } from '../../common/auth/pay-logins';
import type { RequestUser } from '../../common/types/request-user';
import { clampTake } from '../../common/utils/pagination';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NoticePeopleService } from '../hr-notice/notice-people.service';
import { hrLogins } from '../hr-settings/hr-contact';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import type { ApprovalCountsDto, ApprovalDto, CountApprovalsDto, DecidedDto, ListApprovalsDto } from './approvals.dto';
import type { PersonDto } from './attendance.dto';
import { waitsForAnotherWay } from './check-in-rule';
import { askedOf } from './correction-requests';
import type { Clock } from './day-changes';
import type { Day } from './day-result';
import { loadDecided } from './decided';
import { clockFor, extraPeriod, viewOf, type ExtraView } from './extra-days';
import { timesOf } from './extra-time';
import { loadExtraFacts } from './extra.loader';
import { holidayWorkOf } from './holiday-work';
import { listPeople, openForHr, personOf } from './people';
import { loadDays } from './person-days';
import { APPROVAL_KINDS, waitingDays, type ApprovalKind, type WaitingDay } from './waiting';

const PAGE = 60;
/** The days of so many people are worked out together: more at once would need much memory. */
const PEOPLE_AT_ONCE = 500;

/** A line of the list. */
export type Approval = Omit<ApprovalDto, 'day'> & { day: Day | null };
export type ApprovalsPage<T> = { data: T[]; meta: { nextCursor: string | null; limit: number; hasMore: boolean } };
type Asked = Clock & { companyId: string; office: HrRules; todayDate: Date; /** The company has extra time and work on holidays. */ extra: boolean };
/** Whether somebody with these rules has to leave the line to the Owner. */
type LeftToOwner = (rules: HrRules) => boolean;
/** `forOwner`: nobody in HR can decide about it. */
type Waiting = { line: Approval; forOwner: boolean; leftToOwner: LeftToOwner };
type Phone = { employeeId: string; line: Omit<Approval, keyof PersonDto | 'onlyOwner'>; leftToOwner: LeftToOwner };

const OF_NO_DAY = { date: null, alone: null, forgotten: 0, day: null, punchId: null, request: null, phone: null, extra: null, holidayWork: null };

/** Everything that waits for HR in one list. The list, its tabs and the number in the menu come from waiting(), so they agree. */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hrOffice: HrOffice,
    private readonly flags: FeatureFlagsService,
    private readonly noticePeople: NoticePeopleService,
  ) {}

  async counts(user: RequestUser, asked: CountApprovalsDto): Promise<ApprovalCountsDto> {
    const open = await this.open(user);
    const waiting = await this.waiting(open, asked);
    const kinds = Object.fromEntries(APPROVAL_KINDS.map((kind) => [kind, waiting.filter(({ line }) => line.kind === kind).length])) as Record<ApprovalKind, number>;
    return { total: waiting.length, kinds, forOwner: waiting.filter(({ forOwner }) => forOwner).length, extra: open.extra };
  }

  async list(user: RequestUser, { tab, kind, shopId, forOwner, cursor, take: asked }: ListApprovalsDto): Promise<ApprovalsPage<Approval | DecidedDto>> {
    const take = clampTake(asked ?? PAGE);
    const open = await this.open(user);
    if (tab === 'DECIDED') {
      const ofShop = shopId === undefined ? undefined : (await listPeople(this.prisma, open.companyId, { shopId, shopDay: open.todayDate })).map(({ id }) => id);
      return pageOf(await loadDecided(this.prisma, open, { kind, employeeIds: ofShop, cursor, take: take + 1 }), take, ({ at }) => at);
    }
    const lines = (await this.waiting(open, { shopId, forOwner })).map(({ line }) => line).filter((line) => kind === undefined || line.kind === kind);
    const from = cursor === undefined ? 0 : lines.findIndex((line) => cursorOf(line.since, line) > cursor);
    return pageOf(from < 0 ? [] : lines.slice(from, from + take + 1), take, ({ since }) => since);
  }

  /**
   * Everything that waits in a company, for the messages to those who decide. Nobody asks here, so nothing is refused: the caller
   * tells each person only of what they may decide, which is what `leftToOwner` does not leave to the Owner.
   */
  async waitingIn(companyId: string, { now, timeZone }: Pick<Clock, 'now' | 'timeZone'>): Promise<{ kind: ApprovalKind; since: Date; forOwner: boolean; leftToOwner: LeftToOwner }[]> {
    const office = new HrRules({ id: '', companyId, role: RoleName.OWNER }, true);
    const waiting = await this.waiting(await this.askedAt({ companyId, office, now, timeZone }), {});
    return waiting.map(({ line: { kind, since }, forOwner, leftToOwner }) => ({ kind, since: new Date(since), forOwner, leftToOwner }));
  }

  private async open(user: RequestUser): Promise<Asked> {
    return this.askedAt(await openForHr(this.prisma, this.hrOffice, user));
  }

  private async askedAt(open: Pick<Asked, 'companyId' | 'office' | 'now' | 'timeZone'>): Promise<Asked> {
    const clock = clockFor(open.now, open.timeZone);
    return { ...open, ...clock, todayDate: parseDay(clock.today), extra: await this.hrOffice.has(open.companyId, 'hr-month-close') };
  }

  /** Who waits longest comes first. The days go from the first one that can be changed to today. */
  private async waiting(asked: Asked, { shopId, forOwner }: CountApprovalsDto): Promise<Waiting[]> {
    const { companyId, office, todayDate: shopDay } = asked;
    const [from, to] = [parseDay(asked.firstDay), shopDay];
    // The rules on extra time look at whole weeks.
    const [first, last] = asked.extra ? extraPeriod(from, to) : [from, to];
    // The Owner can decide about everything. What only they can is what each login of HR would leave to them.
    const deciders = !office.isOwner ? [office] : office.isOn ? (await hrLogins(this.prisma, companyId)).map((login) => new HrRules(login, true)) : [];
    const [working, requests, phones, notAgreed] = await Promise.all([
      listPeople(this.prisma, companyId, { from, to, shopId, shopDay }),
      this.prisma.hrCorrectionRequest.findMany({ where: { companyId, status: 'WAITING' } }),
      this.phones(asked, deciders.length > 0),
      this.notAgreed(companyId),
    ]);
    // Somebody who left before these days can still wait for an answer.
    const known = new Set(working.map(({ id }) => id));
    const others = [...new Set([...requests, ...phones, ...notAgreed].map(({ employeeId }) => employeeId))].filter((id) => !known.has(id));
    const people = others.length ? [...working, ...(await listPeople(this.prisma, companyId, { ids: others, shopId, shopDay }))] : working;

    const [requestsOf, phonesOf] = [groupBy(requests, ({ employeeId }) => employeeId), groupBy(phones, ({ employeeId }) => employeeId)];
    const sinceOf = new Map(notAgreed.map(({ employeeId, since }) => [employeeId, since]));
    const lines: Waiting[] = [];
    for (let start = 0; start < people.length; start += PEOPLE_AT_ONCE) {
      const some = people.slice(start, start + PEOPLE_AT_ONCE);
      const employeeIds = some.map(({ id }) => id);
      const [daysOf, factsOf] = await Promise.all([
        loadDays(this.prisma, { ...asked, employeeIds, from: first, to: last }),
        asked.extra ? loadExtraFacts(this.prisma, companyId, employeeIds, first, last) : null,
      ]);
      for (const listed of some) {
        const theirs = daysOf.get(listed.id);
        // Deleted since the people were read.
        if (!theirs) continue;
        const person = personOf(listed, theirs.person, shopDay);
        const add = (line: Phone['line'], leftToOwner: LeftToOwner) =>
          lines.push({ line: { ...person, ...line, onlyOwner: leftToOwner(office) }, forOwner: deciders.length > 0 && deciders.every(leftToOwner), leftToOwner });
        const isOwn: LeftToOwner = (rules) => rules.isOwn(listed);
        const theirRequests = requestsOf.get(listed.id) ?? [];
        const days = theirs.days.filter(({ date }) => date >= asked.firstDay && date <= asked.today);
        for (const day of waitingDays(days, theirRequests, asked)) add(lineOf(listed.id, day), isOwn);
        const facts = factsOf?.get(listed.id);
        if (facts) {
          const open = new Set(theirRequests.map(({ date }) => formatDay(date)));
          // Nobody decides about their own here, also in a company without an HR role.
          for (const line of extraLines(listed.id, viewOf(theirs.days, { ...facts, dateOfBirth: theirs.person.dateOfBirth, asked: open }, asked))) add(line, (rules) => rules.isTheirs(listed));
        }
        for (const { line, leftToOwner } of phonesOf.get(listed.id) ?? []) add(line, leftToOwner);
        const since = sinceOf.get(listed.id);
        if (since && waitsForAnotherWay(theirs.person.rules, theirs.person.dateOfBirth, shopDay)) add({ ...OF_NO_DAY, id: listed.id, kind: 'NOTICE', since: since.toISOString() }, isOwn);
      }
    }
    const asAsked = forOwner ? lines.filter((one) => one.forOwner) : lines;
    return asAsked.map((one) => ({ one, key: cursorOf(one.line.since, one.line) })).sort((a, b) => (a.key < b.key ? -1 : 1)).map(({ one }) => one);
  }

  private async notAgreed(companyId: string): Promise<{ employeeId: string; since: Date }[]> {
    return (await this.flags.isEnabled(companyId, 'hr-notice')) ? this.noticePeople.notAgreed(companyId) : [];
  }

  /** The phones that wait, each with who may not approve it: the rules are those of StaffPhonesService.approve. `asksHr`: somebody but the Owner is asked about. */
  private async phones({ companyId }: Asked, asksHr: boolean): Promise<Phone[]> {
    const works = { isActive: true, status: { not: 'EXITED' as const } };
    const rows = await this.prisma.staffPhone.findMany({
      where: { companyId, forgottenAt: null, state: { in: ['WAITING', 'APPROVED'] }, employee: { ...works, staffPhones: { some: { state: 'WAITING', forgottenAt: null } } } },
      select: { id: true, employeeId: true, userId: true, state: true, deviceName: true, firstSeenAt: true, employee: { select: { payHiddenAt: true } } },
    });
    const waiting = rows.filter(({ state }) => state === 'WAITING');
    const seesPay = !asksHr || !waiting.length ? new Set<string>() : await payLoginsAmong(this.prisma, companyId, waiting.map(({ userId }) => userId));
    const oldOf = new Map(rows.filter(({ state }) => state === 'APPROVED').map(({ employeeId, deviceName }) => [employeeId, { name: deviceName }]));
    return waiting.map(({ id, employeeId, userId, deviceName, firstSeenAt, employee }) => ({
      employeeId,
      line: { ...OF_NO_DAY, id, kind: 'NEW_PHONE', since: firstSeenAt.toISOString(), phone: { id, name: deviceName, firstSeenAt: firstSeenAt.toISOString(), old: oldOf.get(employeeId) ?? null } },
      leftToOwner: (rules) => !rules.isOwner && (!rules.mayLetIn || rules.isOwn({ id: employeeId, userId }) || employee.payHiddenAt !== null || seesPay.has(userId)),
    }));
  }
}

const lineOf = (employeeId: string, { kind, date, since, alone, forgotten, day, punchId, request }: WaitingDay<HrCorrectionRequest>): Phone['line'] => ({
  ...OF_NO_DAY, id: request?.id ?? punchId ?? `${employeeId}:${date}`, kind, date, since: since.toISOString(), alone, forgotten, day, punchId, request: request && askedOf(request),
});

/** One Saturday can have three of them, so each has its own id. */
function extraLines(employeeId: string, view: ExtraView): Phone['line'][] {
  const period = { from: view.clock.firstDay, to: view.clock.today };
  const line = (date: string, what: string, since: Date) => ({ ...OF_NO_DAY, id: `${employeeId}:${date}:${what}`, date, since: since.toISOString(), day: view.days.get(date)!.day });
  return [
    ...timesOf(view, period).filter(({ extra }) => extra.waits).map(({ extra, since }) => ({ ...line(extra.date, extra.part, since), kind: 'EXTRA_TIME' as const, extra })),
    ...holidayWorkOf(view, period).filter(({ work }) => work.waits).map(({ work, since }) => ({ ...line(work.date, 'HOLIDAY', since), kind: 'HOLIDAY_WORK' as const, holidayWork: work })),
  ];
}

/** Times as ISO text sort by themselves, and the rest makes the order the same every time. */
const cursorOf = (time: string, { kind, id }: { kind: ApprovalKind; id: string }) => `${time}|${kind}|${id}`;

/** `lines`: one more than fits when there is another page. */
function pageOf<T extends { kind: ApprovalKind; id: string }>(lines: T[], take: number, timeOf: (line: T) => string): ApprovalsPage<T> {
  const hasMore = lines.length > take;
  const data = lines.slice(0, take);
  return { data, meta: { nextCursor: hasMore ? cursorOf(timeOf(data[take - 1]), data[take - 1]) : null, limit: take, hasMore } };
}
