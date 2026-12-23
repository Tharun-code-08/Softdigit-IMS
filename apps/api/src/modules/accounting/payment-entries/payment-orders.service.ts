import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, GlAccountType, PaymentAllocationDocType, PaymentEntryType, Prisma, SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { baseCurrencyFor } from '../../../common/utils/base-currency';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { assertBaseCurrencyBill, baseCurrencyBillWhere } from '../posting/document-fx';
import { supplierBillOpenBalance } from '../../../common/utils/invoice-balance';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { reportCsvCell } from '../../reports/report-csv';
import { DocumentNumberService } from '../../stock/document-number.service';
import { toLedgerHttpError } from '../ledger/ledger-posting.service';
import { PaymentEntryService } from './payment-entry.service';

export const MAX_ORDER_LINES = 200;
const ZERO = new Prisma.Decimal(0);
const OPEN_BILL = [SupplierBillStatus.ISSUED, SupplierBillStatus.PARTIALLY_PAID];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
const withLines = { lines: { orderBy: { id: 'asc' } } } satisfies Prisma.PaymentOrderInclude;
type OrderWithLines = Prisma.PaymentOrderGetPayload<{ include: typeof withLines }>;

export type CreatePaymentOrderInput = {
  shopId?: string;
  postingDate?: string;
  method: string;
  accountId?: string;
  remarks?: string;
  lines: { supplierBillId: string; amount?: number }[];
};

/**
 * Payment orders: supplier bills picked to pay in one go. A draft order can be
 * changed only by cancelling it; submitting it makes one PAY payment entry per
 * supplier, allocated to that supplier's bills, all in one transaction (every
 * supplier is paid or none is). Its CSV is the bank upload file.
 */
