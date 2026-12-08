import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentEntryStatus, PaymentEntryType, Prisma, SupplierBillStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { computeTds, supplierPan } from './tds';

/**
 * TDS on supplier bills and advances: what a document deducts, and what stops one being voided or cancelled.
 * Supplier bills and payment entries call these while they save, whatever the GST & TDS switch says, so they
 * live here and not in the Compliance module (which holds the TDS masters, reports, challans and returns).
 */

const ZERO = new Prisma.Decimal(0);

/** The fiscal year a date falls in: the company's, else April to March. */
async function fiscalYearRange(tx: Prisma.TransactionClient, companyId: string, date: Date): Promise<{ start: Date; end: Date }> {
  const year = await tx.fiscalYear.findFirst({ where: { companyId, startDate: { lte: date }, endDate: { gte: date } }, select: { startDate: true, endDate: true } });
  if (year) return { start: year.startDate, end: year.endDate };
  const startYear = date.getUTCMonth() >= 3 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  return { start: new Date(Date.UTC(startYear, 3, 1)), end: new Date(Date.UTC(startYear + 1, 2, 31)) };
}

export type BillTds = {
  sectionId: string;
  sectionCode: string;
  certificateId: string | null;
  base: Prisma.Decimal;
  /** Of the base, what was already taxed when paid in advance (a bill's only; not taxed again). */
  advanceBase: Prisma.Decimal;
  rate: Prisma.Decimal;
  amount: Prisma.Decimal;
  /** The TDS Payable account the section posts to (else the default one). */
  accountId: string | null;
  note: string;
};

type TdsSupplier = { id: string; vatNumber?: string | null; taxId?: string | null; tdsSectionId?: string | null };

/**
 * What a supplier's documents under a section add up to: live bills (their bases, the parts of those taxed on advances,
 * and their TDS) and posted advances (their bases and TDS), between two dates if given. `excludeEntryId` leaves out an
 * advance being worked out itself.
 */
async function sectionTotals(
  tx: Prisma.TransactionClient,
  args: { supplierId: string; sectionId: string; from?: Date; to?: Date; excludeEntryId?: string },
) {
  const [bills, advances] = await Promise.all([
    tx.supplierBillHeader.aggregate({
      where: { supplierId: args.supplierId, tdsSectionId: args.sectionId, status: { not: SupplierBillStatus.VOID }, ...(args.from ? { billDate: { gte: args.from, lte: args.to } } : {}) },
      _sum: { tdsBase: true, tdsAdvanceBase: true, tdsAmount: true },
    }),
    tx.paymentEntry.aggregate({
      where: {
        partyId: args.supplierId,
        paymentType: PaymentEntryType.PAY,
        tdsSectionId: args.sectionId,
        status: PaymentEntryStatus.SUBMITTED,
        ...(args.excludeEntryId ? { id: { not: args.excludeEntryId } } : {}),
        ...(args.from ? { postingDate: { gte: args.from, lte: args.to } } : {}),
      },
      _sum: { tdsBase: true, tdsAmount: true },
    }),
  ]);
  return {
    billBase: bills._sum.tdsBase ?? ZERO,
    billAdvanceBase: bills._sum.tdsAdvanceBase ?? ZERO,
    billTds: bills._sum.tdsAmount ?? ZERO,
    advanceBase: advances._sum.tdsBase ?? ZERO,
    advanceTds: advances._sum.tdsAmount ?? ZERO,
  };
}

/**
 * TDS on a supplier's bill or advance under a section: the one asked for (else the supplier's), on the document's
 * value before GST. The supplier's live bills and posted advances under the section this fiscal year count towards
 * the thresholds (each amount once), and a lower deduction certificate valid on the date applies within what is left
 * of its limit. A bill does not tax again what was taxed when paid in advance: the advances' bases not yet set against
 * earlier bills, up to the bill's base. None when no section applies. One supplier's documents are worked out one at
 * a time, so two at once cannot both miss a threshold.
 */
