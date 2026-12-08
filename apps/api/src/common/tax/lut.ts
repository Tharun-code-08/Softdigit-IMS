import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { financialYearOf } from '../utils/gst-invoice-type';
import { isValidGstin } from '../utils/gstin';

type Db = PrismaService | Prisma.TransactionClient;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The GSTIN a shop sells under (its GST registration's, else the GSTIN on the shop), and its company. */
export async function shopGstin(db: Db, shopId: string): Promise<{ gstin: string | null; companyId: string | null }> {
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { companyId: true, taxId: true, gstRegistration: { select: { gstin: true } } } });
  const own = (shop?.gstRegistration?.gstin ?? shop?.taxId ?? '').trim().toUpperCase();
  return { gstin: isValidGstin(own) ? own : null, companyId: shop?.companyId ?? null };
}

/**
 * The letter of undertaking a shop's zero-rated supply on a date is made under (slice 9.3): its GSTIN's LUT that
 * covers the date. Refused, saying what to do, when there is none.
 */
export async function lutFor(db: Db, shopId: string, date: Date): Promise<{ id: string; referenceNumber: string }> {
  const { gstin, companyId } = await shopGstin(db, shopId);
  if (!gstin || !companyId) throw new BadRequestException('An export or SEZ supply under a letter of undertaking needs the shop to have a GSTIN');
  // Under a share lock, held to the end of the invoice's transaction: a LUT being narrowed meanwhile is waited for, and
  // its dates are checked again as they then are.
  const day = iso(date);
  const [lut] = await db.$queryRaw<{ id: string; referenceNumber: string }[]>`
    SELECT id, reference_number AS "referenceNumber" FROM gst_luts
    WHERE company_id = ${companyId}::uuid AND gstin = ${gstin} AND valid_from <= ${day}::date AND valid_to >= ${day}::date
    FOR SHARE`;
  if (!lut) {
    throw new BadRequestException(`${gstin} has no letter of undertaking covering ${iso(date)} (financial year ${financialYearOf(date)}): record it under GST setup, or supply on payment of IGST`);
  }
  return lut;
}
