import { Injectable } from '@nestjs/common';
import type { HrCorrectionRequest } from '@prisma/client';
import { isPayHiddenFrom } from '../../common/auth/hidden-pay';
import { HrOffice, type HrRules } from '../../common/auth/hr-office.service';
import { payLoginsAmong } from '../../common/auth/pay-logins';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { clampTake } from '../../common/utils/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { firstOpenDay } from '../hr-setup/refusals';
import { formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import type { ApprovalCountsDto, ApprovalDto, CountApprovalsDto, DecidedDto, ListApprovalsDto } from './approvals.dto';
import type { PersonDto } from './attendance.dto';
import { askedOf } from './correction-requests';
import type { Clock } from './day-changes';
import type { Day } from './day-result';
import { loadDecided } from './decided';
import { listPeople, openForHr, personOf, type Listed } from './people';
import { loadDays } from './person-days';
import { APPROVAL_KINDS, waitingDays, type ApprovalKind } from './waiting';

const PAGE = 60;
/** The days of so many people are worked out together: more at once would need much memory. */
const PEOPLE_AT_ONCE = 500;

/** A line of the list. */
export type Approval = Omit<ApprovalDto, 'day'> & { day: Day | null };
export type ApprovalsPage<T> = { data: T[]; meta: { nextCursor: string | null; limit: number; hasMore: boolean } };
type Asked = Clock & { companyId: string; office: HrRules; todayDate: Date };

/** Everything that waits for HR in one list. The list, its tabs and the number in the menu come from waiting(), so they agree. */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hrOffice: HrOffice,
  ) {}

  async counts(user: RequestUser, { shopId }: CountApprovalsDto): Promise<ApprovalCountsDto> {
    const lines = await this.waiting(user, await this.open(user), shopId);
    const kinds = Object.fromEntries(APPROVAL_KINDS.map((kind) => [kind, lines.filter((line) => line.kind === kind).length])) as Record<ApprovalKind, number>;
    return { total: lines.length, kinds };
  }

  async list(user: RequestUser, { tab, kind, shopId, cursor, take: asked }: ListApprovalsDto): Promise<ApprovalsPage<Approval | DecidedDto>> {
    const take = clampTake(asked ?? PAGE);
    const open = await this.open(user);
    if (tab === 'DECIDED') {
      const ofShop = shopId === undefined ? undefined : (await listPeople(this.prisma, open.companyId, { shopId, shopDay: open.todayDate })).map(({ id }) => id);
      return pageOf(await loadDecided(this.prisma, open, { kind, employeeIds: ofShop, cursor, take: take + 1 }), take, ({ at }) => at);
    }
    const lines = (await this.waiting(user, open, shopId)).filter((line) => kind === undefined || line.kind === kind);
    const from = cursor === undefined ? 0 : lines.findIndex((line) => cursorOf(line.since, line) > cursor);
    return pageOf(from < 0 ? [] : lines.slice(from, from + take + 1), take, ({ since }) => since);
  }

  private async open(user: RequestUser): Promise<Asked> {
    const { companyId, office, now, timeZone } = await openForHr(this.prisma, this.hrOffice, user);
    const todayDate = businessDate(now, timeZone);
    return { companyId, office, now, timeZone, todayDate, today: formatDay(todayDate), firstDay: formatDay(firstOpenDay(todayDate)) };
  }

  /** Who waits longest comes first. The days go from the first one that can be changed to today. */
  private async waiting(user: RequestUser, asked: Asked, shopId: string | undefined): Promise<Approval[]> {
    const { companyId, office, todayDate: shopDay } = asked;
    const [from, to] = periodOf(asked);
    const [working, requests, phones] = await Promise.all([
      listPeople(this.prisma, companyId, { from, to, shopId, shopDay }),
      this.prisma.hrCorrectionRequest.findMany({ where: { companyId, status: 'WAITING' } }),
      this.phones(user, asked),
    ]);
    // Somebody who left before these days can still wait for an answer.
    const known = new Set(working.map(({ id }) => id));
    const others = [...new Set([...requests, ...phones].map(({ employeeId }) => employeeId))].filter((id) => !known.has(id));
    const people = others.length ? [...working, ...(await listPeople(this.prisma, companyId, { ids: others, shopId, shopDay }))] : working;

    const [requestsOf, phonesOf] = [groupBy(requests, ({ employeeId }) => employeeId), groupBy(phones, ({ employeeId }) => employeeId)];
    const lines: Approval[] = [];
    for (let start = 0; start < people.length; start += PEOPLE_AT_ONCE) {
      const some = people.slice(start, start + PEOPLE_AT_ONCE);
      const daysOf = await loadDays(this.prisma, { ...asked, employeeIds: some.map(({ id }) => id), from, to });
      for (const listed of some) {
        const theirs = daysOf.get(listed.id);
        // Deleted since the people were read.
        if (!theirs) continue;
        const person = personOf(listed, theirs.person, shopDay);
        lines.push(...waitingDays(theirs.days, requestsOf.get(listed.id) ?? [], asked).map((day) => ({ ...person, ...lineOf(listed, office, day) })));
        lines.push(...(phonesOf.get(listed.id) ?? []).map(({ line }) => ({ ...person, ...line })));
      }
    }
    return lines.map((line) => ({ line, key: cursorOf(line.since, line) })).sort((a, b) => (a.key < b.key ? -1 : 1)).map(({ line }) => line);
  }

  /** The phones that wait, each with whether the caller may approve it: the rules are those of StaffPhonesService.approve. */
  private async phones(user: RequestUser, { companyId, office }: Asked): Promise<{ employeeId: string; line: Omit<Approval, keyof PersonDto> }[]> {
    const works = { isActive: true, status: { not: 'EXITED' as const } };
    const rows = await this.prisma.staffPhone.findMany({
      where: { companyId, forgottenAt: null, state: { in: ['WAITING', 'APPROVED'] }, employee: { ...works, staffPhones: { some: { state: 'WAITING', forgottenAt: null } } } },
      select: { id: true, employeeId: true, userId: true, state: true, deviceName: true, firstSeenAt: true, employee: { select: { payHiddenAt: true } } },
    });
    const waiting = rows.filter(({ state }) => state === 'WAITING');
    const seesPay = office.isOwner || !waiting.length ? new Set<string>() : await payLoginsAmong(this.prisma, companyId, waiting.map(({ userId }) => userId));
    const oldOf = new Map(rows.filter(({ state }) => state === 'APPROVED').map(({ employeeId, deviceName }) => [employeeId, { name: deviceName }]));
    return waiting.map(({ id, employeeId, userId, deviceName, firstSeenAt, employee }) => ({
      employeeId,
      line: {
        id, kind: 'NEW_PHONE', date: null, since: firstSeenAt.toISOString(), alone: null, forgotten: 0, day: null, punchId: null, request: null,
        onlyOwner: !office.mayLetIn || office.isOwn({ id: employeeId, userId }) || isPayHiddenFrom(user, employee) || seesPay.has(userId),
        phone: { id, name: deviceName, firstSeenAt: firstSeenAt.toISOString(), old: oldOf.get(employeeId) ?? null },
      },
    }));
  }
}

