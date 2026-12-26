import { Injectable } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { workingPeriod } from '../hr-setup/roster-day';
import { formatDay } from '../payroll/pay-lines';
import { withCopies } from './locked-days';
import { MeService, type Headers, type Me } from './me.service';
import { listPeople, personOf, type Listed } from './people';
import { loadDays, type PersonDays } from './person-days';
import { attendanceOff, noTeam } from './punch-refusals';
import { countToday, placeOf } from './today';
import { barStarts, countOnTime, leavePart, onTimeBars, teamMarks, type TeamRange } from './team-today';
import type { TeamOnTimeDto, TeamTodayDto } from './team-today.dto';

/** People whose days are in memory at the same time, as in the reports. */
const AT_ONCE = 60;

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
        checkIn: day.checkIn, checkOut: day.checkOut, closedAt: day.closedAt, workFrom: day.workFrom, leave: leavePart(day.leave), marks: teamMarks(day.punches),
      })),
    };
  }

  /** Of the people who are in the team today, also for the days before. */
  async onTime(user: RequestUser, headers: Headers, range: TeamRange): Promise<TeamOnTimeDto> {
    const caller = await this.open(user, headers);
    const [people, from] = [await this.peopleOf(caller), barStarts(range, caller.today)[0]];
    let byDate = new Map<string, number>();
    for (let start = 0; start < people.length; start += AT_ONCE) {
      const daysOf = await this.load(caller, people.slice(start, start + AT_ONCE), from);
      for (const { days } of daysOf.values()) byDate = countOnTime(days, byDate);
    }
    return { range, bars: onTimeBars(range, caller.today, byDate) };
  }

  /** Whoever leads nobody gets empty lists. Without an employee record, as an Owner can be, there is no phone to look at. */
  private async open(user: RequestUser, headers: Headers): Promise<Caller> {
    const me = await this.me.find(user, headers);
    const companyId = requireCompanyId(user);
    if (!(await this.flags.isEnabled(companyId, 'hr-attendance'))) throw attendanceOff();
    const [now, timeZone] = [new Date(), await companyTimeZone(this.prisma, companyId)];
    const today = businessDate(now, timeZone);
    if (me && !(await this.isStillHere(me, today))) throw noTeam();
    return { companyId, userId: user.id, isOwner: user.role === RoleName.OWNER, now, timeZone, today };
  }

  /** As the start call says it. A login with other rights goes on after the last working day, but not with the team. */
  private async isStillHere({ companyId, employeeId }: Me, today: Date): Promise<boolean> {
    const employee = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { joiningDate: true, exitDate: true, status: true, isActive: true } });
    return employee !== null && workingPeriod(employee, today, null) !== null;
  }

  /** Who works here today, by name. */
  private async peopleOf({ companyId, userId, isOwner, today }: Caller): Promise<Listed[]> {
    const ids = isOwner ? undefined : (await this.prisma.employee.findMany({ where: { companyId, reportsTo: { userId } }, select: { id: true } })).map(({ id }) => id);
    return listPeople(this.prisma, companyId, { from: today, to: today, ids, shopDay: today });
  }

  /** Closed days as they were closed, as on every other page. */
  private async load({ companyId, now, timeZone, today }: Caller, people: Listed[], from: Date): Promise<Map<string, PersonDays>> {
    return withCopies(this.prisma, companyId, await loadDays(this.prisma, { companyId, employeeIds: people.map(({ id }) => id), from, to: today, now, timeZone }), from, today);
  }
}
