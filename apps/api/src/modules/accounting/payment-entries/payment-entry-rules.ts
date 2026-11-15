import { BadRequestException } from '@nestjs/common';
import { GlPartyType, PaymentAllocationDocType, PaymentEntryType, Prisma } from '@prisma/client';
import type { VoucherLine } from '../posting/document-voucher.service';

/** Pure rules for payment entries: who the party is, what posts, and what an allocation may do. */

export const partyTypeFor = (paymentType: PaymentEntryType): GlPartyType =>
  paymentType === PaymentEntryType.RECEIVE ? GlPartyType.CUSTOMER : GlPartyType.SUPPLIER;

export const documentTypeFor = (paymentType: PaymentEntryType): PaymentAllocationDocType =>
  paymentType === PaymentEntryType.RECEIVE ? PaymentAllocationDocType.INVOICE : PaymentAllocationDocType.SUPPLIER_BILL;

/**
 * The entry's voucher. Received: Dr Cash/Bank / Cr Debtors (the customer).
 * Paid: Dr Creditors (the supplier) / Cr Cash/Bank. The whole amount posts at
 * once; allocating it to invoices or bills later moves nothing in the ledger.
 * TDS on an advance: the supplier is still credited with the whole amount, the
 * bank pays out the rest, and TDS Payable (the section's account, else the
 * default) takes the TDS for the government.
 */
export function entryLines(entry: {
  paymentType: PaymentEntryType;
  accountId: string;
  shopId: string;
  partyId: string;
  amount: Prisma.Decimal;
  tdsAmount?: Prisma.Decimal.Value;
  tdsAccountId?: string | null;
}): VoucherLine[] {
  const amount = new Prisma.Decimal(entry.amount);
  if (entry.paymentType === PaymentEntryType.RECEIVE) {
    return [
      { accountId: entry.accountId, shopId: entry.shopId, amount },
      { key: 'debtors', shopId: entry.shopId, amount: amount.neg(), partyType: GlPartyType.CUSTOMER, partyId: entry.partyId },
    ];
  }
  const tds = new Prisma.Decimal(entry.tdsAmount ?? 0);
  const tdsLine: VoucherLine = entry.tdsAccountId
    ? { accountId: entry.tdsAccountId, shopId: entry.shopId, amount: tds.neg() }
    : { key: 'tds_payable', shopId: entry.shopId, amount: tds.neg() };
  return [
    { key: 'creditors', shopId: entry.shopId, amount, partyType: GlPartyType.SUPPLIER, partyId: entry.partyId },
    { accountId: entry.accountId, shopId: entry.shopId, amount: amount.sub(tds).neg() },
    ...(tds.gt(0) ? [tdsLine] : []),
  ];
}

export type AllocationRequest = { documentType: PaymentAllocationDocType; documentId: string; amount: number | string | Prisma.Decimal };

/**
 * Checks a batch of allocations against what is left of the entry: each for
 * the entry's kind of document, positive, each document once, and together no
 * more than is unallocated. Returns them with Decimal amounts.
 */
export function checkAllocations(
  paymentType: PaymentEntryType,
  unallocated: Prisma.Decimal,
  requests: AllocationRequest[],
): { documentType: PaymentAllocationDocType; documentId: string; amount: Prisma.Decimal }[] {
  const expected = documentTypeFor(paymentType);
  const seen = new Set<string>();
  let total = new Prisma.Decimal(0);
  const out = requests.map((r, i) => {
    if (r.documentType !== expected) {
      throw new BadRequestException(`Allocation ${i + 1}: money ${paymentType === PaymentEntryType.RECEIVE ? 'received' : 'paid'} is allocated to ${expected === 'INVOICE' ? 'invoices' : 'supplier bills'}`);
    }
    const amount = new Prisma.Decimal(r.amount).toDecimalPlaces(2);
    if (amount.lte(0)) throw new BadRequestException(`Allocation ${i + 1}: the amount must be more than zero`);
    if (seen.has(r.documentId)) throw new BadRequestException(`Allocation ${i + 1}: the same document is listed twice`);
    seen.add(r.documentId);
    total = total.add(amount);
    return { documentType: r.documentType, documentId: r.documentId, amount };
  });
  if (total.gt(unallocated)) {
    throw new BadRequestException(`Allocations total ${total.toFixed(2)}, more than the ${unallocated.toFixed(2)} left to allocate`);
  }
  return out;
}

/** An invoice's or bill's status once `settled` (payments plus credits) of `total` is settled. */
export function settlementStatus(total: Prisma.Decimal.Value, settled: Prisma.Decimal.Value): 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' {
  const s = new Prisma.Decimal(settled);
  if (s.lte(0)) return 'ISSUED';
  return s.gte(total) ? 'PAID' : 'PARTIALLY_PAID';
}
