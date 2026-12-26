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
import { MeService, type Headers } from './me.service';
import { listPeople, personOf, type Listed } from './people';
import { loadDays, type PersonDays } from './person-days';
import { attendanceOff, notInTeam } from './punch-refusals';
import { memberDays, monthAsked } from './team-member';
import type { TeamMemberDto } from './team-member.dto';
import { memberLeave, memberPermission } from './team-member.loader';
import { countToday, placeOf } from './today';
import { barStarts, countOnTime, onTimeBars, teamLine, type TeamRange } from './team-today';
import type { TeamOnTimeDto, TeamTodayDto } from './team-today.dto';

/** People whose days are in memory at the same time, as in the reports. */
const AT_ONCE = 60;

type Caller = { companyId: string; userId: string; isOwner: boolean; now: Date; timeZone: string; today: Date };

/** What a manager sees of their team in the HR app: the people who report to them, and an Owner everybody. The days are those of the attendance page. */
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
      people: rows.map((row) => teamLine(row, row.day)),
    };
  }

  /** One of the people of `today`, with a month of their days. Whoever is not among them gets one answer, whether they exist or not. */
  async member(user: RequestUser, headers: Headers, id: string, month?: string): Promise<TeamMemberDto> {
    const caller = await this.open(user, headers);
    const { now, today } = caller;
    const [first, last] = monthAsked(month, today);
    const people = await this.peopleOf(caller, id);
    const theirs = (await this.load(caller, people, first, last)).get(id);
    if (!theirs) throw notInTeam();
    const ofToday = last >= today ? theirs : (await this.load(caller, people, today)).get(id);
    const day = ofToday?.days.find(({ date }) => date === formatDay(today));
    // Deleted since.
    if (!day) throw notInTeam();
    const who = personOf(people[0], theirs.person, today);
    const [leave, permission] = await this.requestsOf(caller, id);
    return {
      date: formatDay(today), serverTime: now.toISOString(),
      person: { employeeId: who.employeeId, name: who.name, designation: who.designation, shop: who.shop?.name ?? null },
      today: teamLine(who, day), month: formatDay(first).slice(0, 7), days: memberDays(theirs.days, theirs.person.person), leave, permission,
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
    await this.me.find(user, headers);
    const companyId = requireCompanyId(user);
    if (!(await this.flags.isEnabled(companyId, 'hr-attendance'))) throw attendanceOff();
    const [now, timeZone] = [new Date(), await companyTimeZone(this.prisma, companyId)];
    return { companyId, userId: user.id, isOwner: user.role === RoleName.OWNER, now, timeZone, today: businessDate(now, timeZone) };
  }

  /** Who works here today, by name. `only`: this one, if they are among them. */
  private async peopleOf(caller: Caller, only?: string): Promise<Listed[]> {
    const { companyId, isOwner, today } = caller;
    const ids = isOwner ? (only === undefined ? undefined : [only]) : await this.idsLedBy(caller, only);
    return listPeople(this.prisma, companyId, { from: today, to: today, ids, shopDay: today });
  }

  /** Nobody, once the last working day of the caller is over. The server closes staff logins then, but not one with another role. */
  private async idsLedBy({ companyId, userId, today }: Caller, only?: string): Promise<string[]> {
    const led = await this.prisma.employee.findMany({
      where: { companyId, id: only, reportsTo: { userId } },
      select: { id: true, reportsTo: { select: { joiningDate: true, exitDate: true, status: true, isActive: true } } },
    });
    return led.filter(({ reportsTo }) => workingPeriod(reportsTo!, today, null)).map(({ id }) => id);
  }

  /** Leave and permission, each null while it is switched off. Permission needs leave, as on the first page of the app. */
  private async requestsOf(caller: Caller, id: string): Promise<[TeamMemberDto['leave'], TeamMemberDto['permission']]> {
    if (!(await this.flags.isEnabled(caller.companyId, 'hr-leave'))) return [null, null];
    const hasPermission = await this.flags.isEnabled(caller.companyId, 'hr-permission');
    return Promise.all([memberLeave(this.prisma, caller, id), hasPermission ? memberPermission(this.prisma, caller, id) : null]);
  }

  /** Closed days as they were closed, as on every other page. */
  private async load({ companyId, now, timeZone, today }: Caller, people: Listed[], from: Date, to = today): Promise<Map<string, PersonDays>> {
    return withCopies(this.prisma, companyId, await loadDays(this.prisma, { companyId, employeeIds: people.map(({ id }) => id), from, to, now, timeZone }), from, to);
  }
}