async function documentTds(
  tx: Prisma.TransactionClient,
  args: {
    kind: 'bill' | 'advance';
    companyId: string;
    supplier: TdsSupplier;
    sectionId?: string | null;
    /** The section was asked for on this request (a switched-off one is refused, not skipped). */
    explicit: boolean;
    skip?: boolean;
    date: Date;
    base: Prisma.Decimal;
    excludeEntryId?: string;
  },
): Promise<BillTds | null> {
  if (args.skip) return null;
  const sectionId = args.sectionId ?? args.supplier.tdsSectionId;
  if (!sectionId) return null;
  const section = await tx.tdsSection.findFirst({ where: { id: sectionId, companyId: args.companyId } });
  if (!section) throw new BadRequestException('TDS section not found');
  if (!section.isActive) {
    if (args.explicit) throw new BadRequestException(`TDS section ${section.code} is switched off`);
    return null;
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tds:' + args.supplier.id}::text))`;

  const year = await fiscalYearRange(tx, args.companyId, args.date);
  const inYear = await sectionTotals(tx, { supplierId: args.supplier.id, sectionId: section.id, from: year.start, to: year.end, excludeEntryId: args.excludeEntryId });
  let advanceBase = ZERO;
  if (args.kind === 'bill') {
    const all = await sectionTotals(tx, { supplierId: args.supplier.id, sectionId: section.id });
    advanceBase = Prisma.Decimal.min(args.base, Prisma.Decimal.max(ZERO, all.advanceBase.sub(all.billAdvanceBase)));
  }
  const certificate = await tx.lowerDeductionCertificate.findFirst({
    where: { companyId: args.companyId, supplierId: args.supplier.id, sectionId: section.id, validFrom: { lte: args.date }, validTo: { gte: args.date } },
    orderBy: { validFrom: 'desc' },
  });
  let remaining = ZERO;
  if (certificate) remaining = Prisma.Decimal.max(ZERO, certificate.limitAmount.sub(await certificateUsed(tx, certificate.id, args.excludeEntryId)));
  const result = computeTds(section, {
    pan: supplierPan(args.supplier),
    base: args.base,
    taxedBefore: advanceBase,
    priorBase: inYear.billBase.sub(inYear.billAdvanceBase).add(inYear.advanceBase),
    priorTds: inYear.billTds.add(inYear.advanceTds),
    certificate: certificate ? { rate: certificate.rate, remaining } : null,
  });
  return {
    sectionId: section.id,
    sectionCode: section.code,
    certificateId: result.certificateUsed && certificate ? certificate.id : null,
    base: args.base,
    advanceBase,
    rate: result.rate,
    amount: result.amount,
    accountId: section.accountId,
    note: result.note,
  };
}

/** How much of a certificate's limit is used: the bases it taxed on live bills (less what advances taxed) and posted advances. */
async function certificateUsed(tx: Prisma.TransactionClient | PrismaService, certificateId: string, excludeEntryId?: string): Promise<Prisma.Decimal> {
  const [bills, advances] = await Promise.all([
    tx.supplierBillHeader.aggregate({ where: { tdsCertificateId: certificateId, status: { not: SupplierBillStatus.VOID } }, _sum: { tdsBase: true, tdsAdvanceBase: true } }),
    tx.paymentEntry.aggregate({
      where: { tdsCertificateId: certificateId, status: PaymentEntryStatus.SUBMITTED, ...(excludeEntryId ? { id: { not: excludeEntryId } } : {}) },
      _sum: { tdsBase: true },
    }),
  ]);
  return (bills._sum.tdsBase ?? ZERO).sub(bills._sum.tdsAdvanceBase ?? ZERO).add(advances._sum.tdsBase ?? ZERO);
}

/**
 * The TDS a supplier bill deducts (see documentTds): on its value before GST, less what was already taxed when paid
 * in advance.
 */
export async function billTds(
  tx: Prisma.TransactionClient,
  args: { companyId: string; supplier: TdsSupplier; sectionId?: string | null; skip?: boolean; billDate: Date; base: Prisma.Decimal },
): Promise<BillTds | null> {
  return documentTds(tx, { kind: 'bill', companyId: args.companyId, supplier: args.supplier, sectionId: args.sectionId, explicit: Boolean(args.sectionId), skip: args.skip, date: args.billDate, base: args.base });
}

/**
 * The TDS an advance to a supplier deducts when it is paid (TDS is due on payment or credit, whichever comes first):
 * on `base`, the part of the payment not allocated to bills. `entryId` is the advance itself, left out of the totals.
 */
export async function advanceTds(
  tx: Prisma.TransactionClient,
  args: { companyId: string; supplier: TdsSupplier; sectionId?: string | null; explicit: boolean; date: Date; base: Prisma.Decimal; entryId?: string },
): Promise<BillTds | null> {
  return documentTds(tx, { kind: 'advance', companyId: args.companyId, supplier: args.supplier, sectionId: args.sectionId, explicit: args.explicit, date: args.date, base: args.base, excludeEntryId: args.entryId });
}

/**
 * Refuses cancelling an advance whose taxed base later bills have already set against their own: without it those
 * bills' bases would never have been taxed. Voiding the bills first frees it.
 */
export async function assertAdvanceTdsUnused(tx: Prisma.TransactionClient, entry: { id: string; partyId: string; tdsSectionId: string | null; tdsBase: Prisma.Decimal }): Promise<void> {
  if (!entry.tdsSectionId || entry.tdsBase.lte(0)) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tds:' + entry.partyId}::text))`;
  const others = await sectionTotals(tx, { supplierId: entry.partyId, sectionId: entry.tdsSectionId, excludeEntryId: entry.id });
  const short = others.billAdvanceBase.sub(others.advanceBase);
  if (short.gt(0)) {
    throw new ConflictException(`Later bills count ${short.toFixed(2)} of this advance as already taxed for TDS; void those bills before cancelling it`);
  }
}

/**
 * A bill or advance whose TDS a posted challan paid (slice 9.5) is not voided or cancelled: the challan would then pay
 * TDS that was never deducted. Take it off the challan first.
 */
export async function assertTdsNotOnChallan(db: Prisma.TransactionClient | PrismaService, where: { supplierBillId: string } | { paymentEntryId: string }, label: string): Promise<void> {
  const allocation = await db.tdsChallanAllocation.findFirst({
    where: { ...where, challan: { status: 'POSTED' } },
    select: { challan: { select: { bsrCode: true, challanSerial: true, depositDate: true } } },
  });
  if (!allocation) return;
  const c = allocation.challan;
  throw new ConflictException(`The TDS on ${label} was paid with challan ${c.bsrCode} / ${c.depositDate.toISOString().slice(0, 10)} / ${c.challanSerial}: take it off the challan first`);
}
