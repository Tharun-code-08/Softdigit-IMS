import { Prisma } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { isShopScopedRole, shopIdsForUser } from './shop-scope';

const LONGEST = 100;
/** Fewer digits than this are found in far too many numbers. */
const FEWEST_DIGITS = 4;
/** An Indian mobile number without its country code or leading zero. */
const MOBILE_DIGITS = 10;
/** People found by one number at most: somebody who still has more types the next digit. */
const MOST_PEOPLE = 1000;

type RawDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** What to look for, from a query read by name; undefined for none. */
export function searchTerm(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim().slice(0, LONGEST) || undefined : undefined;
}

/**
 * The digits of a search text that can only be a phone number or a part of one: four or more, and nothing but the
 * signs people write between them. Null for any other text. A country code or a leading zero in front of ten digits is
 * left out, as the number may be kept without it.
 */
export function phoneDigits(search: string | undefined): string | null {
  const text = search?.trim() ?? '';
  if (!/^[0-9\s+()-]+$/.test(text)) return null;
  const digits = text.replace(/[^0-9]/g, '');
  if (digits.length < FEWEST_DIGITS) return null;
  return digits.slice(-MOBILE_DIGITS);
}

const holdsDigits = (column: Prisma.Sql, digits: string) => Prisma.sql`regexp_replace(${column}, '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`;

/** The customers whose phone number holds these digits, however it was typed, in the shops this person may see. */
export async function customersByPhone(db: RawDb, user: RequestUser, search: string | undefined): Promise<string[]> {
  const digits = phoneDigits(search);
  if (!digits || !user.companyId) return [];
  const shops = isShopScopedRole(user.role) ? Prisma.sql`AND c.shop_id = ANY(${shopIdsForUser(user) ?? []}::uuid[])` : Prisma.empty;
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT c.id::text AS id
    FROM customers c
    JOIN shops s ON s.id = c.shop_id
    WHERE s.company_id = ${user.companyId}::uuid ${shops} AND ${holdsDigits(Prisma.sql`c.phone`, digits)}
    ORDER BY c.id
    LIMIT ${MOST_PEOPLE}`);
  return rows.map((row) => row.id);
}

/** The company's suppliers whose phone number holds these digits, however it was typed. */
export async function suppliersByPhone(db: RawDb, user: RequestUser, search: string | undefined): Promise<string[]> {
  const digits = phoneDigits(search);
  if (!digits || !user.companyId) return [];
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT s.id::text AS id
    FROM suppliers s
    WHERE s.company_id = ${user.companyId}::uuid AND s.deleted_at IS NULL AND ${holdsDigits(Prisma.sql`s.phone`, digits)}
    ORDER BY s.id
    LIMIT ${MOST_PEOPLE}`);
  return rows.map((row) => row.id);
}
