import { AccountingBooksStatus, type ModeOfPaymentType } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * The books' modes of payment for the simple receipt and supplier-payment screens (apps plan S15).
 * A payment's method is a mode's name, and posting moves the money through that mode's account
 * (DocumentVoucherService matches the name, case-insensitive). Only modes that posting would use
 * are listed: active, with an active, unfrozen, non-group account. Empty until the books are active,
 * when the method stays free text.
 */
export type PaymentMode = { id: string; name: string; type: ModeOfPaymentType; account: { code: string; name: string } };

export async function listPaymentModes(prisma: Pick<PrismaService, 'accountingSettings' | 'modeOfPayment'>, companyId: string | null | undefined): Promise<PaymentMode[]> {
  if (!companyId) return [];
  const settings = await prisma.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
  if (settings?.status !== AccountingBooksStatus.ACTIVE) return [];
  const modes = await prisma.modeOfPayment.findMany({
    where: { companyId, isActive: true, account: { isActive: true, isFrozen: false, isGroup: false } },
    select: { id: true, name: true, type: true, account: { select: { code: true, name: true } } },
    orderBy: [{ type: 'asc' }, { name: 'asc' }],
  });
  return modes.flatMap((m) => (m.account ? [{ id: m.id, name: m.name, type: m.type, account: m.account }] : []));
}
