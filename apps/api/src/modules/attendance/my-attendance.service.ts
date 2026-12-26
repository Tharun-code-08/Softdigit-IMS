import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { period } from '../hr-setup/refusals';
import { shopOn } from '../hr-setup/roster-day';
import { formatDay } from '../payroll/pay-lines';
import { loadPerson, loadPunches, type PersonFacts } from './attendance.loader';
import { allowedShopIds, checkInRuleOn } from './check-in-rule';
import { firstDayToAsk } from './correction-requests';
import { attendanceDays, type Day } from './day-result';
import { withCopies } from './locked-days';
import { MeService, type Headers, type Me } from './me.service';
import type { ListMyDaysDto, MyAttendanceDto } from './my-attendance.dto';
import { workDays } from './punch-days';
import { attendanceOff, notAnEmployee } from './punch-refusals';

const MAX_DAYS = 62;
const DAYS_AHEAD = 7;
const DAY = 24 * 3600_000;
const add = (day: Date, days: number) => new Date(day.getTime() + days * DAY);

/** What a person sees about their own attendance. */
@Injectable()
export class MyAttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
  ) {}

  async now(user: RequestUser, headers: Headers): Promise<MyAttendanceDto> {
    const me = await this.open(user, headers);
    const now = new Date();
    const today = businessDate(now, me.timeZone);
    const { person, days } = await this.load(me, add(today, -1), add(today, DAYS_AHEAD), now);
    const rule = checkInRuleOn(person.rules, person.dateOfBirth, today);
    const homeId = shopOn(person.person, today);
    return {
      // Without a home shop every place counts: see judgeArrival.
      serverTime: now.toISOString(), way: rule.way, canCheckInOutside: rule.outside || homeId === null, days,
      correctionDays: (today.getTime() - firstDayToAsk(person.settings, today).getTime()) / DAY,
      shops: allowedShopIds(homeId, rule)
        .map((id) => person.shops.find((shop) => shop.id === id)!)
        .map(({ id, name, latitude, longitude, radius }) => ({ id, name, latitude, longitude, radius })),
    };
  }

  async days(user: RequestUser, headers: Headers, asked: ListMyDaysDto): Promise<Day[]> {
    const me = await this.open(user, headers);
    const [from, to] = period(asked, MAX_DAYS);
    const now = new Date();
    const last = add(businessDate(now, me.timeZone), DAYS_AHEAD);
    return from > last ? [] : (await this.load(me, from, to < last ? to : last, now)).days;
  }

  private async open(user: RequestUser, headers: Headers): Promise<Me> {
    const me = await this.me.get(user, headers);
    if (!(await this.flags.isEnabled(me.companyId, 'hr-attendance'))) throw attendanceOff();
    return me;
  }

  /** With two more days on either side, because a check-in can belong to a day beside its own. From the joining day on. */
  async load(me: Omit<Me, 'deviceId'>, from: Date, to: Date, now: Date): Promise<{ person: PersonFacts; days: Day[] }> {
    const [first, last] = [add(from, -2), add(to, 2)];
    const [person, came] = await Promise.all([loadPerson(this.prisma, me, first, last), loadPunches(this.prisma, me, first, last, me.timeZone)]);
    if (!person) throw notAnEmployee();
    const { joiningDate } = person.person;
    const shown = { from: formatDay(joiningDate && joiningDate > from ? joiningDate : from), to: formatDay(to) };
    const facts = { days: workDays(person, first, last), ...came };
    const days = attendanceDays(facts, { ...shown, now, timeZone: me.timeZone, forHr: false });
    return (await withCopies(this.prisma, me.companyId, new Map([[me.employeeId, { person, facts, days }]]), from, to)).get(me.employeeId)!;
  }
}
