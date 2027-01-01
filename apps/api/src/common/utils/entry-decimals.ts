import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { companyIsGuestHouse } from '../business-template';

type Entry = { quantity?: number | null; rate?: number | null };

const tooLong = (value: number | null | undefined, places: number) => value != null && new Prisma.Decimal(value).decimalPlaces() > places;

/**
 * The Guest house template takes quantities and rates to four decimals (the DTOs allow that many). Every other company
 * keeps three for a quantity and two for a rate: more is refused, as it always was.
 */
export async function assertEntryDecimals(db: Parameters<typeof companyIsGuestHouse>[0], companyId: string | null | undefined, entries: Entry[]): Promise<void> {
  const quantity = entries.some((e) => tooLong(e.quantity, 3));
  if (!quantity && !entries.some((e) => tooLong(e.rate, 2))) return;
  if (await companyIsGuestHouse(db, companyId)) return;
  throw new BadRequestException(quantity ? 'A quantity can have at most 3 decimals' : 'A rate can have at most 2 decimals');
}
