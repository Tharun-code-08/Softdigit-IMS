import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, GlRootType, PaymentEntryStatus, PaymentEntryType, Prisma, SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertBooksSetUp } from '../core/books-guards';
import { AccountingReportsService } from '../reports/accounting-reports.service';
import { computeTds, STANDARD_TDS_SECTIONS, supplierPan } from './tds';
import { panKind, summarizeTds, tdsReportCsv, type TdsReportRow, type TdsReportSection } from './tds-report';

const ZERO = new Prisma.Decimal(0);

export type TdsSectionInput = {
  code: string;
  name: string;
  rateIndividual: number;
  rateOther: number;
  rateNoPan: number;
  singleThreshold?: number | null;
  annualThreshold?: number | null;
  onExcessOnly?: boolean;
  accountId?: string | null;
  isActive?: boolean;
};

export type TdsCertificateInput = {
  supplierId: string;
  sectionId: string;
  certificateNumber: string;
  rate: number;
  limitAmount: number;
  validFrom: string;
  validTo: string;
};

/** The standard sections (194C, 194J, 194H, 194I, 194Q) a company does not have yet. Safe to run again. */
export async function seedTdsSectionsInTx(tx: Prisma.TransactionClient, companyId: string, actorId: string | null): Promise<number> {
  let created = 0;
  for (const section of STANDARD_TDS_SECTIONS) {
    if (await tx.tdsSection.findUnique({ where: { companyId_code: { companyId, code: section.code } }, select: { id: true } })) continue;
    await tx.tdsSection.create({ data: { companyId, ...section, createdById: actorId } });
    created++;
  }
  return created;
}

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

export type TdsReport = {
  period: { from: string; to: string };
  rows: TdsReportRow[];
  sections: TdsReportSection[];
  totals: { documents: number; taxable: string; tds: string };
  /** The TDS Payable accounts over the period: credits are TDS deducted, debits TDS paid over (or reversed). */
  payable: { accounts: { id: string; code: string; name: string }[]; opening: string; credited: string; debited: string; closing: string };
};

