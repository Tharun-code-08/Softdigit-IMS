import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, HrHolidayKind, Prisma } from '@prisma/client';
import { lockPeople } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { changedFields, recordHrChange, type HrChange, type SetupAction } from '../employees/hr-history';
import { recountLeave } from '../hr-leave/leave-recount';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { HrHolidayDto, HrHolidayYearDto, SaveHrHolidayDto } from './hr-holidays.dto';
import { about, BEHIND_AN_IMPORT, lockHrSetup } from './hr-setup-changes';
import { assertOpen, shareMonths } from './month-lock';
import { refused, taken } from './refusals';

type Tx = Prisma.TransactionClient;
type ShopName = { id: string; shopName: string };
/** What the history compares, beside the shops. */
type Facts = Pick<HrHolidayDto, 'date' | 'name' | 'kind' | 'allShops'>;

/** The paid holidays of a year in Tamil Nadu. */
const ALLOWED = { national: 4, festival: 5 };
const WITH_SHOPS = { shops: { select: { shop: { select: { id: true, shopName: true } } }, orderBy: [{ shop: { shopName: 'asc' } }, { shopId: 'asc' }] } } satisfies Prisma.HrHolidayInclude;
type HolidayRow = Prisma.HrHolidayGetPayload<{ include: typeof WITH_SHOPS }>;

