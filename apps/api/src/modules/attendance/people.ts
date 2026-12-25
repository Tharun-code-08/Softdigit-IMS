import { Prisma } from '@prisma/client';
import type { HrOffice, HrRules } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import type { PrismaService } from '../../prisma/prisma.service';
import { period, refused } from '../hr-setup/refusals';
import { shopOn } from '../hr-setup/roster-day';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { workingDays } from '../hr-setup/roster.loader';
import { formatDay } from '../payroll/pay-lines';
import type { PersonDto } from './attendance.dto';
import type { PersonFacts } from './attendance.loader';

/** The people of the pages of HR about attendance, and who may open these pages. */

export type Listed = { id: string; name: string; employeeCode: string; designation: string | null; userId: string | null };
/** Everybody who works here on at least one of the days. Without days: of any time, all or only the people with these ids. */
type Who = { from: Date; to: Date } | { ids?: string[] };
type Page = Who & { shopId?: string; /** The day on which it is the home shop. */ shopDay: Date; cursor?: string; take?: number };

/** For reading too: the plan shows attendance to nobody else. */
export async function openForHr(prisma: PrismaService, hrOffice: HrOffice, user: RequestUser): Promise<{ companyId: string; office: HrRules; now: Date; timeZone: string }> {
  const companyId = requireCompanyId(user);
  const office = await hrOffice.rulesFor(user);
  office.assertMayChangePeople();
  return { companyId, office, now: new Date(), timeZone: await companyTimeZone(prisma, companyId) };
}

/** By name. */
export function listPeople(db: Pick<Prisma.TransactionClient, '$queryRaw'>, companyId: string, { shopId, shopDay, cursor, take, ...who }: Page): Promise<Listed[]> {
  const shop = shopId === NO_SHOP ? null : shopId;
  // The same as shopOn in roster-day.ts, and as loadRoster for somebody without any line.
  const ofShop = Prisma.sql`AND (CASE WHEN EXISTS (SELECT 1 FROM hr_home_shops h WHERE h.employee_id = e.id)
    THEN (
      SELECT h.shop_id FROM hr_home_shops h WHERE h.employee_id = e.id AND (h.valid_from IS NULL OR h.valid_from <= ${formatDay(shopDay)}::date)
      ORDER BY h.valid_from DESC NULLS LAST LIMIT 1
    )
    ELSE e.shop_id END) IS NOT DISTINCT FROM ${shop}::uuid`;
  return db.$queryRaw<Listed[]>`
    SELECT e.id, e.name, e.employee_code AS "employeeCode", e.designation, e.user_id AS "userId"
    FROM employees e ${'from' in who ? workingDays(who.from, who.to) : Prisma.empty}
    WHERE e.company_id = ${companyId}::uuid
      ${'ids' in who && who.ids ? Prisma.sql`AND e.id = ANY(${who.ids}::uuid[])` : Prisma.empty}
      ${shopId === undefined ? Prisma.empty : ofShop}
      ${cursor ? Prisma.sql`AND (e.name, e.id) > (SELECT c.name, c.id FROM employees c WHERE c.id = ${cursor}::uuid AND c.company_id = ${companyId}::uuid)` : Prisma.empty}
    ORDER BY e.name, e.id ${take ? Prisma.sql`LIMIT ${take}` : Prisma.empty}`;
}

/** With the home shop of the day. */
export function personOf({ id, name, employeeCode, designation }: Listed, { person, shops }: PersonFacts, day: Date): PersonDto {
  const shop = shops.find((one) => one.id === shopOn(person, day));
  return { employeeId: id, name, employeeCode, designation, shop: shop ? { id: shop.id, name: shop.name } : null };
}

/** A quarter of a year. */
const MAX_REPORT_DAYS = 92;

/** The first and the last day of a report. The days after today are left out. */
export function reportDays(asked: { from: string; to: string }, today: Date): [Date, Date] {
  const [first, last] = period(asked, MAX_REPORT_DAYS);
  if (first > today) throw refused('from', 'Choose a day up to today.');
  return [first, last < today ? last : today];
}

/** The shop a report is about; null for all shops. */
export async function shopName(db: Pick<Prisma.TransactionClient, 'shop'>, companyId: string, shopId: string | undefined): Promise<string | null> {
  if (!shopId) return null;
  if (shopId === NO_SHOP) return 'No shop';
  const shop = await db.shop.findFirst({ where: { companyId, id: shopId }, select: { shopName: true } });
  if (!shop) throw refused('shopId', 'Choose a shop from the list, or "none".');
  return shop.shopName;
}

export const companyName = async (db: Pick<Prisma.TransactionClient, 'company'>, companyId: string): Promise<string> =>
  (await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true } })).companyName;
