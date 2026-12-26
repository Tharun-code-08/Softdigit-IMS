import { Injectable } from '@nestjs/common';
import { type HrCorrectionRequest, type HrRequest, type HrRequestKind, type Prisma, RoleName } from '@prisma/client';
import { HrOffice, HrRules } from '../../common/auth/hr-office.service';
import { payLoginsAmong } from '../../common/auth/pay-logins';
import type { RequestUser } from '../../common/types/request-user';
import { clampTake } from '../../common/utils/pagination';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { isLeftToOwner } from '../hr-leave/request-decider';
import type { LeaveCount } from '../hr-leave/leave-count';
import { leaveFactsOf } from '../hr-leave/leave.loader';
import { daysOfLeave } from '../hr-leave/request-counts';
import { loadHrMarks, loadRequestPeople } from '../hr-leave/request-people';
import { NOBODY, waitsFor } from '../hr-leave/request-store';
import type { PermissionCount } from '../hr-permission/permission-plan';
import { permissionCounts } from '../hr-permission/permission-view';
import { clockTimesOf } from '../hr-permission/permission.loader';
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
import { extraPeriod, latest, openClock, type ExtraView } from './extra-days';
import { asLocked, asLockedForExtra, isAnotherDay, isCopyKept, loadCopies, mayHaveCopies, olderDaysToLookAt, seenNow, type Copy } from './locked-days';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { timesOf } from './extra-time';
import { extraViewOf, loadExtraFacts } from './extra.loader';
import { holidayWorkOf } from './holiday-work';
import { listPeople, openForHr, personOf, type Listed } from './people';
import { loadDays, monthOf, type PersonDays } from './person-days';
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
type Manager = Parameters<HrRules['is']>[0];
/**
 * `forOwner`: nobody in HR can decide about it. `manager`: who has it, so nobody else need do anything yet. `isOwners`: it waits for
 * the Owner, although HR can decide too.
 */
type Waiting = { line: Approval; forOwner: boolean; manager: Manager | null; isOwners: boolean; leftToOwner: LeftToOwner };
/** Not with somebody else: a manager can be the Owner or work for HR, and then it stands in their own list. */
const isWithManager = ({ manager }: Pick<Waiting, 'manager'>, office: HrRules) => manager !== null && !office.is(manager);
type Turn = Pick<HrRequest, 'waitingAs' | 'approverId'>;
type Asking = HrCorrectionRequest & Turn;
type AskingAway = Pick<HrRequest, 'id' | 'employeeId' | 'waitingSince'> & Turn & { kind: 'LEAVE' | 'PERMISSION'; firstDay: Date };
/** Lines of these kinds are requests, and have somebody who decides. */
const isRequest = ({ kind }: { kind: ApprovalKind }) => kind === 'CORRECTION' || kind === 'LEAVE' || kind === 'PERMISSION';
const WITH_TYPE = { permission: true, leave: { include: { type: { select: { id: true, name: true, shortName: true } } } }, employee: { select: { status: true, exitDate: true } } } satisfies Prisma.HrRequestInclude;
type AskedLeave = Prisma.HrRequestGetPayload<{ include: typeof WITH_TYPE }>;
/** `news`: when there was last something to tell: it came to them, or they are reminded. `isUnanswered`: for so long that the Owner is told. */
type WaitingNews = { kind: ApprovalKind; since: Date; news: Date; isUnanswered: boolean } & Omit<Waiting, 'line'>;
type Phone = { employeeId: string; line: Omit<Approval, keyof PersonDto | 'onlyOwner'>; leftToOwner: LeftToOwner };

