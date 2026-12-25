import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { listPeople, shopName, type Listed } from '../attendance/people';
import { monthOf } from '../attendance/person-days';
import { rosterDays, shopOn } from '../hr-setup/roster-day';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { loadRoster } from '../hr-setup/roster.loader';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { halfKey } from './leave-halves';
import type { AwayDto, AwayPersonDto, AwayQueryDto, LeaveMonthDto, LeaveMonthQueryDto } from './leave-requests.dto';
import { leaveFactsOf } from './leave.loader';

const PAGE = 60;

/** Who is on leave in a month, and who is not there on a day. */
@Injectable()
export class LeaveCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  /** Everybody who works here on at least one day of the month, by name. */
  async month(user: RequestUser, { month, shopId, cursor }: LeaveMonthQueryDto): Promise<LeaveMonthDto> {
    const companyId = requireCompanyId(user);
    const { today } = await leaveFactsOf(this.prisma, companyId);
    const [from, to] = monthOf(parseDay(`${month}-01`));
    const shopDay = to < today ? to : today;
    const { items, meta } = buildMeta(await listPeople(this.prisma, companyId, { from, to, shopId, shopDay, cursor, take: PAGE + 1 }), PAGE);
    const { rosterOf, leaveOf } = await this.daysOf(companyId, items, from, to);
    const shops = new Map((await this.prisma.shop.findMany({ where: { companyId }, select: { id: true, shopName: true } })).map(({ id, shopName: name }) => [id, { id, name }]));
    return {
      month, today: formatDay(today), nextCursor: meta.nextCursor,
      // Somebody can be deleted since the page was read.
      people: items.flatMap(({ id, name, employeeCode, designation }) => {
        const roster = rosterOf(id);
        if (!roster) return [];
        const datesOf = (kind: 'OFF' | 'NOT_WORKING') => roster.days.filter((day) => day.kind === kind).map(({ date }) => date);
        return [{
          employeeId: id, name, employeeCode, designation, shop: shops.get(shopOn(roster.person, shopDay) ?? '') ?? null,
          off: datesOf('OFF'), notHere: datesOf('NOT_WORKING'), leave: leaveOf(id),
          holidays: roster.days.flatMap(({ date, holiday }) => (holiday ? [{ date, name: holiday }] : [])),
        }];
      }),
    };
  }

  /** Who has a shift that day is not in the answer, and why somebody is away says no more than leave, holiday or day off. */
  async away(user: RequestUser, { date, shopId }: AwayQueryDto): Promise<AwayDto> {
    const companyId = requireCompanyId(user);
    await leaveFactsOf(this.prisma, companyId);
    const day = parseDay(date);
    const name = await shopName(this.prisma, companyId, shopId);
    const listed = await listPeople(this.prisma, companyId, { from: day, to: day, shopId, shopDay: day });
    const { rosterOf, leaveOf } = await this.daysOf(companyId, listed, day, day);
    return {
      date, shop: shopId && shopId !== NO_SHOP ? { id: shopId, name: name! } : null,
      people: listed.flatMap(({ id: employeeId, name, employeeCode, designation }): AwayPersonDto[] => {
        const halves = leaveOf(employeeId);
        const kind = rosterOf(employeeId)?.days[0].kind;
        const person = { employeeId, name, employeeCode, designation };
        if (halves.length) return [{ ...person, why: 'LEAVE', part: halves.length > 1 ? 'WHOLE' : halves[0].half }];
        return kind === 'HOLIDAY' || kind === 'OFF' ? [{ ...person, why: kind, part: 'WHOLE' }] : [];
      }),
    };
  }

  private async daysOf(companyId: string, people: readonly Listed[], from: Date, to: Date) {
    const ids = people.map(({ id }) => id);
    const [roster, halves] = await Promise.all([
      loadRoster(this.prisma, companyId, ids, from, to),
      this.prisma.hrLeaveDay.findMany({
        where: { companyId, employeeId: { in: ids }, date: { gte: from, lte: to } },
        select: { employeeId: true, date: true, half: true, paid: true, requestId: true, type: { select: { id: true, name: true, shortName: true } } },
      }),
    ]);
    const halvesOf = groupBy(halves, ({ employeeId }) => employeeId);
    return {
      rosterOf: (id: string) => {
        const person = roster.people.get(id);
        return person && { person, days: rosterDays(person, roster.holidays, from, to) };
      },
      leaveOf: (id: string) => (halvesOf.get(id) ?? []).map(({ employeeId: _, date, ...half }) => ({ ...half, date: formatDay(date) })).sort((a, b) => (halfKey(a) < halfKey(b) ? -1 : 1)),
    };
  }
}
