import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingBooksStatus, AuditAction, GlAccountType, GlRootType, PaymentEntryStatus, PaymentEntryType, Prisma, SupplierBillStatus, TdsChallanStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { shopToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { DocumentVoucherService } from '../../accounting/posting/document-voucher.service';
import {
  assessmentYearOf,
  challanHeader,
  challanTax,
  challanVoucherLines,
  deducteeReason,
  depositDueDate,
  fiscalYearOf,
  fiscalYearOfAssessmentYear,
  type Form26qDeductee,
  form16aDueDate,
  form26qCsv,
  form26qDueDate,
  isAssessmentYear,
  isFiscalYear,
  isValidTan,
  lateDepositInterest,
  quarterRange,
  reportingWindow,
} from './tds-challans';
import { TdsService } from './tds.service';

export const TDS_CHALLAN_SOURCE = 'TDS_CHALLAN';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
type Tx = Prisma.TransactionClient;

export type TdsChallanInput = {
  shopId: string;
  sectionId: string;
  minorHead?: string | null;
  assessmentYear: string;
  bsrCode: string;
  challanSerial: string;
  depositDate: string;
  tds: number;
  surcharge?: number | null;
  cess?: number | null;
  interest?: number | null;
  fee?: number | null;
  other?: number | null;
  bankAccountId?: string | null;
  expenseAccountId?: string | null;
  remarks?: string | null;
  /** The quarter whose return it is for (1 to 4, of its assessment year's financial year): needed when it pays no TDS. */
  quarter?: number | null;
  supplierBillIds?: string[];
  paymentEntryIds?: string[];
};

export type TdsChallanListQuery = { from?: string; to?: string; sectionId?: string; status?: TdsChallanStatus; take?: number };
export type Form16aInput = { supplierId: string; fiscalYear: string; quarter: number; certificateNumber: string; issuedOn: string; sentOn?: string | null; remarks?: string | null };

/** A deduction a challan can pay: a supplier bill's TDS or an advance's. */
export type TdsDeduction = {
  documentType: 'BILL' | 'ADVANCE';
  documentId: string;
  documentNumber: string;
  reference: string | null;
  date: string;
  supplierId: string;
  supplierName: string;
  sectionId: string;
  amount: string;
  tds: string;
  /** When it is due to the government. */
  dueDate: string;
};

const challanInclude = {
  shop: { select: { id: true, shopName: true } },
  section: { select: { id: true, code: true, name: true } },
  bankAccount: { select: { id: true, code: true, name: true } },
  payableAccount: { select: { id: true, code: true, name: true } },
  expenseAccount: { select: { id: true, code: true, name: true } },
  allocations: {
    orderBy: { createdAt: 'asc' },
    include: {
      supplierBill: { select: { id: true, billNumber: true, supplierInvoiceNumber: true, billDate: true, tdsBase: true, tdsAdvanceBase: true, supplier: { select: { id: true, supplierName: true } } } },
      paymentEntry: { select: { id: true, entryNumber: true, reference: true, postingDate: true, partyId: true, tdsBase: true } },
    },
  },
} satisfies Prisma.TdsChallanInclude;

type ChallanRow = Prisma.TdsChallanGetPayload<{ include: typeof challanInclude }>;

/**
 * TDS challans (accounting roadmap 2, slice 9.5): TDS paid to the government, recorded with its challan's BSR code,
 * serial number and date, posted (Dr TDS Payable, Dr an expense account for interest, fee and other, Cr the bank), and
 * matched to the deductions it paid; Form 26Q's quarterly data from them; and the Form 16A certificates issued.
 *
 * TDS is paid and filed under the company's TAN, so challans are the company's: anyone who may read or match them sees
 * every shop's, as Form 26Q, the deductions to pay and the TDS report do. Only recording and voiding one check the
 * user's shops, since they post to and reverse from that shop's books.
 *
 * A challan's row is locked (FOR UPDATE) by whatever changes it or what it paid (matching, taking off, voiding), and
 * the bills and advances being matched are locked as well, in id order: a bill being voided or an advance being
 * cancelled locks its own row first, so either it sees the match, or the match sees it void.
 */
@Injectable()
export class TdsChallansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vouchers: DocumentVoucherService,
    private readonly audit: AuditService,
    private readonly tds: TdsService,
  ) {}

  async list(companyId: string, query: TdsChallanListQuery) {
    const rows = await this.prisma.tdsChallan.findMany({
      where: {
        companyId,
        ...(query.sectionId ? { sectionId: query.sectionId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.from || query.to ? { depositDate: { ...(query.from ? { gte: day(query.from) } : {}), ...(query.to ? { lte: day(query.to) } : {}) } } : {}),
      },
      include: { section: { select: { id: true, code: true, name: true } }, shop: { select: { id: true, shopName: true } }, allocations: { select: { amount: true } } },
      orderBy: [{ depositDate: 'desc' }, { createdAt: 'desc' }],
      take: query.take ?? 100,
    });
    return rows.map(({ allocations, ...c }) => {
      const allocated = allocations.reduce((sum, a) => sum.add(a.amount), ZERO);
      return { ...c, depositDate: iso(c.depositDate), allocated: allocated.toFixed(2), unallocated: challanTax(c).sub(allocated).toFixed(2), deductions: allocations.length };
    });
  }

  async get(companyId: string, id: string) {
    const challan = await this.prisma.tdsChallan.findFirst({ where: { id, companyId }, include: challanInclude });
    if (!challan) throw new NotFoundException('TDS challan not found');
    const vouchers = await this.prisma.glVoucher.findMany({
      where: { companyId, sourceType: TDS_CHALLAN_SOURCE, sourceId: id },
      select: { id: true, reference: true, sourceEvent: true, postingDate: true },
      orderBy: { createdAt: 'asc' },
    });
    return this.view(challan, vouchers);
  }

  private async view(challan: ChallanRow, vouchers: { id: string; reference: string | null; sourceEvent: string; postingDate: Date }[]) {
    const supplierIds = [...new Set(challan.allocations.map((a) => a.paymentEntry?.partyId).filter((x): x is string => Boolean(x)))];
    // Advances keep their supplier as a party id.
    const suppliers = supplierIds.length ? await this.prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, supplierName: true } }) : [];
    const nameOf = new Map(suppliers.map((s) => [s.id, s.supplierName]));
    const { allocations: unordered, ...header } = challan;
    // Oldest deduction first, as the list of deductions to pay shows them (they are all written at once, so their
    // creation time ties and gave no order).
    const dateOf = (a: (typeof unordered)[number]) => (a.supplierBill?.billDate ?? a.paymentEntry!.postingDate).getTime();
    const numberOf = (a: (typeof unordered)[number]) => a.supplierBill?.billNumber ?? a.paymentEntry!.entryNumber;
    const stored = [...unordered].sort((a, b) => dateOf(a) - dateOf(b) || numberOf(a).localeCompare(numberOf(b)) || a.id.localeCompare(b.id));
    const allocations = stored.map((a) => {
      const date = iso(a.supplierBill?.billDate ?? a.paymentEntry!.postingDate);
      const deposit = iso(challan.depositDate);
      return {
        id: a.id,
        documentType: a.supplierBill ? ('BILL' as const) : ('ADVANCE' as const),
        documentId: a.supplierBill?.id ?? a.paymentEntry!.id,
        documentNumber: a.supplierBill?.billNumber ?? a.paymentEntry!.entryNumber,
        reference: a.supplierBill?.supplierInvoiceNumber ?? a.paymentEntry?.reference ?? null,
        date,
        supplierId: a.supplierBill?.supplier.id ?? a.paymentEntry!.partyId,
        supplierName: a.supplierBill?.supplier.supplierName ?? nameOf.get(a.paymentEntry!.partyId) ?? 'Unknown',
        amount: (a.supplierBill ? a.supplierBill.tdsBase.sub(a.supplierBill.tdsAdvanceBase) : a.paymentEntry!.tdsBase).toFixed(2),
        tds: a.amount.toFixed(2),
        dueDate: depositDueDate(date),
        late: deposit > depositDueDate(date),
      };
    });
    const allocated = stored.reduce((sum, a) => sum.add(a.amount), ZERO);
    const interestDue = stored.reduce((sum, a, i) => sum.add(lateDepositInterest(allocations[i].date, iso(challan.depositDate), a.amount).interest), ZERO);
    return {
      ...header,
      depositDate: iso(challan.depositDate),
      allocations,
      allocated: allocated.toFixed(2),
      unallocated: challanTax(challan).sub(allocated).toFixed(2),
      /** Interest for late deposit (section 201(1A)) on the deductions it paid, as worked out here. */
      interestDue: interestDue.toFixed(2),
      vouchers: vouchers.map((v) => ({ ...v, postingDate: iso(v.postingDate) })),
    };
  }

  /**
   * The deductions under a section no challan has paid yet, oldest first: live bills' TDS and posted advances'. Up to a
   * day when given (the challan's date: TDS deducted after it cannot be on it), and within the financial year of an
   * assessment year when given (the challan's: it pays only that year's TDS).
   */
  async unpaidDeductions(companyId: string, query: { sectionId: string; to?: string; assessmentYear?: string }): Promise<TdsDeduction[]> {
    if (query.assessmentYear && !isAssessmentYear(query.assessmentYear)) throw new BadRequestException(`${query.assessmentYear} is not an assessment year, e.g. 2027-28`);
    const year = query.assessmentYear ? Number(fiscalYearOfAssessmentYear(query.assessmentYear).slice(0, 4)) : null;
    const from = year === null ? undefined : day(`${year}-04-01`);
    const yearEnd = year === null ? undefined : day(`${year + 1}-03-31`);
    const asked = query.to ? day(query.to) : undefined;
    const to = asked && yearEnd ? (asked < yearEnd ? asked : yearEnd) : (asked ?? yearEnd);
    const within = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined;
    const [bills, advances] = await Promise.all([
      this.prisma.supplierBillHeader.findMany({
        where: {
          shop: { companyId },
          status: { notIn: [SupplierBillStatus.VOID, SupplierBillStatus.DRAFT] },
          tdsSectionId: query.sectionId,
          tdsAmount: { gt: 0 },
          tdsChallanAllocation: null,
          ...(within ? { billDate: within } : {}),
        },
        select: { id: true, billNumber: true, supplierInvoiceNumber: true, billDate: true, tdsSectionId: true, tdsBase: true, tdsAdvanceBase: true, tdsAmount: true, supplier: { select: { id: true, supplierName: true } } },
        orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }],
        take: 500,
      }),
      this.prisma.paymentEntry.findMany({
        where: {
          companyId,
          paymentType: PaymentEntryType.PAY,
          status: PaymentEntryStatus.SUBMITTED,
          tdsSectionId: query.sectionId,
          tdsAmount: { gt: 0 },
          tdsChallanAllocation: null,
          ...(within ? { postingDate: within } : {}),
        },
        select: { id: true, entryNumber: true, reference: true, postingDate: true, partyId: true, tdsSectionId: true, tdsBase: true, tdsAmount: true },
        orderBy: [{ postingDate: 'asc' }, { createdAt: 'asc' }],
        take: 500,
      }),
    ]);
    const partyIds = [...new Set(advances.map((a) => a.partyId))];
    const parties = partyIds.length ? await this.prisma.supplier.findMany({ where: { id: { in: partyIds } }, select: { id: true, supplierName: true } }) : [];
    const nameOf = new Map(parties.map((s) => [s.id, s.supplierName]));
    return [
      ...bills.map((b) => ({
        documentType: 'BILL' as const,
        documentId: b.id,
        documentNumber: b.billNumber,
        reference: b.supplierInvoiceNumber,
        date: iso(b.billDate),
        supplierId: b.supplier.id,
        supplierName: b.supplier.supplierName,
        sectionId: b.tdsSectionId!,
        amount: b.tdsBase.sub(b.tdsAdvanceBase).toFixed(2),
        tds: b.tdsAmount.toFixed(2),
        dueDate: depositDueDate(iso(b.billDate)),
      })),
      ...advances.map((a) => ({
        documentType: 'ADVANCE' as const,
        documentId: a.id,
        documentNumber: a.entryNumber,
        reference: a.reference,
        date: iso(a.postingDate),
        supplierId: a.partyId,
        supplierName: nameOf.get(a.partyId) ?? 'Unknown',
        sectionId: a.tdsSectionId!,
        amount: a.tdsBase.toFixed(2),
        tds: a.tdsAmount.toFixed(2),
        dueDate: depositDueDate(iso(a.postingDate)),
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.documentNumber.localeCompare(b.documentNumber));
  }

  async create(user: RequestUser, companyId: string, input: TdsChallanInput) {
    const id = await this.prisma.$transaction(async (tx) => {
      assertShopScope(user, input.shopId);
      const shop = await tx.shop.findFirst({ where: { id: input.shopId, companyId }, select: { id: true } });
      if (!shop) throw new NotFoundException('Shop not found');
      const header = challanHeader(input);
      if (!/^\d{4}-\d{2}-\d{2}/.test(input.depositDate ?? '') || Number.isNaN(Date.parse(input.depositDate.slice(0, 10)))) throw new BadRequestException(`${input.depositDate} is not a date`);
      const depositDate = day(input.depositDate);
      if (depositDate > (await shopToday(tx, input.shopId))) throw new BadRequestException('A challan cannot be dated in the future');
      const section = await tx.tdsSection.findFirst({ where: { id: input.sectionId, companyId }, select: { id: true, code: true, accountId: true } });
      if (!section) throw new NotFoundException('TDS section not found');
      // A challan of interest or a fee alone is matched to no deduction, so it says which quarter's return it is for.
      const quarter = input.quarter ?? null;
      if (quarter !== null && ![1, 2, 3, 4].includes(quarter)) throw new BadRequestException('The quarter is 1 (April to June) to 4 (January to March)');
      if (challanTax(header.amounts).lte(0) && quarter === null) {
        throw new BadRequestException(`Say which quarter's return of ${fiscalYearOfAssessmentYear(header.assessmentYear)} the interest or fee is for`);
      }

      const books = await tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
      const active = books?.status === AccountingBooksStatus.ACTIVE;
      const charges = header.amounts.interest.add(header.amounts.fee).add(header.amounts.other);
      const accounts = active ? await this.accounts(tx, companyId, { ...input, sectionAccountId: section.accountId, charges }) : { bankAccountId: null, payableAccountId: null, expenseAccountId: null };

      // One posted challan per identification number (BSR code, date, serial): two recording it at once go in turn.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`tds-challan:${companyId}:${header.bsrCode}:${iso(depositDate)}:${header.challanSerial}`}, 0))`;
      const duplicate = await tx.tdsChallan.findFirst({
        where: { companyId, bsrCode: header.bsrCode, challanSerial: header.challanSerial, depositDate, status: TdsChallanStatus.POSTED },
        select: { id: true },
      });
      if (duplicate) throw new ConflictException(`Challan ${header.bsrCode} / ${iso(depositDate)} / ${header.challanSerial} is already recorded`);

      const created = await tx.tdsChallan.create({
        data: {
          companyId,
          shopId: input.shopId,
          sectionId: section.id,
          minorHead: header.minorHead,
          assessmentYear: header.assessmentYear,
          bsrCode: header.bsrCode,
          challanSerial: header.challanSerial,
          depositDate,
          ...header.amounts,
          total: header.total,
          ...accounts,
          quarter,
          remarks: input.remarks?.trim() || null,
          createdById: user.id,
          updatedById: user.id,
        },
      });
      await this.allocateIn(tx, companyId, created, { supplierBillIds: input.supplierBillIds ?? [], paymentEntryIds: input.paymentEntryIds ?? [] }, user.id);
      if (accounts.bankAccountId && accounts.payableAccountId) {
        const what = `TDS challan ${header.bsrCode} / ${iso(depositDate)} / ${header.challanSerial} (${section.code})`;
        await this.vouchers.post(tx, {
          shopId: input.shopId,
          sourceType: TDS_CHALLAN_SOURCE,
          sourceId: created.id,
          sourceEvent: 'POST',
          postingDate: depositDate,
          reference: `TDS ${header.challanSerial}`,
          description: what,
          createdById: user.id,
          lines: challanVoucherLines({ shopId: input.shopId, amounts: header.amounts, payableAccountId: accounts.payableAccountId, expenseAccountId: accounts.expenseAccountId, bankAccountId: accounts.bankAccountId, remarks: what }),
        });
      }
      return created.id;
    });
    const challan = await this.get(companyId, id);
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'TDS_CHALLAN',
      entityId: id,
      newValues: { bsrCode: challan.bsrCode, challanSerial: challan.challanSerial, depositDate: challan.depositDate, section: challan.section.code, total: challan.total.toFixed(2), deductions: challan.allocations.length },
    });
    return challan;
  }

  /**
   * Voids a challan: its voucher is reversed (dated today), and the deductions it paid are free for another. Its row is
   * locked first, so a deduction being matched to it at the same moment is either taken off with the rest or refused.
   */
  async void(user: RequestUser, companyId: string, id: string, reason: string) {
    const why = reason?.trim();
    if (!why) throw new BadRequestException('Say why the challan is voided');
    await this.prisma.$transaction(async (tx) => {
      await this.lockChallan(tx, companyId, id);
      const challan = await tx.tdsChallan.findFirst({ where: { id, companyId }, select: { id: true, shopId: true, bsrCode: true, challanSerial: true, depositDate: true, status: true } });
      if (!challan) throw new NotFoundException('TDS challan not found');
      // Reversing its voucher posts to that shop's books.
      assertShopScope(user, challan.shopId);
      const cin = `${challan.bsrCode} / ${iso(challan.depositDate)} / ${challan.challanSerial}`;
      if (challan.status === TdsChallanStatus.VOID) throw new ConflictException(`Challan ${cin} is already void`);
      await this.vouchers.reverseOrMirror(tx, {
        shopId: challan.shopId,
        sourceType: TDS_CHALLAN_SOURCE,
        sourceId: challan.id,
        originalEvent: 'POST',
        event: 'VOID',
        reference: `TDS ${challan.challanSerial}`,
        description: `TDS challan ${cin} voided: ${why}`.slice(0, 500),
        createdById: user.id,
        // One recorded before the books were active had no voucher: nothing to undo.
        lines: async () => [],
      });
      const moved = await tx.tdsChallan.updateMany({ where: { id, status: TdsChallanStatus.POSTED }, data: { status: TdsChallanStatus.VOID, voidReason: why, voidedAt: new Date(), updatedById: user.id } });
      if (moved.count !== 1) throw new ConflictException('The challan changed meanwhile; refresh');
      await tx.tdsChallanAllocation.deleteMany({ where: { challanId: id } });
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TDS_CHALLAN', entityId: id, newValues: { status: TdsChallanStatus.VOID, reason: why } });
    return this.get(companyId, id);
  }

  /** Adds deductions to a posted challan (they do not touch the ledger), its row locked while they are checked. */
  async allocate(user: RequestUser, companyId: string, id: string, documents: { supplierBillIds?: string[]; paymentEntryIds?: string[] }) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockChallan(tx, companyId, id);
      const challan = await tx.tdsChallan.findFirst({ where: { id, companyId } });
      if (!challan) throw new NotFoundException('TDS challan not found');
      if (challan.status !== TdsChallanStatus.POSTED) throw new BadRequestException('Only a posted challan pays deductions');
      await this.allocateIn(tx, companyId, challan, { supplierBillIds: documents.supplierBillIds ?? [], paymentEntryIds: documents.paymentEntryIds ?? [] }, user.id);
    });
    const challan = await this.get(companyId, id);
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TDS_CHALLAN', entityId: id, newValues: { deductions: challan.allocations.length, allocated: challan.allocated } });
    return challan;
  }

  /** Takes a deduction off a challan, so its bill can be voided or it can go on another challan. */
  async deallocate(user: RequestUser, companyId: string, id: string, allocationId: string) {
    const allocation = await this.prisma.$transaction(async (tx) => {
      await this.lockChallan(tx, companyId, id);
      const found = await tx.tdsChallanAllocation.findFirst({ where: { id: allocationId, challanId: id, companyId }, select: { id: true, amount: true, supplierBillId: true, paymentEntryId: true } });
      if (!found) throw new NotFoundException('That deduction is not on this challan');
      await tx.tdsChallanAllocation.delete({ where: { id: found.id } });
      return found;
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TDS_CHALLAN', entityId: id, newValues: { removed: allocation.supplierBillId ?? allocation.paymentEntryId, amount: allocation.amount.toFixed(2) } });
    return this.get(companyId, id);
  }

  /** Locks a challan's row for the transaction: what it paid is checked and changed one at a time. */
  private async lockChallan(tx: Tx, companyId: string, id: string) {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM tds_challans WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    if (!locked.length) throw new NotFoundException('TDS challan not found');
  }

  /**
   * Puts deductions on a challan: each a live bill's or posted advance's TDS under the challan's section, deducted on or
   * before its date in the financial year of its assessment year, on no other challan; together no more than the tax it
   * paid. The bills and advances are locked first (in id order), so one being voided or cancelled at the same moment
   * either sees the match or is seen as void here.
   */
  private async allocateIn(tx: Tx, companyId: string, challan: { id: string; sectionId: string; assessmentYear: string; depositDate: Date; tds: Prisma.Decimal; surcharge: Prisma.Decimal; cess: Prisma.Decimal }, ids: { supplierBillIds: string[]; paymentEntryIds: string[] }, userId: string) {
    const billIds = [...new Set(ids.supplierBillIds)].sort();
    const entryIds = [...new Set(ids.paymentEntryIds)].sort();
    if (!billIds.length && !entryIds.length) return;
    const uuids = (list: string[]) => Prisma.join(list.map((id) => Prisma.sql`${id}::uuid`));
    if (billIds.length) await tx.$queryRaw`SELECT id FROM supplier_bill_header WHERE id IN (${uuids(billIds)}) ORDER BY id FOR UPDATE`;
    if (entryIds.length) await tx.$queryRaw`SELECT id FROM payment_entries WHERE id IN (${uuids(entryIds)}) ORDER BY id FOR UPDATE`;
    const [bills, entries, existing] = await Promise.all([
      billIds.length
        ? tx.supplierBillHeader.findMany({ where: { id: { in: billIds }, shop: { companyId } }, select: { id: true, billNumber: true, status: true, billDate: true, tdsSectionId: true, tdsAmount: true, tdsChallanAllocation: { select: { challan: { select: { bsrCode: true, challanSerial: true, depositDate: true } } } } } })
        : [],
      entryIds.length
        ? tx.paymentEntry.findMany({ where: { id: { in: entryIds }, companyId }, select: { id: true, entryNumber: true, status: true, paymentType: true, postingDate: true, tdsSectionId: true, tdsAmount: true, tdsChallanAllocation: { select: { challan: { select: { bsrCode: true, challanSerial: true, depositDate: true } } } } } })
        : [],
      tx.tdsChallanAllocation.aggregate({ where: { challanId: challan.id }, _sum: { amount: true } }),
    ]);
    if (bills.length !== billIds.length || entries.length !== entryIds.length) throw new NotFoundException('A deduction to pay was not found');
    const cin = (c: { bsrCode: string; challanSerial: string; depositDate: Date }) => `${c.bsrCode} / ${iso(c.depositDate)} / ${c.challanSerial}`;
    // TDS is paid under the assessment year after the financial year it was deducted in: a challan pays one year's.
    const sameYear = (what: string, date: Date) => {
      const year = fiscalYearOf(date);
      if (assessmentYearOf(year) !== challan.assessmentYear) {
        throw new BadRequestException(`${what} was deducted in ${year}, whose TDS is paid under assessment year ${assessmentYearOf(year)}, not this challan's ${challan.assessmentYear}`);
      }
    };
    const rows: Prisma.TdsChallanAllocationCreateManyInput[] = [];
    for (const bill of bills) {
      const what = `Bill ${bill.billNumber}`;
      if (bill.status === SupplierBillStatus.VOID || bill.status === SupplierBillStatus.DRAFT) throw new BadRequestException(`${what} is ${bill.status.toLowerCase()}`);
      if (bill.tdsSectionId !== challan.sectionId || bill.tdsAmount.lte(0)) throw new BadRequestException(`${what} has no TDS under this challan's section`);
      if (bill.billDate > challan.depositDate) throw new BadRequestException(`${what} is dated after the challan: its TDS cannot have been paid with it`);
      sameYear(what, bill.billDate);
      if (bill.tdsChallanAllocation) throw new ConflictException(`${what}'s TDS is already on challan ${cin(bill.tdsChallanAllocation.challan)}`);
      rows.push({ companyId, challanId: challan.id, supplierBillId: bill.id, amount: bill.tdsAmount, createdById: userId });
    }
    for (const entry of entries) {
      const what = `Advance ${entry.entryNumber}`;
      if (entry.paymentType !== PaymentEntryType.PAY || entry.status !== PaymentEntryStatus.SUBMITTED) throw new BadRequestException(`${what} is not a posted payment to a supplier`);
      if (entry.tdsSectionId !== challan.sectionId || entry.tdsAmount.lte(0)) throw new BadRequestException(`${what} has no TDS under this challan's section`);
      if (entry.postingDate > challan.depositDate) throw new BadRequestException(`${what} is dated after the challan: its TDS cannot have been paid with it`);
      sameYear(what, entry.postingDate);
      if (entry.tdsChallanAllocation) throw new ConflictException(`${what}'s TDS is already on challan ${cin(entry.tdsChallanAllocation.challan)}`);
      rows.push({ companyId, challanId: challan.id, paymentEntryId: entry.id, amount: entry.tdsAmount, createdById: userId });
    }
    const allocated = (existing._sum.amount ?? ZERO).add(rows.reduce((sum, r) => sum.add(r.amount as Prisma.Decimal), ZERO));
    const tax = challanTax(challan);
    if (allocated.gt(tax)) throw new BadRequestException(`The deductions come to ${allocated.toFixed(2)}, more than the ${tax.toFixed(2)} of TDS the challan paid`);
    try {
      await tx.tdsChallanAllocation.createMany({ data: rows });
    } catch (error) {
      if (isUnique(error)) throw new ConflictException('A deduction was put on another challan at the same moment; refresh and try again');
      throw error;
    }
  }

  /**
   * The accounts the voucher posts to: paid from the bank or cash account given; the tax clears the section's TDS Payable
   * account, else the default one; interest, fee and other go to the account given, else Interest and Fees on Taxes.
   */
  private async accounts(tx: Tx, companyId: string, input: Pick<TdsChallanInput, 'bankAccountId' | 'expenseAccountId'> & { sectionAccountId: string | null; charges: Prisma.Decimal }) {
    const select = { id: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true, isFrozen: true } as const;
    const find = (id: string | null | undefined, key: string) => tx.glAccount.findFirst({ where: id ? { id, companyId } : { companyId, templateKey: key }, select });
    if (!input.bankAccountId) throw new BadRequestException('Choose the bank or cash account the challan was paid from');
    const [bank, payable, expense] = await Promise.all([
      tx.glAccount.findFirst({ where: { id: input.bankAccountId, companyId }, select }),
      find(input.sectionAccountId, 'tds_payable'),
      input.charges.gt(0) ? find(input.expenseAccountId, 'tax_interest_fees') : Promise.resolve(null),
    ]);
    if (!bank) throw new BadRequestException('The bank account was not found');
    if (!payable) throw new BadRequestException('The chart has no TDS Payable account: give the section the account its TDS is posted to');
    if (input.charges.gt(0) && !expense) throw new BadRequestException(input.expenseAccountId ? 'The expense account was not found' : 'The chart has no Interest and Fees on Taxes account: choose the account interest, fee and other are charged to');
    for (const account of [bank, payable, ...(expense ? [expense] : [])]) {
      if (account.isGroup || !account.isActive || account.isFrozen) throw new BadRequestException(`${account.name} cannot be posted to`);
    }
    if (bank.accountType !== GlAccountType.BANK && bank.accountType !== GlAccountType.CASH) throw new BadRequestException(`A challan is paid from a bank or cash account, not ${bank.name}`);
    if (expense && expense.rootType !== GlRootType.EXPENSE) throw new BadRequestException(`Charge interest, fee and other to an expense account, not ${expense.name}`);
    return { bankAccountId: bank.id, payableAccountId: payable.id, expenseAccountId: expense?.id ?? null };
  }

  // ----------------------------------------------------------------------------------------------- Form 26Q and 16A

  /**
   * Form 26Q for a quarter: the deductor (TAN, PAN, name and address), the quarter's deductions (each with the challan it
   * was paid with, and why it was at another rate), the challans that paid them, the Form 16A certificates issued, and
   * what to look at before filing. A challan matched to no deduction, of the year's assessment year, is listed in the
   * quarter it says it is for (interest or a fee alone), else the one `reportingWindow` puts its date in.
   */
  async form26q(companyId: string, query: { fiscalYear: string; quarter: number }) {
    if (!isFiscalYear(query.fiscalYear)) throw new BadRequestException(`${query.fiscalYear} is not a financial year, e.g. 2026-27`);
    if (![1, 2, 3, 4].includes(Number(query.quarter))) throw new BadRequestException('The quarter is 1 (April to June) to 4 (January to March)');
    const quarter = Number(query.quarter);
    const { from, to } = quarterRange(query.fiscalYear, quarter);
    const [settings, company, report] = await Promise.all([
      this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { pan: true, tan: true } }),
      this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true, address: true } }),
      this.tds.report(companyId, { from, to }),
    ]);
    const rows = report.rows.filter((r) => Number(r.tds) > 0 || r.certificateNumber);
    const billIds = rows.filter((r) => r.documentType === 'BILL').map((r) => r.documentId);
    const entryIds = rows.filter((r) => r.documentType === 'ADVANCE').map((r) => r.documentId);
    const paidThese = [...(billIds.length ? [{ supplierBillId: { in: billIds } }] : []), ...(entryIds.length ? [{ paymentEntryId: { in: entryIds } }] : [])];
    const window = reportingWindow(query.fiscalYear, quarter);
    const paidIn = { ...(window.after ? { gt: day(window.after) } : {}), ...(window.upTo ? { lte: day(window.upTo) } : {}) };
    const [allocations, challans, issued] = await Promise.all([
      paidThese.length
        ? this.prisma.tdsChallanAllocation.findMany({
            where: { companyId, challan: { status: TdsChallanStatus.POSTED }, OR: paidThese },
            select: { supplierBillId: true, paymentEntryId: true, amount: true, challanId: true },
          })
        : [],
      this.prisma.tdsChallan.findMany({
        where: {
          companyId,
          status: TdsChallanStatus.POSTED,
          OR: [
            // Paying the quarter's deductions.
            ...(paidThese.length ? [{ allocations: { some: { OR: paidThese } } }] : []),
            // Matched to none: the quarter it says, else the one its date falls in, of the year's assessment year.
            { allocations: { none: {} }, assessmentYear: assessmentYearOf(query.fiscalYear), OR: [{ quarter }, { quarter: null, depositDate: paidIn }] },
          ],
        },
        include: {
          section: { select: { code: true } },
          // All it paid, this quarter's and others': interest and what is not matched are the challan's as a whole.
          allocations: { select: { amount: true, supplierBillId: true, paymentEntryId: true, supplierBill: { select: { billDate: true } }, paymentEntry: { select: { postingDate: true } } } },
        },
        orderBy: [{ depositDate: 'asc' }, { challanSerial: 'asc' }],
      }),
      this.prisma.tdsForm16a.findMany({ where: { companyId, fiscalYear: query.fiscalYear, quarter } }),
    ]);
    const challanOf = new Map(challans.map((c) => [c.id, c]));
    const allocationOf = new Map(allocations.map((a) => [a.supplierBillId ?? a.paymentEntryId!, a]));
    const deductees: Form26qDeductee[] = rows.map((r) => {
      const allocation = allocationOf.get(r.documentId);
      const challan = allocation ? challanOf.get(allocation.challanId) : undefined;
      return {
        documentType: r.documentType,
        documentId: r.documentId,
        documentNumber: r.documentNumber,
        supplierId: r.supplierId,
        supplierName: r.supplierName,
        pan: r.pan,
        sectionCode: r.sectionCode,
        date: r.date,
        amount: r.taxable,
        rate: r.rate,
        tds: r.tds,
        deposited: (allocation?.amount ?? ZERO).toFixed(2),
        reason: deducteeReason(r),
        certificateNumber: r.certificateNumber,
        challan: challan ? { id: challan.id, bsrCode: challan.bsrCode, challanSerial: challan.challanSerial, depositDate: iso(challan.depositDate) } : null,
      };
    });
    const quarterIds = new Set([...billIds, ...entryIds]);
    const challanRows = challans.map((c) => {
      const allocated = c.allocations.reduce((sum, a) => sum.add(a.amount), ZERO);
      const here = c.allocations.filter((a) => quarterIds.has(a.supplierBillId ?? a.paymentEntryId!));
      // Interest on everything it paid, as the challan's own detail works it out: it paid interest for all of it.
      const interestDue = c.allocations.reduce((sum, a) => sum.add(lateDepositInterest(iso(a.supplierBill?.billDate ?? a.paymentEntry!.postingDate), iso(c.depositDate), a.amount).interest), ZERO);
      return {
        id: c.id,
        bsrCode: c.bsrCode,
        challanSerial: c.challanSerial,
        depositDate: iso(c.depositDate),
        assessmentYear: c.assessmentYear,
        quarter: c.quarter,
        sectionCode: c.section.code,
        minorHead: c.minorHead,
        tds: c.tds.toFixed(2),
        surcharge: c.surcharge.toFixed(2),
        cess: c.cess.toFixed(2),
        interest: c.interest.toFixed(2),
        fee: c.fee.toFixed(2),
        other: c.other.toFixed(2),
        total: c.total.toFixed(2),
        allocated: allocated.toFixed(2),
        unallocated: challanTax(c).sub(allocated).toFixed(2),
        deductions: here.length,
        interestDue: interestDue.toFixed(2),
      };
    });

    const money = (v: Prisma.Decimal) => `₹${v.toFixed(2)}`;
    const warnings: string[] = [];
    if (!isValidTan(settings?.tan)) warnings.push("The company's TAN is not set, and Form 26Q is filed under it: enter it with the deductor's details");
    if (!settings?.pan) warnings.push("The company's PAN is not set: enter it in the books' readiness checks");
    const unpaid = deductees.filter((d) => !d.challan && Number(d.tds) > 0);
    if (unpaid.length) {
      const sum = unpaid.reduce((s, d) => s.add(d.tds), ZERO);
      warnings.push(`${unpaid.length} deduction${unpaid.length === 1 ? '' : 's'} with ${money(sum)} of TDS ${unpaid.length === 1 ? 'is' : 'are'} on no challan: record the challan ${unpaid.length === 1 ? 'it was' : 'they were'} paid with`);
    }
    for (const c of challanRows) {
      if (Number(c.interestDue) > Number(c.interest)) warnings.push(`Challan ${c.bsrCode} / ${c.depositDate} / ${c.challanSerial} paid TDS after its due date: interest of ${money(new Prisma.Decimal(c.interestDue))} may be due (1.5% a month), and it paid ${money(new Prisma.Decimal(c.interest))}`);
      if (Number(c.unallocated) > 0) warnings.push(`Challan ${c.bsrCode} / ${c.depositDate} / ${c.challanSerial} has ${money(new Prisma.Decimal(c.unallocated))} of TDS no deduction is matched to`);
    }
    const noPan = deductees.filter((d) => d.reason === 'C');
    if (noPan.length) warnings.push(`${noPan.length} deduction${noPan.length === 1 ? ' is' : 's are'} at the higher rate for a deductee with no PAN (section 206AA): record the supplier's PAN if they have one`);

    // Form 16A: one per supplier for the quarter.
    const issuedOf = new Map(issued.map((f) => [f.supplierId, f]));
    const bySupplier = new Map<string, { supplierId: string; supplierName: string; pan: string | null; tds: Prisma.Decimal }>();
    for (const d of deductees) {
      const s = bySupplier.get(d.supplierId) ?? { supplierId: d.supplierId, supplierName: d.supplierName, pan: d.pan, tds: ZERO };
      s.tds = s.tds.add(d.tds);
      bySupplier.set(d.supplierId, s);
    }
    const form16a = [...bySupplier.values()]
      .sort((a, b) => a.supplierName.localeCompare(b.supplierName))
      .map((s) => {
        const f = issuedOf.get(s.supplierId);
        return { ...s, tds: s.tds.toFixed(2), certificate: f ? { id: f.id, certificateNumber: f.certificateNumber, issuedOn: iso(f.issuedOn), sentOn: f.sentOn ? iso(f.sentOn) : null, remarks: f.remarks } : null };
      });

    const totals = deductees.reduce((t, d) => ({ amount: t.amount.add(d.amount), tds: t.tds.add(d.tds), deposited: t.deposited.add(d.deposited) }), { amount: ZERO, tds: ZERO, deposited: ZERO });
    return {
      fiscalYear: query.fiscalYear,
      quarter,
      assessmentYear: assessmentYearOf(query.fiscalYear),
      period: { from, to },
      dueDate: form26qDueDate(query.fiscalYear, quarter),
      form16aDueDate: form16aDueDate(query.fiscalYear, quarter),
      deductor: { name: company?.companyName ?? '', address: company?.address ?? null, tan: settings?.tan ?? null, pan: settings?.pan ?? null },
      challans: challanRows,
      deductees,
      totals: { deductions: deductees.length, amount: totals.amount.toFixed(2), tds: totals.tds.toFixed(2), deposited: totals.deposited.toFixed(2) },
      form16a,
      warnings,
    };
  }

  async form26qCsv(companyId: string, query: { fiscalYear: string; quarter: number }) {
    const report = await this.form26q(companyId, query);
    return { filename: `form-26q-${report.fiscalYear}-q${report.quarter}.csv`, content: form26qCsv(report.deductees) };
  }

  /** Records the Form 16A issued to a supplier for a quarter (its TRACES certificate number), or changes it. */
  async recordForm16a(user: RequestUser, companyId: string, input: Form16aInput) {
    if (!isFiscalYear(input.fiscalYear)) throw new BadRequestException(`${input.fiscalYear} is not a financial year, e.g. 2026-27`);
    if (![1, 2, 3, 4].includes(input.quarter)) throw new BadRequestException('The quarter is 1 (April to June) to 4 (January to March)');
    const certificateNumber = input.certificateNumber?.trim().toUpperCase();
    if (!certificateNumber || !/^[A-Z0-9]{1,20}$/.test(certificateNumber)) throw new BadRequestException('Give the certificate number TRACES printed on the Form 16A');
    const issuedOn = day(input.issuedOn);
    const sentOn = input.sentOn ? day(input.sentOn) : null;
    if (sentOn && sentOn < issuedOn) throw new BadRequestException('A certificate is sent on or after the day it was issued');
    const supplier = await this.prisma.supplier.findFirst({ where: { id: input.supplierId, companyId }, select: { id: true, supplierName: true } });
    if (!supplier) throw new NotFoundException('Supplier not found');
    const key = { companyId_supplierId_fiscalYear_quarter: { companyId, supplierId: supplier.id, fiscalYear: input.fiscalYear, quarter: input.quarter } };
    const data = { certificateNumber, issuedOn, sentOn, remarks: input.remarks?.trim() || null, updatedById: user.id };
    const saved = await this.prisma.tdsForm16a.upsert({ where: key, create: { companyId, supplierId: supplier.id, fiscalYear: input.fiscalYear, quarter: input.quarter, ...data, createdById: user.id }, update: data });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TDS_FORM16A', entityId: saved.id, newValues: { supplier: supplier.supplierName, fiscalYear: input.fiscalYear, quarter: input.quarter, certificateNumber, issuedOn: iso(issuedOn), sentOn: sentOn ? iso(sentOn) : null } });
    return { id: saved.id, supplierId: supplier.id, fiscalYear: saved.fiscalYear, quarter: saved.quarter, certificateNumber: saved.certificateNumber, issuedOn: iso(saved.issuedOn), sentOn: saved.sentOn ? iso(saved.sentOn) : null, remarks: saved.remarks };
  }

  async removeForm16a(user: RequestUser, companyId: string, id: string) {
    const found = await this.prisma.tdsForm16a.findFirst({ where: { id, companyId }, select: { id: true, certificateNumber: true } });
    if (!found) throw new NotFoundException('Form 16A record not found');
    await this.prisma.tdsForm16a.delete({ where: { id: found.id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'TDS_FORM16A', entityId: found.id, oldValues: { certificateNumber: found.certificateNumber } });
    return { id: found.id };
  }
}
