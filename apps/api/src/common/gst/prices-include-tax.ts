import type { PrismaClient } from '@prisma/client';

/** Company setting: line prices include GST, as an MRP does ("true" / "false"). */
export const PRICES_INCLUDE_TAX_KEY = 'tax.pricesIncludeTax';

type SettingsReader = Pick<PrismaClient, 'companySetting'>;

/**
 * Whether new documents of this company take prices as GST-inclusive (MRP). On unless the
 * company has switched it off: the bill total is the price × quantity and the CGST/SGST
 * (or IGST) are worked back out of it.
 */
export async function companyPricesIncludeTax(prisma: SettingsReader, companyId: string | null | undefined): Promise<boolean> {
  if (!companyId) return true;
  const row = await prisma.companySetting.findUnique({
    where: { companyId_key: { companyId, key: PRICES_INCLUDE_TAX_KEY } },
    select: { value: true },
  });
  return row ? row.value.trim().toLowerCase() !== 'false' : true;
}