/** TDS masters (the sections deducted under, suppliers' lower deduction certificates) and the TDS computation report. */
@Injectable()
export class TdsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly reports: AccountingReportsService,
  ) {}

  /**
   * TDS computation: every live bill and posted advance under a TDS section in the period (by default the fiscal
   * year to date), with what it paid or credited, what its TDS was worked out on and the TDS, totalled per section
   * and supplier; and the TDS Payable accounts' movement, to see what is still to be paid over.
   */
  async report(companyId: string, query: { from?: string; to?: string; sectionId?: string; supplierId?: string }): Promise<TdsReport> {
    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    const section = query.sectionId ?? { not: null };
    const [bills, advances, sections] = await Promise.all([
      this.prisma.supplierBillHeader.findMany({
        where: { shop: { companyId }, status: { not: SupplierBillStatus.VOID }, billDate: { gte: from, lte: to }, tdsSectionId: section, ...(query.supplierId ? { supplierId: query.supplierId } : {}) },
        select: { id: true, billNumber: true, supplierInvoiceNumber: true, billDate: true, supplierId: true, tdsSectionId: true, tdsCertificateId: true, tdsBase: true, tdsAdvanceBase: true, tdsRate: true, tdsAmount: true },
        orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }],
        take: 5000,
      }),
      this.prisma.paymentEntry.findMany({
        where: {
          companyId,
          paymentType: PaymentEntryType.PAY,
          status: PaymentEntryStatus.SUBMITTED,
          postingDate: { gte: from, lte: to },
          tdsSectionId: section,
          ...(query.supplierId ? { partyId: query.supplierId } : {}),
        },
        select: { id: true, entryNumber: true, reference: true, postingDate: true, partyId: true, tdsSectionId: true, tdsCertificateId: true, tdsBase: true, tdsRate: true, tdsAmount: true },
        orderBy: [{ postingDate: 'asc' }, { createdAt: 'asc' }],
        take: 5000,
      }),
      this.prisma.tdsSection.findMany({ where: { companyId }, select: { id: true, code: true, name: true, accountId: true } }),
    ]);
    const supplierIds = [...new Set([...bills.map((b) => b.supplierId), ...advances.map((a) => a.partyId)])];
    const certificateIds = [...new Set([...bills, ...advances].map((d) => d.tdsCertificateId).filter((id): id is string => Boolean(id)))];
    const [suppliers, certificates] = await Promise.all([
      supplierIds.length ? this.prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, supplierName: true, vatNumber: true, taxId: true } }) : [],
      certificateIds.length ? this.prisma.lowerDeductionCertificate.findMany({ where: { id: { in: certificateIds } }, select: { id: true, certificateNumber: true } }) : [],
    ]);
    const supplierOf = new Map(suppliers.map((s) => [s.id, { name: s.supplierName, pan: supplierPan(s) }]));
    const sectionOf = new Map(sections.map((s) => [s.id, s]));
    const certificateOf = new Map(certificates.map((c) => [c.id, c.certificateNumber]));
    const row = (d: {
      type: 'BILL' | 'ADVANCE';
      id: string;
      number: string;
      reference: string | null;
      date: Date;
      supplierId: string;
      sectionId: string | null;
      certificateId: string | null;
      base: Prisma.Decimal;
      advanceBase: Prisma.Decimal;
      rate: Prisma.Decimal;
      tds: Prisma.Decimal;
    }): TdsReportRow => {
      const supplier = supplierOf.get(d.supplierId);
      const pan = supplier?.pan ?? null;
      return {
        date: d.date.toISOString().slice(0, 10),
        documentType: d.type,
        documentId: d.id,
        documentNumber: d.number,
        reference: d.reference,
        supplierId: d.supplierId,
        supplierName: supplier?.name ?? 'Unknown',
        pan,
        panKind: panKind(pan),
        sectionId: d.sectionId!,
        sectionCode: sectionOf.get(d.sectionId!)?.code ?? '',
        amount: d.base.toFixed(2),
        taxedOnAdvance: d.advanceBase.toFixed(2),
        taxable: d.base.sub(d.advanceBase).toFixed(2),
        rate: d.rate.toString(),
        tds: d.tds.toFixed(2),
        certificateNumber: d.certificateId ? (certificateOf.get(d.certificateId) ?? null) : null,
      };
    };
    const rows = [
      ...bills.map((b) =>
        row({ type: 'BILL', id: b.id, number: b.billNumber, reference: b.supplierInvoiceNumber, date: b.billDate, supplierId: b.supplierId, sectionId: b.tdsSectionId, certificateId: b.tdsCertificateId, base: b.tdsBase, advanceBase: b.tdsAdvanceBase, rate: b.tdsRate, tds: b.tdsAmount }),
      ),
      ...advances.map((a) =>
        row({ type: 'ADVANCE', id: a.id, number: a.entryNumber, reference: a.reference, date: a.postingDate, supplierId: a.partyId, sectionId: a.tdsSectionId, certificateId: a.tdsCertificateId, base: a.tdsBase, advanceBase: ZERO, rate: a.tdsRate, tds: a.tdsAmount }),
      ),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.documentNumber.localeCompare(b.documentNumber));
    const summary = summarizeTds(rows, new Map(sections.map((s) => [s.id, s.name])));

    // The TDS Payable accounts: the default one and any a section posts to instead.
    const accountIds = [...new Set(sections.map((s) => s.accountId).filter((id): id is string => Boolean(id)))];
    const accounts = await this.prisma.glAccount.findMany({
      where: { companyId, OR: [{ templateKey: 'tds_payable' }, ...(accountIds.length ? [{ id: { in: accountIds } }] : [])] },
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
    });
    const ids = accounts.map((a) => a.id);
    const [before, during] = ids.length
      ? await Promise.all([
          this.prisma.glEntry.aggregate({ where: { companyId, accountId: { in: ids }, postingDate: { lt: from } }, _sum: { debit: true, credit: true } }),
          this.prisma.glEntry.aggregate({ where: { companyId, accountId: { in: ids }, postingDate: { gte: from, lte: to } }, _sum: { debit: true, credit: true } }),
        ])
      : [null, null];
    const opening = (before?._sum.credit ?? ZERO).sub(before?._sum.debit ?? ZERO);
    const credited = during?._sum.credit ?? ZERO;
    const debited = during?._sum.debit ?? ZERO;
    return {
      period: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
      rows,
      sections: summary.sections,
      totals: summary.totals,
      payable: { accounts, opening: opening.toFixed(2), credited: credited.toFixed(2), debited: debited.toFixed(2), closing: opening.add(credited).sub(debited).toFixed(2) },
    };
  }

  /** The TDS computation report's rows as a CSV file. */
  async reportCsv(companyId: string, query: { from?: string; to?: string; sectionId?: string; supplierId?: string }): Promise<{ filename: string; content: string }> {
    const report = await this.report(companyId, query);
    return { filename: `tds-${report.period.from}-to-${report.period.to}.csv`, content: tdsReportCsv(report.rows) };
  }

  async overview(companyId: string) {
    const [sections, certificates] = await Promise.all([
      this.prisma.tdsSection.findMany({ where: { companyId }, orderBy: { code: 'asc' }, include: { account: { select: { id: true, code: true, name: true } } } }),
      this.prisma.lowerDeductionCertificate.findMany({
        where: { companyId },
        orderBy: [{ validTo: 'desc' }, { certificateNumber: 'asc' }],
        include: { supplier: { select: { id: true, supplierName: true } }, section: { select: { id: true, code: true } } },
      }),
    ]);
    // How much of each certificate's limit is used: the bases it taxed on live bills (less what advances taxed) and on
    // posted advances.
    const ids = certificates.map((c) => c.id);
    const [onBills, onAdvances] = ids.length
      ? await Promise.all([
          this.prisma.supplierBillHeader.groupBy({
            by: ['tdsCertificateId'],
            where: { tdsCertificateId: { in: ids }, status: { not: SupplierBillStatus.VOID } },
            _sum: { tdsBase: true, tdsAdvanceBase: true },
          }),
          this.prisma.paymentEntry.groupBy({ by: ['tdsCertificateId'], where: { tdsCertificateId: { in: ids }, status: PaymentEntryStatus.SUBMITTED }, _sum: { tdsBase: true } }),
        ])
      : [[], []];
    const usedOf = new Map<string, Prisma.Decimal>();
    for (const u of onBills) if (u.tdsCertificateId) usedOf.set(u.tdsCertificateId, (u._sum.tdsBase ?? ZERO).sub(u._sum.tdsAdvanceBase ?? ZERO));
    for (const u of onAdvances) if (u.tdsCertificateId) usedOf.set(u.tdsCertificateId, (usedOf.get(u.tdsCertificateId) ?? ZERO).add(u._sum.tdsBase ?? ZERO));
    return { sections, certificates: certificates.map((c) => ({ ...c, usedAmount: usedOf.get(c.id) ?? ZERO })) };
  }

  /**
   * The TDS a payment to a supplier (its part not allocated to bills) or a bill would deduct, worked out as posting
   * would, saving nothing. Null when no section applies.
   */
  async preview(companyId: string, args: { supplierId: string; sectionId?: string; base: number; date?: string; kind?: 'advance' | 'bill' }) {
    return this.prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findFirst({ where: { id: args.supplierId, companyId }, select: { id: true, vatNumber: true, taxId: true, tdsSectionId: true } });
      if (!supplier) throw new NotFoundException('Supplier not found');
      const regional = await tx.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
      const date = args.date
        ? new Date(`${args.date.slice(0, 10)}T00:00:00.000Z`)
        : businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional.timeZone : DEFAULT_TIME_ZONE);
      const base = new Prisma.Decimal(args.base).toDecimalPlaces(2);
      const tds =
        args.kind === 'bill'
          ? await billTds(tx, { companyId, supplier, sectionId: args.sectionId, billDate: date, base })
          : await advanceTds(tx, { companyId, supplier, sectionId: args.sectionId, explicit: Boolean(args.sectionId), date, base });
      if (!tds) return null;
      return {
        sectionId: tds.sectionId,
        sectionCode: tds.sectionCode,
        base: tds.base.toFixed(2),
        advanceBase: tds.advanceBase.toFixed(2),
        rate: tds.rate.toString(),
        amount: tds.amount.toFixed(2),
        certificateId: tds.certificateId,
        note: tds.note,
      };
    });
  }

  async seedDefaults(user: RequestUser, companyId: string) {
    const created = await this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      return seedTdsSectionsInTx(tx, companyId, user.id);
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TDS_SECTION', entityId: companyId, newValues: { created } });
    return { created };
  }

  private async assertAccount(companyId: string, accountId: string | null | undefined) {
    if (!accountId) return;
    const account = await this.prisma.glAccount.findFirst({ where: { id: accountId, companyId }, select: { name: true, rootType: true, isGroup: true, isActive: true } });
    if (!account) throw new BadRequestException('Account not found');
    if (account.isGroup || !account.isActive || account.rootType !== GlRootType.LIABILITY) {
      throw new BadRequestException(`TDS is paid over from a liability account; ${account.name} cannot take it`);
    }
  }

  private assertRates(input: Partial<TdsSectionInput>) {
    for (const key of ['rateIndividual', 'rateOther', 'rateNoPan'] as const) {
      const rate = input[key];
      if (rate !== undefined && (rate < 0 || rate > 100)) throw new BadRequestException('A TDS rate is between 0% and 100%');
    }
  }

  async createSection(user: RequestUser, companyId: string, dto: TdsSectionInput) {
    this.assertRates(dto);
    await this.assertAccount(companyId, dto.accountId);
    const code = dto.code.trim();
    if (await this.prisma.tdsSection.findUnique({ where: { companyId_code: { companyId, code } }, select: { id: true } })) {
      throw new ConflictException(`Section ${code} already exists`);
    }
    const section = await this.prisma.tdsSection.create({
      data: {
        companyId,
        code,
        name: dto.name.trim(),
        rateIndividual: dto.rateIndividual,
        rateOther: dto.rateOther,
        rateNoPan: dto.rateNoPan,
        singleThreshold: dto.singleThreshold ?? null,
        annualThreshold: dto.annualThreshold ?? null,
        onExcessOnly: dto.onExcessOnly ?? false,
        accountId: dto.accountId ?? null,
        isActive: dto.isActive ?? true,
        createdById: user.id,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TDS_SECTION', entityId: section.id, newValues: { code: section.code } });
    return section;
  }

  async updateSection(user: RequestUser, companyId: string, id: string, dto: Partial<TdsSectionInput>) {
    const existing = await this.prisma.tdsSection.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('TDS section not found');
    this.assertRates(dto);
    await this.assertAccount(companyId, dto.accountId);
    // Bills keep the TDS they deducted; a change applies to bills from now on.
    const section = await this.prisma.tdsSection.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        rateIndividual: dto.rateIndividual,
        rateOther: dto.rateOther,
        rateNoPan: dto.rateNoPan,
        singleThreshold: dto.singleThreshold === undefined ? undefined : dto.singleThreshold,
        annualThreshold: dto.annualThreshold === undefined ? undefined : dto.annualThreshold,
        onExcessOnly: dto.onExcessOnly,
        accountId: dto.accountId === undefined ? undefined : dto.accountId,
        isActive: dto.isActive,
        updatedById: user.id,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TDS_SECTION', entityId: id, oldValues: { code: existing.code }, newValues: { ...dto } as Prisma.InputJsonObject });
    return section;
  }

  private async assertCertificate(companyId: string, dto: Partial<TdsCertificateInput>) {
    if (dto.supplierId && !(await this.prisma.supplier.findFirst({ where: { id: dto.supplierId, companyId }, select: { id: true } }))) {
      throw new BadRequestException('Supplier not found');
    }
    if (dto.sectionId && !(await this.prisma.tdsSection.findFirst({ where: { id: dto.sectionId, companyId }, select: { id: true } }))) {
      throw new BadRequestException('TDS section not found');
    }
    if (dto.rate !== undefined && (dto.rate < 0 || dto.rate > 100)) throw new BadRequestException('A TDS rate is between 0% and 100%');
    if (dto.limitAmount !== undefined && dto.limitAmount <= 0) throw new BadRequestException('A certificate covers more than nothing');
    if (dto.validFrom && dto.validTo && new Date(dto.validTo) < new Date(dto.validFrom)) throw new BadRequestException('A certificate ends after it starts');
  }

  async createCertificate(user: RequestUser, companyId: string, dto: TdsCertificateInput) {
    await this.assertCertificate(companyId, dto);
    const certificateNumber = dto.certificateNumber.trim();
    if (await this.prisma.lowerDeductionCertificate.findUnique({ where: { companyId_certificateNumber: { companyId, certificateNumber } }, select: { id: true } })) {
      throw new ConflictException(`Certificate ${certificateNumber} is already recorded`);
    }
    const certificate = await this.prisma.lowerDeductionCertificate.create({
      data: {
        companyId,
        supplierId: dto.supplierId,
        sectionId: dto.sectionId,
        certificateNumber,
        rate: dto.rate,
        limitAmount: dto.limitAmount,
        validFrom: new Date(dto.validFrom),
        validTo: new Date(dto.validTo),
        createdById: user.id,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TDS_CERTIFICATE', entityId: certificate.id, newValues: { certificateNumber } });
    return certificate;
  }

  async updateCertificate(user: RequestUser, companyId: string, id: string, dto: Partial<TdsCertificateInput>) {
    const existing = await this.prisma.lowerDeductionCertificate.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Certificate not found');
    await this.assertCertificate(companyId, { ...dto, validFrom: dto.validFrom ?? existing.validFrom.toISOString(), validTo: dto.validTo ?? existing.validTo.toISOString() });
    const certificate = await this.prisma.lowerDeductionCertificate.update({
      where: { id },
      data: {
        rate: dto.rate,
        limitAmount: dto.limitAmount,
        validFrom: dto.validFrom ? new Date(dto.validFrom) : undefined,
        validTo: dto.validTo ? new Date(dto.validTo) : undefined,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TDS_CERTIFICATE', entityId: id, newValues: { ...dto } as Prisma.InputJsonObject });
    return certificate;
  }
}
