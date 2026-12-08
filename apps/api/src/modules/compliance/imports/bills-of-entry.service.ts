import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingBooksStatus, AuditAction, BillOfEntryStatus, GlAccountType, GlRootType, Prisma, SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { roundMoney } from '../../../common/utils/money';
import { assertShopScope, shopListWhere } from '../../../common/utils/shop-scope';
import { shopToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { documentRate } from '../../accounting/posting/document-fx';
import { DocumentVoucherService } from '../../accounting/posting/document-voucher.service';
import { itemTaxFor, loadHsnRates } from '../../../common/tax/item-tax';
import { shopGstin } from '../../../common/tax/lut';
import { billOfEntryHeader, billOfEntryVoucherLines, buildBillOfEntryLines, type BillOfEntryLineInput } from './bill-of-entry-lines';

type Tx = Prisma.TransactionClient;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (v: string) => new Date(`${v.slice(0, 10)}T00:00:00.000Z`);

export const BILL_OF_ENTRY_SOURCE = 'BILL_OF_ENTRY';

export type BillOfEntryInput = {
  shopId: string;
  number: string;
  date: string;
  portCode: string;
  supplierBillId?: string | null;
  supplierId?: string | null;
  sezGstin?: string | null;
  dutyAccountId?: string | null;
  payableAccountId?: string | null;
  remarks?: string | null;
  lines: BillOfEntryLineInput[];
};

export type BillOfEntryListQuery = { from?: string; to?: string; shopId?: string; status?: BillOfEntryStatus; take?: number };

/** Accounts a duty may be charged to: expense or asset accounts, not control, tax, stock, bank or cash accounts. */
const NOT_FOR_DUTY = new Set<GlAccountType>([
  GlAccountType.RECEIVABLE,
  GlAccountType.PAYABLE,
  GlAccountType.BANK,
  GlAccountType.CASH,
  GlAccountType.TAX,
  GlAccountType.STOCK,
  GlAccountType.STOCK_RECEIVED_NOT_BILLED,
  GlAccountType.TEMPORARY,
]);

/** A bill of entry with the same port and number this close in date is the same one. */
const DUPLICATE_WITHIN_DAYS = 365;
const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);

const detailInclude = {
  lines: { orderBy: { lineNo: 'asc' } },
  shop: { select: { id: true, shopName: true } },
  supplier: { select: { id: true, supplierName: true } },
  supplierBill: { select: { id: true, billNumber: true, supplierInvoiceNumber: true, billDate: true, currency: true, totalValue: true } },
  dutyAccount: { select: { id: true, code: true, name: true } },
  payableAccount: { select: { id: true, code: true, name: true } },
} satisfies Prisma.BillOfEntryInclude;

/**
 * Bills of entry (slice 9.4): the customs documents for imported goods. Each is posted when recorded (Dr Input IGST and
 * Cess for the credit that may be taken, Dr the duty account for the duty and any blocked credit, Cr Customs Duty
 * Payable or the bank it was paid from) and voided rather than changed. Its IGST and cess are GSTR-3B 4(A)(1). Reading
 * needs compliance:read; recording or voiding one, compliance:write.
 */
@Injectable()
export class BillsOfEntryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vouchers: DocumentVoucherService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser, companyId: string, query: BillOfEntryListQuery) {
    if (query.shopId) assertShopScope(user, query.shopId);
    const rows = await this.prisma.billOfEntry.findMany({
      where: {
        companyId,
        shop: shopListWhere(user),
        ...(query.shopId ? { shopId: query.shopId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.from || query.to ? { date: { ...(query.from ? { gte: day(query.from) } : {}), ...(query.to ? { lte: day(query.to) } : {}) } } : {}),
      },
      include: { shop: { select: { id: true, shopName: true } }, supplier: { select: { id: true, supplierName: true } }, supplierBill: { select: { id: true, billNumber: true } } },
      orderBy: [{ date: 'desc' }, { number: 'desc' }],
      take: query.take ?? 100,
    });
    return rows.map((r) => ({ ...r, date: iso(r.date) }));
  }

