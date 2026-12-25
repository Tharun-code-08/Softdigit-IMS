import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { HrOffice, type HrRules } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { firstOpenDay, period, refused } from '../hr-setup/refusals';
import { shopOn } from '../hr-setup/roster-day';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { workingDays } from '../hr-setup/roster.loader';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { ExportedDto, ListAttendanceDto, ListAttendanceMonthDto, PersonDto } from './attendance.dto';
import type { PersonFacts } from './attendance.loader';
import { seenOf } from './day-changes';
import { countDays, forgotCheckOut, isWaiting, monthDay, type MonthDay } from './day-counts';
import type { Day } from './day-result';
import { loadDays, monthOf } from './person-days';
import { placeOf, type PlacedRow } from './today';

const MONTH_PAGE = 60;
const MAX_EXPORTED_DAYS = 62;

export type DayRow = PersonDto & { day: Day; waiting: boolean };
export type MonthRow = PersonDto & { waiting: number; late: number; absent: number; days: MonthDay[] };
export type PersonDay = DayRow & { forgottenThisMonth: number; canChange: boolean; mayOpenPhotos: boolean; seen: string };

type Listed = { id: string; name: string; employeeCode: string; designation: string | null };
type Page = { from: Date; to: Date; shopId?: string; /** The day on which it is the home shop. */ shopDay: Date; cursor?: string; take?: number };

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
    const people = await this.people(companyId, { from: day, to: day, shopId, shopDay: day });
    const daysOf = await loadDays(this.prisma, { companyId, employeeIds: people.map(({ id }) => id), from: day, to: day, now, timeZone });
    // Somebody can be deleted since the people were read.
    return people.flatMap((listed) => {
      const theirs = daysOf.get(listed.id);
      if (!theirs) return [];
      const [ofDay] = theirs.days;
      return [{ ...dayRow(listed, theirs.person, ofDay), place: placeOf(ofDay) }];
    });
  }

  async ofMonth(user: RequestUser, { month, shopId, cursor, take: asked }: ListAttendanceMonthDto) {
    const { companyId, now, timeZone } = await this.open(user);
    const [from, to] = monthOf(parseDay(`${month}-01`));
    const today = businessDate(now, timeZone);
    const shopDay = to < today ? to : today;
    const take = clampTake(asked ?? MONTH_PAGE);
    const { items, meta } = buildMeta(await this.people(companyId, { from, to, shopId, shopDay, cursor, take: take + 1 }), take);
    const daysOf = await loadDays(this.prisma, { companyId, employeeIds: items.map(({ id }) => id), from, to, now, timeZone });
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
    const [employee, daysOf] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, name: true, employeeCode: true, designation: true, userId: true } }),
      loadDays(this.prisma, { companyId, employeeIds: [employeeId], from, to, now, timeZone }),
    ]);
    const theirs = daysOf.get(employeeId);
    if (!employee || !theirs) throw new NotFoundException('Employee not found.');
    const day = theirs.days.find((one) => one.date === date)!;
    const isOpen = parseDay(date) >= firstOpenDay(businessDate(now, timeZone));
    return {
      ...dayRow(employee, theirs.person, day),
      forgottenThisMonth: theirs.days.filter((one) => forgotCheckOut(one, { now, timeZone })).length,
      canChange: isOpen && !office.isOwn(employee),
      mayOpenPhotos: holdsPermission(user.permissions ?? [], 'attendance:private'),
      seen: seenOf(theirs, day),
    };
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

  private async open(user: RequestUser): Promise<{ companyId: string; office: HrRules; now: Date; timeZone: string }> {
    const companyId = requireCompanyId(user);
    const office = await this.hrOffice.rulesFor(user);
    // For reading too: the plan shows attendance to nobody else.
    office.assertMayChangePeople();
    return { companyId, office, now: new Date(), timeZone: await companyTimeZone(this.prisma, companyId) };
  }

  /** The people who work here on at least one of the days, by name. */
  private people(companyId: string, { from, to, shopId, shopDay, cursor, take }: Page): Promise<Listed[]> {
    const shop = shopId === NO_SHOP ? null : shopId;
    // The same as shopOn in roster-day.ts, and as loadRoster for somebody without any line.
    const ofShop = Prisma.sql`AND (CASE WHEN EXISTS (SELECT 1 FROM hr_home_shops h WHERE h.employee_id = e.id)
      THEN (
        SELECT h.shop_id FROM hr_home_shops h WHERE h.employee_id = e.id AND (h.valid_from IS NULL OR h.valid_from <= ${formatDay(shopDay)}::date)
        ORDER BY h.valid_from DESC NULLS LAST LIMIT 1
      )
      ELSE e.shop_id END) IS NOT DISTINCT FROM ${shop}::uuid`;
    return this.prisma.$queryRaw<Listed[]>`
      SELECT e.id, e.name, e.employee_code AS "employeeCode", e.designation
      FROM employees e ${workingDays(from, to)}
      WHERE e.company_id = ${companyId}::uuid
        ${shopId === undefined ? Prisma.empty : ofShop}
        ${cursor ? Prisma.sql`AND (e.name, e.id) > (SELECT c.name, c.id FROM employees c WHERE c.id = ${cursor}::uuid AND c.company_id = ${companyId}::uuid)` : Prisma.empty}
      ORDER BY e.name, e.id ${take ? Prisma.sql`LIMIT ${take}` : Prisma.empty}`;
  }
}

function personOf({ id, name, employeeCode, designation }: Listed, { person, shops }: PersonFacts, day: Date): PersonDto {
  const shop = shops.find((one) => one.id === shopOn(person, day));
  return { employeeId: id, name, employeeCode, designation, shop: shop ? { id: shop.id, name: shop.name } : null };
}

const dayRow = (listed: Listed, person: PersonFacts, day: Day): DayRow => ({ ...personOf(listed, person, parseDay(day.date)), day, waiting: isWaiting(day) });