const periodOf = ({ todayDate }: Pick<Asked, 'todayDate'>): [Date, Date] => [firstOpenDay(todayDate), todayDate];

function lineOf({ id: employeeId, userId }: Listed, office: HrRules, { kind, date, since, alone, forgotten, day, punchId, request }: ReturnType<typeof waitingDays<HrCorrectionRequest>>[number]) {
  return {
    id: request?.id ?? punchId ?? `${employeeId}:${date}`, kind, date, since: since.toISOString(), alone, forgotten, day, punchId,
    onlyOwner: office.isOwn({ id: employeeId, userId }), request: request && askedOf(request), phone: null,
  };
}

/** Times as ISO text sort by themselves, and the rest makes the order the same every time. */
const cursorOf = (time: string, { kind, id }: { kind: ApprovalKind; id: string }) => `${time}|${kind}|${id}`;

/** `lines`: one more than fits when there is another page. */
function pageOf<T extends { kind: ApprovalKind; id: string }>(lines: T[], take: number, timeOf: (line: T) => string): ApprovalsPage<T> {
  const hasMore = lines.length > take;
  const data = lines.slice(0, take);
  return { data, meta: { nextCursor: hasMore ? cursorOf(timeOf(data[take - 1]), data[take - 1]) : null, limit: take, hasMore } };
}