/** Paid holidays, for all shops or for some. One shop has at most one holiday on a day. */
@Injectable()
export class HrHolidaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async year(user: RequestUser, year: number): Promise<HrHolidayYearDto> {
    const companyId = requireCompanyId(user);
    const today = await companyToday(this.prisma, companyId);
    assertYear('year', year, today);
    const [shops, holidays] = await Promise.all([
      this.prisma.shop.findMany({ where: { companyId, isActive: true }, orderBy: [{ shopName: 'asc' }, { id: 'asc' }], select: { id: true, shopName: true } }),
      this.prisma.hrHoliday.findMany({
        where: { companyId, date: { gte: parseDay(`${year}-01-01`), lte: parseDay(`${year}-12-31`) } },
        orderBy: [{ date: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        include: WITH_SHOPS,
      }),
    ]);
    const countFor = (shopId: string, kind: HrHolidayKind) =>
      holidays.filter((holiday) => holiday.kind === kind && (holiday.allShops || holiday.shops.some(({ shop }) => shop.id === shopId))).length;
    return {
      year,
      allowed: ALLOWED,
      shops: shops.map(({ id, shopName }) => ({ id, name: shopName, national: countFor(id, HrHolidayKind.NATIONAL), festival: countFor(id, HrHolidayKind.FESTIVAL) })),
      holidays: holidays.map((holiday) => shown(holiday, today)),
    };
  }

  async add(user: RequestUser, dto: SaveHrHolidayDto): Promise<HrHolidayDto> {
    return this.change(user, dto.reason, async (tx, companyId, today) => {
      const shops = await this.check(tx, companyId, today, dto);
      assertReason([dto.date], dto.reason, today);
      const { id } = await tx.hrHoliday.create({ data: { ...rowOf(dto), companyId, shops: { create: shops.map((shop) => ({ shopId: shop.id, companyId })) } } });
      const { date, kind, allShops } = dto;
      const holiday = await this.get(tx, companyId, id);
      return { holiday, days: [holiday.date], action: 'HOLIDAY_ADDED', changes: [...changedFields<Facts>({}, { date, kind, allShops }, ['date', 'kind', 'allShops']), ...shopsChange([], shops)] };
    });
  }

  async update(user: RequestUser, id: string, dto: SaveHrHolidayDto): Promise<HrHolidayDto> {
    return this.change(user, dto.reason, async (tx, companyId, today) => {
      const before = await this.get(tx, companyId, id);
      const shops = await this.check(tx, companyId, today, dto, id);
      const { date, name, kind, allShops } = dto;
      const changes = [...changedFields<Facts>(factsOf(before), { date, name, kind, allShops }, ['name', 'date', 'kind', 'allShops']), ...shopsChange(shopsOf(before), shops)];
      if (!changes.length) return { holiday: before, days: [], action: 'HOLIDAY_CHANGED', changes };
      assertReason([formatDay(before.date), date], dto.reason, today);
      await tx.hrHolidayShop.deleteMany({ where: { companyId, holidayId: id } });
      await tx.hrHoliday.update({ where: { id }, data: { ...rowOf(dto), shops: { create: shops.map((shop) => ({ shopId: shop.id, companyId })) } } });
      return { holiday: await this.get(tx, companyId, id), days: [before.date, parseDay(date)], action: 'HOLIDAY_CHANGED', changes };
    });
  }

  async remove(user: RequestUser, id: string, reason?: string): Promise<{ ok: true }> {
    await this.change(user, reason, async (tx, companyId, today) => {
      const holiday = await this.get(tx, companyId, id);
      assertReason([formatDay(holiday.date)], reason, today);
      await tx.hrHoliday.delete({ where: { id } });
      return { holiday, days: [holiday.date], action: 'HOLIDAY_REMOVED', changes: [...changedFields<Facts>(factsOf(holiday), {}, ['date', 'kind', 'allShops']), ...shopsChange(shopsOf(holiday), [])] };
    });
    return { ok: true };
  }

  /** One change at a time, with its line in the history. No changes: no line. `days`: those that are another kind of day now. */
  private async change(
    user: RequestUser, reason: string | undefined,
    work: (tx: Tx, companyId: string, today: Date) => Promise<{ holiday: HolidayRow; days: Date[]; action: Extract<SetupAction, `HOLIDAY_${string}`>; changes: HrChange[] }>,
  ): Promise<HrHolidayDto> {
    const companyId = requireCompanyId(user);
    const { holiday, action, changes, today } = await this.prisma.$transaction(async (tx) => {
      await shareMonths(tx, companyId);
      await lockHrSetup(tx, companyId, 'holidays');
      // Before the holiday is written: only then it is certain who has leave.
      await lockPeople(tx, companyId);
      const today = await companyToday(tx, companyId);
      const done = await work(tx, companyId, today);
      // Somebody whose days were closed alone keeps them.
      await assertOpen(tx, companyId, 'EVERYBODY', done.days.map((day) => ({ from: day, to: day })));
      if (done.changes.length) await recordHrChange(tx, user, { action: done.action, changes: [about('holiday', done.holiday.name), ...done.changes], reason: reason || undefined });
      if (done.days.length) await recountLeave(tx, { companyId, days: done.days.map((day) => ({ from: day, to: day })), by: user.id });
      return { ...done, today };
    }, BEHIND_AN_IMPORT);
    if (changes.length) {
      const step = { HOLIDAY_ADDED: AuditAction.CREATE, HOLIDAY_CHANGED: AuditAction.UPDATE, HOLIDAY_REMOVED: AuditAction.DELETE }[action];
      await this.audit.logTenant(user, { action: step, entityType: 'HR_HOLIDAY', entityId: holiday.id, newValues: { event: action, name: holiday.name, changes }, reason: reason || undefined });
    }
    return shown(holiday, today);
  }

  private async get(tx: Tx, companyId: string, id: string): Promise<HolidayRow> {
    const holiday = await tx.hrHoliday.findFirst({ where: { id, companyId }, include: WITH_SHOPS });
    if (!holiday) throw new NotFoundException('Holiday not found.');
    return holiday;
  }

  /** The day, the shops, and that no shop gets a second holiday on that day. Answers the shops of the list, by name. */
  private async check(tx: Tx, companyId: string, today: Date, dto: SaveHrHolidayDto, id?: string): Promise<ShopName[]> {
    assertYear('date', Number(dto.date.slice(0, 4)), today);
    if (dto.allShops && dto.shopIds.length) throw refused('shopIds', 'Leave the list of shops empty when the holiday is for all shops.');
    if (!dto.allShops && !dto.shopIds.length) throw refused('shopIds', 'Choose at least one shop.');
    const shops = await tx.shop.findMany({
      // A shop that was archived after the holiday was saved may stay in its list.
      where: { companyId, id: { in: dto.shopIds }, OR: [{ isActive: true }, ...(id ? [{ hrHolidays: { some: { holidayId: id } } }] : [])] },
      orderBy: [{ shopName: 'asc' }, { id: 'asc' }],
      select: { id: true, shopName: true },
    });
    if (shops.length !== dto.shopIds.length) throw refused('shopIds', 'One of the shops was not found. Choose the shops again.');
    const other = await tx.hrHoliday.findFirst({
      where: {
        companyId, date: parseDay(dto.date),
        ...(id ? { id: { not: id } } : {}),
        ...(dto.allShops ? {} : { OR: [{ allShops: true }, { shops: { some: { shopId: { in: shops.map((shop) => shop.id) } } } }] }),
      },
      select: { name: true },
    });
    if (other) throw taken('date', `"${other.name}" is already a holiday on this day${dto.allShops ? '' : ' for a shop in your list'}.`);
    return shops;
  }
}

const rowOf = ({ date, name, kind, allShops }: SaveHrHolidayDto) => ({ date: parseDay(date), name, kind, allShops });
const factsOf = (holiday: HolidayRow): Facts => ({ date: formatDay(holiday.date), name: holiday.name, kind: holiday.kind, allShops: holiday.allShops });
const shopsOf = (holiday: HolidayRow): ShopName[] => holiday.shops.map(({ shop }) => shop);

/** Compared by id, because two shops can have one name; written as names, which outlive the shop. */
function shopsChange(before: ShopName[], after: ShopName[]): HrChange[] {
  const ids = (shops: ShopName[]) => shops.map((shop) => shop.id).sort().join();
  const names = (shops: ShopName[]) => shops.map((shop) => shop.shopName).join(', ') || null;
  return ids(before) === ids(after) ? [] : [{ field: 'shops', from: names(before), to: names(after) }];
}

const shown = (holiday: HolidayRow, today: Date): HrHolidayDto => ({
  id: holiday.id, ...factsOf(holiday), shops: shopsOf(holiday).map(({ id, shopName }) => ({ id, name: shopName })), past: holiday.date < today,
});

function assertYear(field: 'year' | 'date', year: number, today: Date) {
  const now = today.getUTCFullYear();
  if (year < now - 1 || year > now + 1) throw refused(field, `Only the years ${now - 1} to ${now + 1} can be chosen.`);
}

/** The paid days of the past change, so somebody must be able to read why. */
function assertReason(days: string[], reason: string | undefined, today: Date) {
  if (!reason && days.some((day) => day < formatDay(today))) throw refused('reason', 'Say why: this day is in the past, and the paid days change.');
}