const OF_NO_DAY = { date: null, alone: null, forgotten: 0, day: null, punchId: null, request: null, leave: null, permission: null, waitingFor: null, phone: null, extra: null, holidayWork: null };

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
    const all = await this.waiting(open, asked);
    const waiting = all.filter((one) => !isWithManager(one, open.office));
    const kinds = Object.fromEntries(APPROVAL_KINDS.map((kind) => [kind, waiting.filter(({ line }) => line.kind === kind).length])) as Record<ApprovalKind, number>;
    return { total: waiting.length, kinds, forOwner: waiting.filter(({ forOwner }) => forOwner).length, withManagers: all.length - waiting.length, extra: open.extra };
  }

  async list(user: RequestUser, { tab, kind, shopId, forOwner, cursor, take: asked }: ListApprovalsDto): Promise<ApprovalsPage<Approval | DecidedDto>> {
    const take = clampTake(asked ?? PAGE);
    const open = await this.open(user);
    if (tab === 'DECIDED') {
      const ofShop = shopId === undefined ? undefined : (await listPeople(this.prisma, open.companyId, { shopId, shopDay: open.todayDate })).map(({ id }) => id);
      return pageOf(await loadDecided(this.prisma, open, { kind, employeeIds: ofShop, cursor, take: take + 1, isLeaveOn: await this.flags.isEnabled(open.companyId, 'hr-leave'), isPermissionOn: await this.flags.isEnabled(open.companyId, 'hr-permission') }), take, ({ at }) => at);
    }
    const { companyId } = open;
    const waiting = (await this.waiting(open, { shopId, forOwner })).filter((one) => isWithManager(one, open.office) === (tab === 'MANAGERS'));
    const lines = waiting.map(({ line }) => line).filter((line) => kind === undefined || line.kind === kind);
    const from = cursor === undefined ? 0 : lines.findIndex((line) => cursorOf(line.since, line) > cursor);
    const page = pageOf(from < 0 ? [] : lines.slice(from, from + take + 1), take, ({ since }) => since);
    return { ...page, data: await this.withRequests(companyId, page.data) };
  }

  /**
   * Everything that waits in a company, for the messages to those who decide. Nobody asks here, so nothing is refused: the caller
   * tells each person only of what they may decide, which is what `leftToOwner` does not leave to the Owner, and of what a manager has
   * only this manager.
   */
  async waitingIn(companyId: string, { now, timeZone }: Pick<Clock, 'now' | 'timeZone'>): Promise<WaitingNews[]> {
    const office = new HrRules({ id: '', companyId, role: RoleName.OWNER }, true);
    const lines = await this.waiting(await this.askedAt({ companyId, office, now, timeZone }), {});
    const ids = lines.flatMap(({ line }) => (isRequest(line) ? [line.id] : []));
    const requests = ids.length ? await this.prisma.hrRequest.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, remindedAt: true, ownerToldAt: true, steps: { where: { waitsAs: { not: null } }, select: { at: true } } } }) : [];
    const newsOf = new Map(requests.map(({ id, remindedAt, ownerToldAt, steps }) => [id, { isUnanswered: ownerToldAt !== null, times: [remindedAt, ownerToldAt, ...steps.map(({ at }) => at)].flatMap((time) => time?.getTime() ?? []) }]));
    return lines.map(({ line: { id, kind, since }, ...whose }) => {
      const news = newsOf.get(id);
      return { kind, since: new Date(since), news: new Date(Math.max(Date.parse(since), ...(news?.times ?? []))), isUnanswered: !!news?.isUnanswered, ...whose };
    });
  }

  /** Who has each request of a page, and what leave and permission would take now. Read for the page alone: the numbers of the menu do not need it. */
  private async withRequests(companyId: string, lines: Approval[]): Promise<Approval[]> {
    const ids = lines.filter(isRequest).map(({ id }) => id);
    if (!ids.length) return lines;
    const rows = await this.prisma.hrRequest.findMany({ where: { companyId, id: { in: ids } }, include: WITH_TYPE });
    const [people, { takes }, minutes] = await Promise.all([
     
      loadRequestPeople(this.prisma, companyId, [...new Set(rows.map(({ employeeId }) => employeeId))]),
      daysOfLeave(this.prisma, companyId, () => leaveFactsOf(this.prisma, companyId), rows.filter(({ kind }) => kind === 'LEAVE')),
      permissionCounts(this.prisma, companyId, rows.filter(({ permission }) => permission)),
    ]);
    const rowOf = new Map(rows.map((row) => [row.id, row]));
    return lines.map((line) => {
      const row = rowOf.get(line.id);
      // Decided since the list was read.
      if (!row?.waitingAs) return line;
      const count = takes.get(row.id)?.count;
      return { ...line, waitingFor: people.viewOf(waitsFor(row)), leave: count ? waitingLeave(row, count) : null, permission: row.permission && waitingPermission(row, minutes.get(row.id)!) };
    });
  }

  private async open(user: RequestUser): Promise<Asked> {
    return this.askedAt(await openForHr(this.prisma, this.hrOffice, user));
  }

  private async askedAt(open: Pick<Asked, 'companyId' | 'office' | 'now' | 'timeZone'>): Promise<Asked> {
    const clock = await openClock(this.prisma, open.companyId, open.now, open.timeZone);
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
    const [isLeaveOn, isPermissionOn] = [await this.flags.isEnabled(companyId, 'hr-leave'), await this.flags.isEnabled(companyId, 'hr-permission')];
    const [{ requests, leaves }, working, phones, notAgreed] = await Promise.all([
      this.requests(companyId, { isLeaveOn, isPermissionOn }),
      listPeople(this.prisma, companyId, { from, to, shopId, shopDay }),
      this.phones(asked, deciders.length > 0),
      this.notAgreed(companyId),
    ]);
    // Somebody who left before these days can still wait for an answer.
    const known = new Set(working.map(({ id }) => id));
    const others = [...new Set([...requests, ...leaves, ...phones, ...notAgreed].map(({ employeeId }) => employeeId))].filter((id) => !known.has(id));
    const people = others.length ? [...working, ...(await listPeople(this.prisma, companyId, { ids: others, shopId, shopDay }))] : working;

    const managerOf = await this.managersAmong(companyId, [...requests, ...leaves]);
    const worksForHr = requests.length || leaves.length ? await loadHrMarks(this.prisma, companyId) : () => false;
    const [requestsOf, leavesOf, phonesOf] = [groupBy(requests, ({ employeeId }) => employeeId), groupBy(leaves, ({ employeeId }) => employeeId), groupBy(phones, ({ employeeId }) => employeeId)];
    const sinceOf = new Map(notAgreed.map(({ employeeId, since }) => [employeeId, since]));
    const lines: Waiting[] = [];
    const hasCopies = mayHaveCopies(await loadCompanyRules(this.prisma, companyId));
    // While the switch is off nobody can settle what came after closing. The closed days stay as they are.
    const closes = asked.extra && hasCopies;
    // A request can be older than every day that is still open.
    const oldest = new Date(Math.min(first.getTime(), ...requests.map(({ date }) => date.getTime())));
    for (let start = 0; start < people.length; start += PEOPLE_AT_ONCE) {
      const some = people.slice(start, start + PEOPLE_AT_ONCE);
      const employeeIds = some.map(({ id }) => id);
      const [daysOf, factsOf, copiesOf] = await Promise.all([
        loadDays(this.prisma, { ...asked, employeeIds, from: first, to: last }),
        asked.extra ? loadExtraFacts(this.prisma, companyId, employeeIds, first, last) : null,
        hasCopies ? loadCopies(this.prisma, companyId, employeeIds, oldest, last) : null,
      ]);
      for (const listed of some) {
        const theirs = daysOf.get(listed.id);
        // Deleted since the people were read.
        if (!theirs) continue;
        const person = personOf(listed, theirs.person, shopDay);
        const add = (line: Phone['line'], leftToOwner: LeftToOwner, { waitingAs, approverId }: Turn = NOBODY, inHr = deciders) =>
          lines.push({ line: { ...person, ...line, onlyOwner: leftToOwner(office) }, forOwner: inHr.length > 0 && inHr.every(leftToOwner), manager: waitingAs === 'MANAGER' ? managerOf(approverId!) : null, isOwners: waitingAs === 'OWNER', leftToOwner });
        const askedByHr = worksForHr(listed);
        const ofRequest: LeftToOwner = (rules) => isLeftToOwner(rules, listed, askedByHr);
        const isOwn: LeftToOwner = (rules) => rules.isOwn(listed);
        const theirRequests = requestsOf.get(listed.id) ?? [];
        const copies = copiesOf?.get(listed.id);
        const inPeriod = theirs.days.filter(({ date }) => date >= asked.firstDay && date <= asked.today);
        // A closed day waits for nothing but a look at what came since.
        const days = copies ? inPeriod.filter(({ date }) => !copies.has(date)) : inPeriod;
        for (const line of copies && closes ? changedSince(listed.id, theirs, inPeriod, copies) : []) add(line, isOwn);
        for (const day of waitingDays(days, theirRequests, asked)) {
          // A request about a closed day: once the month is open again it can get a yes.
          const copy = day.request && copies?.get(day.date);
          const line = lineOf(listed.id, day);
          // Without leave managers have no inbox, and the job has not given it to HR yet.
          const now = copy && inPeriod.find(({ date }) => date === day.date);
          add(copy ? { ...line, alone: 'MONTH_CLOSED', day: now ? asLocked(now, copy) : null } : line, day.request ? ofRequest : isOwn, isLeaveOn && day.request ? day.request : NOBODY);
        }
        for (const { id, kind, waitingSince, firstDay, ...turn } of leavesOf.get(listed.id) ?? []) {
          add({ ...OF_NO_DAY, id, kind, date: formatDay(firstDay), since: waitingSince!.toISOString() }, ofRequest, turn);
        }
        const facts = factsOf?.get(listed.id);
        if (facts) {
          // Nobody decides about their own here, also in a company without an HR role. The person is told that somebody else does, who need not be the Owner.
          const open = extraLines(listed.id, extraViewOf(copies ? { ...theirs, days: theirs.days.map((day) => { const copy = copies.get(day.date); return copy ? asLockedForExtra(day, copy) : day; }) } : theirs, facts, asked)).filter(({ date }) => !copies?.has(date!));
          for (const line of open) add(line, (rules) => rules.isTheirs(listed), NOBODY, office.isOwner ? deciders : []);
        }
        for (const { line, leftToOwner } of phonesOf.get(listed.id) ?? []) add(line, leftToOwner);
        const since = sinceOf.get(listed.id);
        if (since && waitsForAnotherWay(theirs.person.rules, theirs.person.dateOfBirth, shopDay)) add({ ...OF_NO_DAY, id: listed.id, kind: 'NOTICE', since: since.toISOString() }, isOwn);
      }
    }
    if (closes) lines.push(...(await this.changedLongAgo(asked, { people, shopId, deciders }, from)));
    const asAsked = forOwner ? lines.filter((one) => one.forOwner) : lines;
    return asAsked.map((one) => ({ one, key: cursorOf(one.line.since, one.line) })).sort((a, b) => (a.key < b.key ? -1 : 1)).map(({ one }) => one);
  }

  /** What came or changed about closed days before `before`. They leave the list only by a decision, however old they are. */
  private async changedLongAgo(asked: Asked, { people, shopId, deciders }: { people: Listed[]; shopId?: string; deciders: HrRules[] }, before: Date): Promise<Waiting[]> {
    const { companyId, office, todayDate: shopDay } = asked;
    const found = await olderDaysToLookAt(this.prisma, companyId, before);
    const listedOf = new Map(people.map((one) => [one.id, one]));
    // Somebody can have left before the days of the list.
    const others = found.map(({ employeeId }) => employeeId).filter((id) => !listedOf.has(id));
    for (const one of others.length ? await listPeople(this.prisma, companyId, { ids: others, shopId, shopDay }) : []) listedOf.set(one.id, one);
    const lines: Waiting[] = [];
    for (const [, ofMonth] of groupBy(found.filter(({ employeeId }) => listedOf.has(employeeId)), ({ month }) => formatDay(month))) {
      const [from, to] = monthOf(ofMonth[0].month);
      // Of a month that was closed early it can be nearly everybody.
      for (let start = 0; start < ofMonth.length; start += PEOPLE_AT_ONCE) {
        const employeeIds = ofMonth.slice(start, start + PEOPLE_AT_ONCE).map(({ employeeId }) => employeeId);
        const [daysOf, copiesOf] = await Promise.all([loadDays(this.prisma, { ...asked, employeeIds, from, to }), loadCopies(this.prisma, companyId, employeeIds, from, to)]);
        for (const employeeId of employeeIds) {
          const [listed, theirs, copies] = [listedOf.get(employeeId)!, daysOf.get(employeeId), copiesOf.get(employeeId)];
          if (!theirs || !copies) continue;
          const person = personOf(listed, theirs.person, shopDay);
          const isOwn: LeftToOwner = (rules) => rules.isOwn(listed);
          // What is still open stands in the list already.
          const older = theirs.days.filter(({ date }) => date < asked.firstDay);
          lines.push(...changedSince(employeeId, theirs, older, copies).map((line) => ({ line: { ...person, ...line, onlyOwner: isOwn(office) }, forOwner: deciders.length > 0 && deciders.every(isOwn), manager: null, isOwners: false, leftToOwner: isOwn })));
        }
      }
    }
    return lines;
  }

  /** What staff ask for and nobody has decided yet. Leave and permission only while they are switched on. */
  private async requests(companyId: string, { isLeaveOn, isPermissionOn }: { isLeaveOn: boolean; isPermissionOn: boolean }): Promise<{ requests: Asking[]; leaves: AskingAway[] }> {
    const rows = await this.prisma.hrRequest.findMany({ where: { companyId, status: 'WAITING' }, select: { id: true, kind: true, employeeId: true, waitingAs: true, approverId: true, waitingSince: true } });
    const rowOf = new Map(rows.map((row) => [row.id, row]));
    const idsOf = (kind: HrRequestKind) => rows.filter((row) => row.kind === kind).map(({ id }) => id);
    const [corrections, leaves, permissions] = [idsOf('CORRECTION'), isLeaveOn ? idsOf('LEAVE') : [], isPermissionOn ? idsOf('PERMISSION') : []];
    const [asked, days, dates] = await Promise.all([
      corrections.length ? this.prisma.hrCorrectionRequest.findMany({ where: { companyId, id: { in: corrections } } }) : [],
      leaves.length ? this.prisma.hrLeaveRequest.findMany({ where: { companyId, requestId: { in: leaves } }, select: { requestId: true, firstDay: true } }) : [],
      permissions.length ? this.prisma.hrPermissionRequest.findMany({ where: { companyId, requestId: { in: permissions } }, select: { requestId: true, date: true } }) : [],
    ]);
    const away = [...days.map((one) => ({ ...one, kind: 'LEAVE' as const })), ...dates.map(({ requestId, date }) => ({ requestId, firstDay: date, kind: 'PERMISSION' as const }))];
    return { requests: asked.map((one) => ({ ...one, waitingAs: rowOf.get(one.id)!.waitingAs, approverId: rowOf.get(one.id)!.approverId })), leaves: away.map(({ requestId, ...one }) => ({ ...rowOf.get(requestId)!, ...one })) };
  }

  /** By the login of the app that has a request: the record of the manager, who can have another login for the website. */
  private async managersAmong(companyId: string, requests: Turn[]): Promise<(login: string) => Manager> {
    const logins = [...new Set(requests.flatMap(({ waitingAs, approverId }) => (waitingAs === 'MANAGER' && approverId ? [approverId] : [])))];
    const people = logins.length ? await this.prisma.employee.findMany({ where: { companyId, userId: { in: logins } }, select: { id: true, userId: true } }) : [];
    return (login) => people.find(({ userId }) => userId === login) ?? { id: null, userId: login };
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

/** A line for each closed day that is another one now, and that HR has not kept as it was. */
function changedSince(employeeId: string, theirs: PersonDays, days: readonly Day[], copies: ReadonlyMap<string, Copy>): Phone['line'][] {
  return days.flatMap((day): Phone['line'][] => {
    const copy = copies.get(day.date);
    if (!copy || !isAnotherDay(day, copy) || isCopyKept(theirs.facts.kept.get(day.date) ?? [], seenNow(theirs, day))) return [];
    const since = latest([...day.punches.map(({ receivedAt }) => receivedAt), day.corrected?.times?.at, day.corrected?.result?.at].filter((at) => at && new Date(at) > copy.lockedAt));
    return [{ ...OF_NO_DAY, id: `${employeeId}:${day.date}:LOCKED`, kind: 'AFTER_LOCK', date: day.date, since: (since > copy.lockedAt ? since : copy.lockedAt).toISOString(), day: asLocked(day, copy) }];
  });
}

const lineOf = (employeeId: string, { kind, date, since, alone, forgotten, day, punchId, request }: WaitingDay<Asking>): Phone['line'] => ({
  ...OF_NO_DAY, id: request?.id ?? punchId ?? `${employeeId}:${date}`, kind, date, since: since.toISOString(), alone, forgotten, day, punchId, request: request && askedOf(request),
});

function waitingLeave({ leave, reason, employee: { status, exitDate } }: AskedLeave, { days, unpaidDays, balance }: LeaveCount): NonNullable<Approval['leave']> {
  const { type, firstDay, lastDay, part } = leave!;
  return { type, from: formatDay(firstDay), to: formatDay(lastDay), part, days, unpaidDays, reason, balance, noticeUntil: status === 'ON_NOTICE' && exitDate ? formatDay(exitDate) : null };
}

function waitingPermission({ permission, reason, employee: { status, exitDate } }: AskedLeave, { minutes, used, perMonth, over }: PermissionCount): NonNullable<Approval['permission']> {
  return { date: formatDay(permission!.date), ...clockTimesOf(permission!), minutes, unpaidMinutes: over?.minutes ?? 0, reason, used, perMonth, noticeUntil: status === 'ON_NOTICE' && exitDate ? formatDay(exitDate) : null };
}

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