@Injectable()
export class PaymentOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly entries: PaymentEntryService,
  ) {}

  // ---------------------------------------------------------------- reads

  /** Supplier bills with something left to pay, oldest due first, and any draft order each is already in. */
  async payable(companyId: string, supplierId?: string) {
    const bills = await this.prisma.supplierBillHeader.findMany({
      // Orders pay through payment entries, in the base currency: foreign-currency bills are paid on their own (6.1c).
      where: { shop: { companyId }, supplierId, status: { in: OPEN_BILL }, ...baseCurrencyBillWhere(await baseCurrencyFor(this.prisma, companyId)) },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { billDate: 'asc' }],
      take: 500,
      select: {
        id: true,
        billNumber: true,
        supplierInvoiceNumber: true,
        billDate: true,
        dueDate: true,
        shopId: true,
        supplierId: true,
        totalValue: true,
        paidValue: true,
        debitedValue: true,
        tdsAmount: true,
        supplier: { select: { supplierName: true } },
        paymentOrderLines: { where: { order: { status: 'DRAFT' } }, select: { order: { select: { orderNumber: true } } } },
      },
    });
    return bills
      .map((b) => ({
        supplierBillId: b.id,
        billNumber: b.billNumber,
        supplierInvoiceNumber: b.supplierInvoiceNumber,
        billDate: iso(b.billDate),
        dueDate: b.dueDate ? iso(b.dueDate) : null,
        supplierId: b.supplierId,
        supplierName: b.supplier.supplierName,
        open: supplierBillOpenBalance(b).toFixed(2),
        inDraftOrder: b.paymentOrderLines[0]?.order.orderNumber ?? null,
      }))
      .filter((b) => Number(b.open) > 0);
  }

  async list(companyId: string) {
    const orders = await this.prisma.paymentOrder.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 100, include: withLines });
    return orders.map(({ lines, ...o }) => ({
      ...o,
      total: lines.reduce((s, l) => s.add(l.amount), ZERO).toFixed(2),
      bills: lines.length,
      suppliers: new Set(lines.map((l) => l.supplierId)).size,
    }));
  }

  /** An order with its bills grouped by supplier, and each supplier's payment entry once submitted. */
  async get(companyId: string, id: string) {
    const order = await this.prisma.paymentOrder.findFirst({ where: { id, companyId }, include: withLines });
    if (!order) throw new NotFoundException('Payment order not found');
    return this.view(order);
  }

  /** The bank upload file: one row per supplier with their bank details and what they are paid. */
  async csv(companyId: string, id: string): Promise<{ filename: string; content: string }> {
    const order = await this.get(companyId, id);
    const header = ['Supplier', 'Account holder', 'Bank', 'Account number', 'IFSC', 'Amount', 'Bills', 'Payment entry', 'Reference'];
    const rows = order.suppliers.map((s) => [
      s.supplierName,
      s.bank.accountName ?? s.supplierName,
      s.bank.bankName ?? '',
      s.bank.accountNumber ?? '',
      s.bank.ifsc ?? '',
      s.total,
      s.bills.map((b) => b.supplierInvoiceNumber || b.billNumber).join(' '),
      s.paymentEntryNumber ?? '',
      order.orderNumber,
    ]);
    const content = `${[header, ...rows].map((row) => row.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n`;
    return { filename: `${order.orderNumber.replace(/[^A-Za-z0-9._-]/g, '_')}.csv`, content };
  }

  // ---------------------------------------------------------------- writes

  async create(user: RequestUser, companyId: string, dto: CreatePaymentOrderInput) {
    if (!dto.lines.length) throw new BadRequestException('Pick at least one bill to pay');
    if (dto.lines.length > MAX_ORDER_LINES) throw new BadRequestException(`A payment order pays at most ${MAX_ORDER_LINES} bills`);
    if (new Set(dto.lines.map((l) => l.supplierBillId)).size !== dto.lines.length) throw new BadRequestException('A bill appears twice');
    const method = dto.method.trim();
    if (!method) throw new BadRequestException('Give the payment method');

    const id = await this.run(async (tx) => {
      const lines: Prisma.PaymentOrderLineCreateManyOrderInput[] = [];
      let firstShop: string | null = null;
      const bills = await tx.supplierBillHeader.findMany({ where: { id: { in: dto.lines.map((l) => l.supplierBillId) }, shop: { companyId } } });
      const billById = new Map(bills.map((b) => [b.id, b]));
      for (const line of dto.lines) {
        const bill = billById.get(line.supplierBillId);
        if (!bill) throw new NotFoundException('Supplier bill not found');
        assertShopScope(user, bill.shopId);
        if (!OPEN_BILL.includes(bill.status as (typeof OPEN_BILL)[number])) throw new BadRequestException(`Bill ${bill.billNumber} is ${bill.status.toLowerCase().replace('_', ' ')}`);
        await assertBaseCurrencyBill(tx, bill, 'A payment order');
        const open = supplierBillOpenBalance(bill);
        const amount = line.amount === undefined ? open : new Prisma.Decimal(line.amount).toDecimalPlaces(2);
        if (amount.lte(0) || amount.gt(open)) throw new BadRequestException(`Bill ${bill.billNumber} has ${open.toFixed(2)} left to pay`);
        firstShop ??= bill.shopId;
        lines.push({ companyId, supplierBillId: bill.id, supplierId: bill.supplierId, amount });
      }
      const shopId = dto.shopId ?? user.shopId ?? firstShop!;
      const shop = await tx.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } });
      if (!shop) throw new BadRequestException('Shop not found in this company');
      assertShopScope(user, shopId);
      if (dto.accountId) {
        const account = await tx.glAccount.findFirst({
          where: { id: dto.accountId, companyId, isGroup: false, isActive: true, isFrozen: false, accountType: { in: [GlAccountType.CASH, GlAccountType.BANK] } },
          select: { id: true },
        });
        if (!account) throw new BadRequestException('Choose an active cash or bank account');
      }
      const postingDate = dto.postingDate ? dateOnly(dto.postingDate) : await this.today(tx, companyId);
      const order = await tx.paymentOrder.create({
        data: {
          companyId,
          shopId,
          orderNumber: await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'PORD', date: postingDate }),
          postingDate,
          method,
          accountId: dto.accountId ?? null,
          remarks: dto.remarks?.trim() || null,
          createdById: user.id,
          lines: { createMany: { data: lines } },
        },
      });
      const total = lines.reduce((s, l) => s.add(l.amount as Prisma.Decimal), ZERO);
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'PAYMENT_ORDER', entityId: order.id, newValues: { orderNumber: order.orderNumber, bills: lines.length, total: total.toFixed(2) } }, tx);
      return order.id;
    });
    return this.get(companyId, id);
  }

  /** Pay the order: one payment entry per supplier, allocated to its bills (waiting for approval at or above the threshold). */
  async submit(user: RequestUser, companyId: string, id: string, approverId?: string) {
    await this.run(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payment_orders WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.paymentOrder.findFirst({ where: { id, companyId }, include: withLines });
      if (!order) throw new NotFoundException('Payment order not found');
      if (order.status !== 'DRAFT') throw new ConflictException(`The payment order is ${order.status.toLowerCase()}`);
      assertShopScope(user, order.shopId);

      const bySupplier = new Map<string, typeof order.lines>();
      for (const line of order.lines) bySupplier.set(line.supplierId, [...(bySupplier.get(line.supplierId) ?? []), line]);
      const entries: string[] = [];
      for (const [supplierId, lines] of bySupplier) {
        const amount = lines.reduce((s, l) => s.add(l.amount), ZERO);
        const entry = await this.entries.createInTx(tx, user, companyId, {
          paymentType: PaymentEntryType.PAY,
          partyId: supplierId,
          shopId: order.shopId,
          postingDate: iso(order.postingDate),
          method: order.method,
          accountId: order.accountId ?? undefined,
          amount: amount.toNumber(),
          reference: order.orderNumber,
          remarks: order.remarks ?? `Payment order ${order.orderNumber}`,
          allocations: lines.map((l) => ({ documentType: PaymentAllocationDocType.SUPPLIER_BILL, documentId: l.supplierBillId, amount: l.amount.toNumber() })),
          approverId,
        });
        await tx.paymentOrderLine.updateMany({ where: { orderId: order.id, supplierId }, data: { paymentEntryId: entry.id } });
        entries.push(entry.entryNumber);
      }
      await tx.paymentOrder.update({ where: { id: order.id }, data: { status: 'SUBMITTED', submittedAt: new Date(), submittedById: user.id } });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PAYMENT_ORDER', entityId: order.id, newValues: { status: 'SUBMITTED', paymentEntries: entries } }, tx);
    }, 60_000);
    return this.get(companyId, id);
  }

  async cancel(user: RequestUser, companyId: string, id: string) {
    const moved = await this.prisma.paymentOrder.updateMany({ where: { id, companyId, status: 'DRAFT' }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    if (moved.count !== 1) throw new ConflictException('Only a draft payment order can be cancelled');
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PAYMENT_ORDER', entityId: id, newValues: { status: 'CANCELLED' } });
    return this.get(companyId, id);
  }

  // ---------------------------------------------------------------- internals

  private async view(order: OrderWithLines) {
    const { lines, ...rest } = order;
    const supplierIds = [...new Set(lines.map((l) => l.supplierId))];
    const entryIds = [...new Set(lines.map((l) => l.paymentEntryId).filter((v): v is string => Boolean(v)))];
    const [suppliers, bills, entries, account] = await Promise.all([
      this.prisma.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: {
          id: true,
          supplierName: true,
          bankName: true,
          accountNumber: true,
          routingNumber: true,
          legacyBankAccounts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 1, select: { accountName: true, bankName: true, accountNumber: true, ifsc: true } },
        },
      }),
      this.prisma.supplierBillHeader.findMany({ where: { id: { in: lines.map((l) => l.supplierBillId) } }, select: { id: true, billNumber: true, supplierInvoiceNumber: true, dueDate: true } }),
      entryIds.length ? this.prisma.paymentEntry.findMany({ where: { id: { in: entryIds } }, select: { id: true, entryNumber: true, status: true } }) : [],
      order.accountId ? this.prisma.glAccount.findUnique({ where: { id: order.accountId }, select: { name: true } }) : null,
    ]);
    const billOf = new Map(bills.map((b) => [b.id, b]));
    const entryOf = new Map(entries.map((e) => [e.id, e]));
    const total = lines.reduce((s, l) => s.add(l.amount), ZERO);
    return {
      ...rest,
      accountName: account?.name ?? null,
      total: total.toFixed(2),
      suppliers: supplierIds.map((supplierId) => {
        const supplier = suppliers.find((s) => s.id === supplierId);
        const own = lines.filter((l) => l.supplierId === supplierId);
        const entry = own[0]?.paymentEntryId ? entryOf.get(own[0].paymentEntryId) : undefined;
        const bank = supplier?.legacyBankAccounts[0];
        return {
          supplierId,
          supplierName: supplier?.supplierName ?? 'Unknown',
          bank: {
            accountName: bank?.accountName ?? null,
            bankName: bank?.bankName ?? supplier?.bankName ?? null,
            accountNumber: bank?.accountNumber ?? supplier?.accountNumber ?? null,
            ifsc: bank?.ifsc ?? supplier?.routingNumber ?? null,
          },
          total: own.reduce((s, l) => s.add(l.amount), ZERO).toFixed(2),
          paymentEntryId: entry?.id ?? null,
          paymentEntryNumber: entry?.entryNumber ?? null,
          paymentEntryStatus: entry?.status ?? null,
          bills: own.map((l) => {
            const bill = billOf.get(l.supplierBillId);
            return {
              lineId: l.id,
              supplierBillId: l.supplierBillId,
              billNumber: bill?.billNumber ?? '',
              supplierInvoiceNumber: bill?.supplierInvoiceNumber ?? null,
              dueDate: bill?.dueDate ? iso(bill.dueDate) : null,
              amount: l.amount.toFixed(2),
            };
          }),
        };
      }),
    };
  }

  private async today(tx: Prisma.TransactionClient, companyId: string): Promise<Date> {
    const regional = await tx.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }

  private async run<T>(work: (tx: Prisma.TransactionClient) => Promise<T>, timeout = 30_000): Promise<T> {
    try {
      return await this.prisma.$transaction(work, { timeout, maxWait: 10_000 });
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }
}