  async get(user: RequestUser, companyId: string, id: string) {
    const boe = await this.prisma.billOfEntry.findFirst({ where: { id, companyId }, include: detailInclude });
    if (!boe) throw new NotFoundException('Bill of entry not found');
    assertShopScope(user, boe.shopId);
    const vouchers = await this.prisma.glVoucher.findMany({
      where: { companyId, sourceType: BILL_OF_ENTRY_SOURCE, sourceId: id },
      select: { id: true, reference: true, sourceEvent: true, postingDate: true },
      orderBy: { createdAt: 'asc' },
    });
    return { ...boe, date: iso(boe.date), vouchers: vouchers.map((v) => ({ ...v, postingDate: iso(v.postingDate) })) };
  }

  /**
   * What a bill of entry for an import bill's goods starts from: its shop and supplier, and a line per bill line with
   * its HSN code and quantity, its value in rupees (customs assess their own: often more, with freight and insurance)
   * and the GST rate of its HSN code (else its product's). The customs duty is left for the bill of entry to give.
   */
  async draftFromBill(user: RequestUser, companyId: string, billId: string) {
    const bill = await this.prisma.supplierBillHeader.findFirst({
      where: { id: billId, shop: { companyId } },
      select: {
        id: true,
        billNumber: true,
        supplierInvoiceNumber: true,
        billDate: true,
        shopId: true,
        status: true,
        isImport: true,
        reverseCharge: true,
        currency: true,
        fxRateUsed: true,
        supplier: { select: { id: true, supplierName: true } },
        totalIgst: true,
        totalCgst: true,
        totalSgst: true,
        totalCess: true,
        items: { orderBy: { lineNo: 'asc' }, select: { description: true, hsnCode: true, quantity: true, uom: true, taxableValue: true, product: { select: { hsnCode: true, gstRate: true, description: true, productCode: true } } } },
        billsOfEntry: { where: { status: BillOfEntryStatus.POSTED }, select: { id: true, number: true, date: true } },
      },
    });
    if (!bill) throw new NotFoundException('Supplier bill not found');
    assertShopScope(user, bill.shopId);
    this.assertImportBill(bill);
    const rates = await loadHsnRates(this.prisma, companyId);
    const rate = documentRate(bill);
    return {
      shopId: bill.shopId,
      supplierBill: { id: bill.id, billNumber: bill.billNumber, supplierInvoiceNumber: bill.supplierInvoiceNumber, billDate: iso(bill.billDate), currency: bill.currency },
      supplier: bill.supplier,
      billsOfEntry: bill.billsOfEntry.map((b) => ({ ...b, date: iso(b.date) })),
      lines: bill.items.map((item) => {
        const hsnCode = item.hsnCode ?? item.product?.hsnCode ?? null;
        const tax = itemTaxFor(rates, { hsnCode, productRate: item.product?.gstRate ?? null });
        return {
          // A goods-receipt bill's lines keep no description of their own: the product's is used.
          description: item.description?.trim() || item.product?.description?.trim() || item.product?.productCode || 'Imported goods',
          hsnCode,
          quantity: item.quantity.toString(),
          uom: item.uom,
          assessableValue: roundMoney(item.taxableValue.mul(rate)).toFixed(2),
          customsDuty: '0.00',
          gstRate: tax.gstRate.toString(),
        };
      }),
    };
  }

