import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { period, refused } from '../hr-setup/refusals';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { parseDay } from '../payroll/pay-lines';
import type { ExportedDto, ListAttendanceDto, ListAttendanceMonthDto, PersonDto } from './attendance.dto';
import type { PersonFacts } from './attendance.loader';
import { askedOf } from './correction-requests';
import { seenOf } from './day-changes';
import { countDays, forgotCheckOut, isWaiting, monthDay, type MonthDay } from './day-counts';
import type { Day } from './day-result';
import { dayExtra, type DayExtra } from './extra-day';
import { openClock, type ExtraView } from './extra-days';
import { withCopies } from './locked-days';
import { loadExtra } from './extra.loader';
import type { AskedCorrectionDto } from './my-corrections.dto';
import { listPeople, openForHr, personOf, type Listed } from './people';
import { loadDays, monthOf, type AskedPeople, type PersonDays } from './person-days';
import { placeOf, type PlacedRow } from './today';

const MONTH_PAGE = 60;
/** A list of decisions or old requests can reach further back than the days on the pages. */
const MAX_EXPORTED_DAYS = 400;

export type DayRow = PersonDto & { day: Day; waiting: boolean };
export type MonthRow = PersonDto & { waiting: number; late: number; absent: number; days: MonthDay[] };
export type PersonDay = DayRow & { request: AskedCorrectionDto | null; forgottenThisMonth: number; canChange: boolean; isOwn: boolean; mayOpenPhotos: boolean; seen: string; extra: DayExtra | null };

/** What HR sees of everybody's attendance. */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** Everybody at once and not in pages, so that the page can count. */
  async ofDay(user: RequestUser, { date, shopId }: ListAttendanceDto): Promise<PlacedRow[]> {
    const { companyId, now, timeZone } = await this.open(user);
    const day = parseDay(date);
    const people = await listPeople(this.prisma, companyId, { from: day, to: day, shopId, shopDay: day });
    const daysOf = await this.shown({ companyId, employeeIds: people.map(({ id }) => id), from: day, to: day, now, timeZone });
    // Somebody can be deleted since the people were read.
    return people.flatMap((listed) => {
      const theirs = daysOf.get(listed.id);
      if (!theirs) return [];
      const [ofDay] = theirs.days;
      return [{ ...dayRow(listed, theirs.person, ofDay), place: placeOf(ofDay) }];
    });
  }

  async ofMonth(user: RequestUser, { month, shopId, employeeId, cursor, take: asked }: ListAttendanceMonthDto) {
    const { companyId, now, timeZone } = await this.open(user);
    const [from, to] = monthOf(parseDay(`${month}-01`));
    const today = businessDate(now, timeZone);
    const shopDay = to < today ? to : today;
    const take = clampTake(asked ?? MONTH_PAGE);
    const { items, meta } = buildMeta(await listPeople(this.prisma, companyId, { from, to, ids: employeeId ? [employeeId] : undefined, shopId, shopDay, cursor, take: take + 1 }), take);
    const daysOf = await this.shown({ companyId, employeeIds: items.map(({ id }) => id), from, to, now, timeZone });
    const data = items.flatMap((listed): MonthRow[] => {
      const theirs = daysOf.get(listed.id);
      if (!theirs) return [];
      const days = theirs.days.map(monthDay);
      return [{ ...personOf(listed, theirs.person, shopDay), ...countDays(days), days }];
    });
    return { data, meta };
  }

  async ofPerson(user: RequestUser, asked: string, date: string): Promise<PersonDay> {
    // As the database writes it: the days are found by it.
    const employeeId = asked.toLowerCase();
    const { companyId, office, now, timeZone } = await this.open(user);
    const [from, to] = monthOf(parseDay(date));
    const hasExtra = await this.hrOffice.has(companyId, 'hr-month-close');
    const [employee, request, found] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, name: true, employeeCode: true, designation: true, userId: true } }),
      this.prisma.hrCorrectionRequest.findFirst({ where: { companyId, employeeId, date: parseDay(date), status: 'WAITING' } }),
      this.daysOf(hasExtra, { companyId, employeeIds: [employeeId], from, to, now, timeZone }),
    ]);
    const theirs = found.get(employeeId)?.theirs;
    const view = found.get(employeeId)?.view;
    if (!employee || !theirs) throw new NotFoundException('Employee not found.');
    const day = theirs.days.find((one) => one.date === date)!;
    // What HR has seen is the day of now, and what they are shown is the closed one.
    const [shown] = (await withCopies(this.prisma, companyId, new Map([[employeeId, { ...theirs, days: [day] }]]), parseDay(date), parseDay(date))).get(employeeId)!.days;
    const isOpen = date >= (view?.clock ?? (await openClock(this.prisma, companyId, now, timeZone))).firstDay;
    return {
      ...dayRow(employee, theirs.person, shown),
      request: request && askedOf(request),
      forgottenThisMonth: theirs.days.filter((one) => one.date.startsWith(date.slice(0, 7)) && forgotCheckOut(one, { now, timeZone })).length,
      canChange: isOpen && !shown.locked && !office.isOwn(employee),
      isOwn: office.isTheirs(employee),
      mayOpenPhotos: holdsPermission(user.permissions ?? [], 'attendance:private'),
      seen: seenOf(theirs, day),
      extra: view ? dayExtra(view, date, office.isTheirs(employee)) : null,
    };
  }

  /** The days as they are shown: those of a closed month as they were then. */
  private async shown(asked: AskedPeople): Promise<Map<string, PersonDays>> {
    return withCopies(this.prisma, asked.companyId, await loadDays(this.prisma, asked), asked.from, asked.to);
  }

  /** With extra time the weeks at both ends are whole, so there can be more days than asked for. */
  private async daysOf(hasExtra: boolean, { now, timeZone, ...asked }: AskedPeople): Promise<Map<string, { theirs: PersonDays; view?: ExtraView }>> {
    if (hasExtra) return loadExtra(this.prisma, { ...asked, clock: await openClock(this.prisma, asked.companyId, now, timeZone) });
    return new Map([...(await loadDays(this.prisma, { ...asked, now, timeZone }))].map(([id, theirs]) => [id, { theirs }]));
  }

  /** The page makes the file itself, and says so here before it does. */
  async exported(user: RequestUser, dto: ExportedDto): Promise<{ ok: true }> {
    const { companyId } = await this.open(user);
    period(dto, MAX_EXPORTED_DAYS);
    const { from, to, shopId, people } = dto;
    if (shopId && shopId !== NO_SHOP && !(await this.prisma.shop.count({ where: { companyId, id: shopId } }))) throw refused('shopId', 'Choose a shop from the list, or "none".');
    await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'ATTENDANCE', newValues: { from, to, ...(shopId && { shopId }), people } });
    return { ok: true };
  }

  private open(user: RequestUser) {
    return openForHr(this.prisma, this.hrOffice, user);
  }
}

const dayRow = (listed: Listed, person: PersonFacts, day: Day): DayRow => ({ ...personOf(listed, person, parseDay(day.date)), day, waiting: isWaiting(day) });
