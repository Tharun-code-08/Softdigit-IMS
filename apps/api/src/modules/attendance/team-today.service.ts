import { Injectable } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { formatDay } from '../payroll/pay-lines';
import { MeService, type Headers } from './me.service';
import { listPeople, personOf, type Listed } from './people';
import { loadDays, type PersonDays } from './person-days';
import { attendanceOff } from './punch-refusals';
import { countToday, placeOf } from './today';
import { barStarts, leavePart, onTimeBars, teamMarks, type TeamRange } from './team-today';
import type { TeamOnTimeDto, TeamTodayDto } from './team-today.dto';

type Caller = { companyId: string; userId: string; isOwner: boolean; now: Date; timeZone: string; today: Date };

/** What a manager sees of today in the HR app: the people who report to them, and an Owner everybody. The days are those of the attendance page. */
@Injectable()
export class TeamTodayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
  ) {}

  /** Everybody at once and not in pages, so that the app can count and search. */
  async today(user: RequestUser, headers: Headers): Promise<TeamTodayDto> {
    const caller = await this.open(user, headers);
    const people = await this.peopleOf(caller);
    const daysOf = await this.load(caller, people, caller.today);
    // Somebody can be deleted since the people were read.
    const rows = people.flatMap((listed) => {
      const theirs = daysOf.get(listed.id);
      if (!theirs) return [];
      const [day] = theirs.days;
      return [{ ...personOf(listed, theirs.person, caller.today), day, place: placeOf(day) }];
    });
    const { counts, notStarted } = countToday(rows);
    return {
      date: formatDay(caller.today), serverTime: caller.now.toISOString(), size: rows.length,
      counts: { ...counts, onLeave: counts.onLeave ?? 0, notStarted },
      people: rows.map(({ employeeId, name, designation, place, day }) => ({
        employeeId, name, designation, place, late: place === 'IN' && day.lateMinutes > 0,
        checkIn: day.checkIn, checkOut: day.checkOut, workFrom: day.workFrom, leave: leavePart(day.leave), marks: teamMarks(day.punches),
      })),
    };
  }

  /** Of the people who are in the team today, also for the days before. */
  async onTime(user: RequestUser, headers: Headers, range: TeamRange): Promise<TeamOnTimeDto> {
    const caller = await this.open(user, headers);
    const daysOf = await this.load(caller, await this.peopleOf(caller), barStarts(range, caller.today)[0]);
    return { range, bars: onTimeBars(range, caller.today, [...daysOf.values()].flatMap(({ days }) => days)) };
  }

  /** Whoever leads nobody gets empty lists. Without an employee record, as an Owner can be, there is no phone to look at. */
  private async open(user: RequestUser, headers: Headers): Promise<Caller> {
    await this.me.find(user, headers);
    const companyId = requireCompanyId(user);
    if (!(await this.flags.isEnabled(companyId, 'hr-attendance'))) throw attendanceOff();
    const [now, timeZone] = [new Date(), await companyTimeZone(this.prisma, companyId)];
    return { companyId, userId: user.id, isOwner: user.role === RoleName.OWNER, now, timeZone, today: businessDate(now, timeZone) };
  }

  /** Who works here today, by name. */
  private async peopleOf({ companyId, userId, isOwner, today }: Caller): Promise<Listed[]> {
    const ids = isOwner ? undefined : (await this.prisma.employee.findMany({ where: { companyId, reportsTo: { userId } }, select: { id: true } })).map(({ id }) => id);
    return listPeople(this.prisma, companyId, { from: today, to: today, ids, shopDay: today });
  }

  private load({ companyId, now, timeZone, today }: Caller, people: Listed[], from: Date): Promise<Map<string, PersonDays>> {
    return loadDays(this.prisma, { companyId, employeeIds: people.map(({ id }) => id), from, to: today, now, timeZone });
  }
}