  async create(user: RequestUser, companyId: string, input: BillOfEntryInput) {
    const id = await this.prisma.$transaction(async (tx) => {
      assertShopScope(user, input.shopId);
      const shop = await shopGstin(tx, input.shopId);
      if (shop.companyId !== companyId) throw new NotFoundException('Shop not found');
      if (!shop.gstin) throw new BadRequestException("The shop has no GSTIN: the credit on a bill of entry is the importer's, under its GSTIN");
      const header = billOfEntryHeader(input);
      if (!/^\d{4}-\d{2}-\d{2}/.test(input.date ?? '') || Number.isNaN(Date.parse(input.date.slice(0, 10)))) throw new BadRequestException(`${input.date} is not a date`);
      const date = day(input.date);
      if (date > (await shopToday(tx, input.shopId))) throw new BadRequestException('A bill of entry cannot be dated in the future');
      const { rows, totals } = buildBillOfEntryLines(input.lines);

      let supplierId = input.supplierId ?? null;
      let supplierBillId: string | null = null;
      if (input.supplierBillId) {
        const bill = await tx.supplierBillHeader.findFirst({
          where: { id: input.supplierBillId, shop: { companyId } },
          select: { id: true, billNumber: true, shopId: true, supplierId: true, status: true, isImport: true, reverseCharge: true, totalIgst: true, totalCgst: true, totalSgst: true, totalCess: true },
        });
        if (!bill) throw new NotFoundException('Supplier bill not found');
        assertShopScope(user, bill.shopId);
        this.assertImportBill(bill);
        supplierId = bill.supplierId;
        supplierBillId = bill.id;
      }
      if (supplierId) {
        const supplier = await tx.supplier.findFirst({ where: { id: supplierId, companyId, deletedAt: null }, select: { id: true } });
        if (!supplier) throw new NotFoundException('Supplier not found');
      }

      // One posted bill of entry per port and number within a year either side of its date (customs numbers do not repeat
      // at a port that soon): the same one with a mistyped date would take its credit twice. Two recording it at once are
      // taken in turn.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bill-of-entry:${companyId}:${header.portCode}:${header.number}`}, 0))`;
      const duplicate = await tx.billOfEntry.findFirst({
        where: { companyId, portCode: header.portCode, number: header.number, status: BillOfEntryStatus.POSTED, date: { gte: addDays(date, -DUPLICATE_WITHIN_DAYS), lte: addDays(date, DUPLICATE_WITHIN_DAYS) } },
        select: { id: true, date: true },
      });
      if (duplicate) {
        throw new ConflictException(
          iso(duplicate.date) === iso(date)
            ? `Bill of entry ${header.number} of ${iso(date)} at ${header.portCode} is already recorded`
            : `Bill of entry ${header.number} at ${header.portCode} is already recorded, dated ${iso(duplicate.date)}. If that date is wrong, void it and record it again`,
        );
      }

      const books = await tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
      const active = books?.status === AccountingBooksStatus.ACTIVE;
      const accounts = active ? await this.accounts(tx, companyId, input) : { dutyAccountId: null, payableAccountId: null };

      const created = await tx.billOfEntry.create({
        data: {
          companyId,
          shopId: input.shopId,
          gstin: shop.gstin,
          number: header.number,
          date,
          portCode: header.portCode,
          sezGstin: header.sezGstin,
          supplierId,
          supplierBillId,
          ...totals,
          ...accounts,
          remarks: input.remarks?.trim() || null,
          createdById: user.id,
          updatedById: user.id,
          lines: { create: rows.map((row) => ({ ...row, companyId })) },
        },
      });
      if (accounts.dutyAccountId && accounts.payableAccountId) {
        await this.vouchers.post(tx, {
          shopId: input.shopId,
          sourceType: BILL_OF_ENTRY_SOURCE,
          sourceId: created.id,
          sourceEvent: 'POST',
          postingDate: date,
          reference: `BOE ${header.number}`,
          description: `Bill of entry ${header.number} of ${iso(date)} at ${header.portCode}`,
          createdById: user.id,
          lines: billOfEntryVoucherLines({ shopId: input.shopId, rows, dutyAccountId: accounts.dutyAccountId, payableAccountId: accounts.payableAccountId, remarks: `Bill of entry ${header.number}` }),
        });
      }
      return created.id;
    });
    const boe = await this.get(user, companyId, id);
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'BILL_OF_ENTRY',
      entityId: id,
      newValues: { number: boe.number, date: boe.date, portCode: boe.portCode, gstin: boe.gstin, customsDuty: boe.customsDuty.toFixed(2), igst: boe.igst.toFixed(2), cess: boe.cess.toFixed(2), supplierBillId: boe.supplierBillId },
    });
    return boe;
  }

  /** Voids a bill of entry: its voucher is reversed (dated today), and its credit leaves GSTR-3B. */
  async void(user: RequestUser, companyId: string, id: string, reason: string) {
    const why = reason?.trim();
    if (!why) throw new BadRequestException('Say why the bill of entry is voided');
    await this.prisma.$transaction(async (tx) => {
      const boe = await tx.billOfEntry.findFirst({ where: { id, companyId }, select: { id: true, shopId: true, number: true, status: true } });
      if (!boe) throw new NotFoundException('Bill of entry not found');
      assertShopScope(user, boe.shopId);
      if (boe.status === BillOfEntryStatus.VOID) throw new ConflictException(`Bill of entry ${boe.number} is already void`);
      await this.vouchers.reverseOrMirror(tx, {
        shopId: boe.shopId,
        sourceType: BILL_OF_ENTRY_SOURCE,
        sourceId: boe.id,
        originalEvent: 'POST',
        event: 'VOID',
        reference: `BOE ${boe.number}`,
        description: `Bill of entry ${boe.number} voided: ${why}`.slice(0, 500),
        createdById: user.id,
        // One recorded before the books were active had no voucher: nothing to undo.
        lines: async () => [],
      });
      const moved = await tx.billOfEntry.updateMany({ where: { id, status: BillOfEntryStatus.POSTED }, data: { status: BillOfEntryStatus.VOID, voidReason: why, voidedAt: new Date(), updatedById: user.id } });
      if (moved.count !== 1) throw new ConflictException('The bill of entry changed meanwhile; refresh');
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BILL_OF_ENTRY', entityId: id, newValues: { status: BillOfEntryStatus.VOID, reason: why } });
    return this.get(user, companyId, id);
  }

  /**
   * An import bill a bill of entry can clear: an import of goods, not void, and carrying no GST itself. A bill in a
   * foreign currency could carry IGST before slice 9.4 (and became an import then): its credit is taken from the bill, so
   * a bill of entry on it would take the same credit again.
   */
  private assertImportBill(bill: {
    billNumber: string;
    status: SupplierBillStatus;
    isImport: boolean;
    reverseCharge: boolean;
    totalIgst: Prisma.Decimal;
    totalCgst: Prisma.Decimal;
    totalSgst: Prisma.Decimal;
    totalCess: Prisma.Decimal;
  }) {
    if (bill.status === SupplierBillStatus.VOID) throw new BadRequestException(`Supplier bill ${bill.billNumber} is void`);
    if (!bill.isImport) throw new BadRequestException(`Supplier bill ${bill.billNumber} is not an import: a bill of entry clears goods bought from a supplier outside India`);
    if (bill.reverseCharge) throw new BadRequestException(`Supplier bill ${bill.billNumber} is an import of services (reverse charge): a bill of entry is for goods`);
    const gst = bill.totalIgst.add(bill.totalCgst).add(bill.totalSgst).add(bill.totalCess);
    if (gst.gt(0)) {
      throw new BadRequestException(`Supplier bill ${bill.billNumber} carries GST of ${gst.toFixed(2)}, which is taken as credit from the bill: a bill of entry on it would take the credit again`);
    }
  }

  /**
   * The accounts the voucher posts to: the duty to the account given, else Customs Duty (an expense or asset account,
   * for duty capitalised with an asset); customs paid from the account given, else owed in Customs Duty Payable (a
   * plain liability account, or a bank or cash account).
   */
  private async accounts(tx: Tx, companyId: string, input: Pick<BillOfEntryInput, 'dutyAccountId' | 'payableAccountId'>) {
    const select = { id: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true, isFrozen: true } as const;
    const find = (id: string | null | undefined, key: string) =>
      tx.glAccount.findFirst({ where: id ? { id, companyId } : { companyId, templateKey: key }, select });
    const [duty, payable] = await Promise.all([find(input.dutyAccountId, 'customs_duty'), find(input.payableAccountId, 'customs_duty_payable')]);
    if (!duty) throw new BadRequestException(input.dutyAccountId ? 'The duty account was not found' : 'The chart has no Customs Duty account: choose the account the duty is charged to');
    if (!payable) throw new BadRequestException(input.payableAccountId ? 'The payable account was not found' : 'The chart has no Customs Duty Payable account: choose the account customs was paid from or is owed in');
    for (const account of [duty, payable]) {
      if (account.isGroup || !account.isActive || account.isFrozen) throw new BadRequestException(`${account.name} cannot be posted to`);
    }
    if ((duty.rootType !== GlRootType.EXPENSE && duty.rootType !== GlRootType.ASSET) || (duty.accountType && NOT_FOR_DUTY.has(duty.accountType))) {
      throw new BadRequestException(`Charge the duty to an expense or asset account, not ${duty.name}`);
    }
    const paidFrom = payable.accountType === GlAccountType.BANK || payable.accountType === GlAccountType.CASH;
    // Owed in a liability account of no special kind, as Customs Duty Payable is: not a party (payable), tax, stock received
    // not billed or temporary account.
    const owedIn = payable.rootType === GlRootType.LIABILITY && payable.accountType === null;
    if (!paidFrom && !owedIn) throw new BadRequestException(`Customs is paid from a bank or cash account or owed in a plain liability account (one with no account type), not ${payable.name}`);
    return { dutyAccountId: duty.id, payableAccountId: payable.id };
  }
}
