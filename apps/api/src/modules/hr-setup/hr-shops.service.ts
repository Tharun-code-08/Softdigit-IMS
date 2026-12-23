import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, HrCheckInRule, Prisma, type HrShopRules } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { changedFields, recordHrChange } from '../employees/hr-history';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { about, lockHrSetup } from './hr-setup-changes';
import type { HrShopDto, SaveHrShopDto } from './hr-shops.dto';
import { refused } from './refusals';

type Rules = Pick<SaveHrShopDto, 'latitude' | 'longitude' | 'radius' | 'outside' | 'noLocation' | 'attendanceFrom'>;

/** What a shop has until HR saves something. */
const START_VALUES: Rules = { latitude: null, longitude: null, radius: 100, outside: HrCheckInRule.FLAG, noLocation: HrCheckInRule.FLAG, attendanceFrom: null };
const RULES = ['latitude', 'longitude', 'radius', 'outside', 'noLocation', 'attendanceFrom'] as const satisfies (keyof Rules)[];
const SHOP = { id: true, shopName: true, hrRules: true } satisfies Prisma.ShopSelect;

/** Where each shop is for the check-in, how strict it is there, and from which day the shop has attendance. */
@Injectable()
export class HrShopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser): Promise<HrShopDto[]> {
    const shops = await this.prisma.shop.findMany({
      where: { companyId: requireCompanyId(user), isActive: true },
      orderBy: [{ shopName: 'asc' }, { id: 'asc' }],
      select: SHOP,
    });
    return shops.map(({ id, shopName, hrRules }) => ({ id, name: shopName, ...rulesOf(hrRules) }));
  }

  async save(user: RequestUser, shopId: string, dto: SaveHrShopDto): Promise<HrShopDto> {
    const companyId = requireCompanyId(user);
    assertLocation(dto);
    const { shop, changes } = await this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, 'shops');
      const shop = await tx.shop.findFirst({ where: { id: shopId, companyId, isActive: true }, select: SHOP });
      if (!shop) throw new NotFoundException('Shop not found.');
      const before = rulesOf(shop.hrRules);
      if (dto.attendanceFrom !== before.attendanceFrom) assertFirstDay(dto.attendanceFrom, await companyToday(tx, companyId));
      const changes = changedFields<Rules>(before, dto, RULES);
      if (changes.length) {
        const { latitude, longitude, radius, outside, noLocation } = dto;
        const row = { latitude, longitude, radius, outside, noLocation, attendanceFrom: dto.attendanceFrom ? parseDay(dto.attendanceFrom) : null };
        await tx.hrShopRules.upsert({ where: { shopId: shop.id }, create: { ...row, shopId: shop.id, companyId }, update: row });
        await recordHrChange(tx, user, { action: 'SHOP_RULES_CHANGED', changes: [about('shop', shop.shopName), ...changes] });
      }
      const hrRules = await tx.hrShopRules.findUnique({ where: { shopId: shop.id } });
      return { shop: { id: shop.id, name: shop.shopName, ...rulesOf(hrRules) }, changes };
    });
    if (changes.length) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_SHOP_RULES', entityId: shop.id, newValues: { name: shop.name, changes } });
    return shop;
  }
}

function rulesOf(row: HrShopRules | null): Rules {
  if (!row) return START_VALUES;
  return {
    latitude: row.latitude && row.latitude.toNumber(),
    longitude: row.longitude && row.longitude.toNumber(),
    radius: row.radius,
    outside: row.outside,
    noLocation: row.noLocation,
    attendanceFrom: row.attendanceFrom && formatDay(row.attendanceFrom),
  };
}

function assertLocation({ latitude, longitude }: SaveHrShopDto) {
  if (latitude === null && longitude !== null) throw refused('latitude', 'Fill in the latitude too, or leave both empty.');
  if (latitude !== null && longitude === null) throw refused('longitude', 'Fill in the longitude too, or leave both empty.');
  // Not IsNumber's own check: it fails on a number such as 1e-7.
  for (const [field, value] of Object.entries({ latitude, longitude })) {
    if (value !== null && Number(value.toFixed(7)) !== value) throw refused(field, `The ${field} can have at most 7 decimals.`);
  }
}

/** From the first day of last month, which is still open for pay, to one year ahead. */
function assertFirstDay(day: string | null, today: Date) {
  if (day === null) return;
  const [year, month] = [today.getUTCFullYear(), today.getUTCMonth()];
  const [first, last] = [new Date(Date.UTC(year, month - 1, 1)), new Date(Date.UTC(year + 1, month, today.getUTCDate()))];
  if (day < formatDay(first) || day > formatDay(last)) throw refused('attendanceFrom', `Choose a day from ${inWords(first)} to ${inWords(last)}.`);
}

/** 1 November 2026 */
const inWords = (day: Date) => day.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
