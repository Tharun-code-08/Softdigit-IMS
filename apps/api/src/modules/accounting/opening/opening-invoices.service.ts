import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditAction, GlPartyType, InvoiceKind, InvoiceStatus, Prisma, SupplierBillStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { AuditService } from '../../audit/audit.service';
import { DocumentNumberService } from '../../stock/document-number.service';
import { supplierInvoiceKey } from '../../supplier-bills/supplier-bill-lines';
import { assertBooksActive } from '../core/books-guards';
import { toLedgerHttpError } from '../ledger/ledger-posting.service';
import { DocumentVoucherService } from '../posting/document-voucher.service';
import { checkRows, MAX_OPENING_ROWS, summarize, type CheckedRow, type OpeningKind, type OpeningParty, type OpeningRowInput } from './opening-invoices';

const day = (d: Date) => d.toISOString().slice(0, 10);
const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

/**
 * Opening invoices and bills (accounting roadmap 8.2d). Each row becomes a real
 * invoice (or supplier bill) dated as in the previous system, with no lines or
 * tax, for what was still owed on it. Its voucher is dated the books' start:
 * Dr Debtors (the customer) / Cr Temporary Opening, or Dr Temporary Opening /
 * Cr Creditors (the supplier). Payments, credit notes, dunning and aging then
 * treat it like any other, and voiding it reverses the voucher. It is left out
 * of the GST registers, the sales reports and gross profit, and of the opening
 * balance tool's customer and supplier sections.
 */
@Injectable()
export class OpeningInvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vouchers: DocumentVoucherService,
    private readonly numbers: DocumentNumberService,
  ) {}

  /** Every row checked, with what it resolves to; nothing is written. */
  async preview(user: RequestUser, companyId: string, input: { kind: OpeningKind; rows: OpeningRowInput[] }) {
    const db = this.prisma as unknown as Prisma.TransactionClient;
    const { booksStart, rows } = await this.check(db, user, companyId, input);
    return { kind: input.kind, booksStart, blocker: await this.periodBlocker(db, companyId, booksStart), summary: summarize(rows), rows: rows.map(publicRow) };
  }

  /** Why nothing can be posted on the books start (its period closed or locked), so the preview says so before the upload. */
  private async periodBlocker(db: Prisma.TransactionClient, companyId: string, booksStart: string): Promise<string | null> {
    const on = asDate(booksStart);
    const period = await db.accountingPeriod.findFirst({ where: { companyId, startDate: { lte: on }, endDate: { gte: on } }, select: { name: true, status: true } });
    if (!period) return `No accounting period covers ${booksStart}, the books start: add its fiscal year first`;
    if (period.status !== 'OPEN') return `${period.name}, when the books start, is ${period.status.toLowerCase()}: open it on the Fiscal years page to take documents on`;
    return null;
  }

  /** All the rows taken on in one go, or none: a row with a problem refuses the upload. */
  async import(user: RequestUser, companyId: string, input: { kind: OpeningKind; rows: OpeningRowInput[] }) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // One upload at a time per company, so two cannot both take the same number.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`opening-invoices:${companyId}`}, 0))`;
          const { booksStart, base, rows } = await this.check(tx, user, companyId, input);
          const bad = rows.filter((r) => r.errors.length);
          if (bad.length) {
            throw new BadRequestException({
              message: `${bad.length} of ${rows.length} rows have problems: correct them and check the file again`,
              rows: bad.slice(0, 50).map((r) => ({ row: r.row, errors: r.errors })),
            });
          }
          const temporary = await tx.glAccount.findFirst({ where: { companyId, templateKey: 'temporary_opening' }, select: { id: true } });
          if (!temporary) throw new BadRequestException('The books have no Temporary Opening account');

          const created: { id: string; number: string; reference: string }[] = [];
          for (const row of rows) {
            created.push(input.kind === 'INVOICE' ? await this.createInvoice(tx, user, row, base, booksStart, temporary.id) : await this.createBill(tx, user, row, base, booksStart, temporary.id));
          }
          const summary = summarize(rows);
          await this.audit.logTenant(
            user,
            {
              action: AuditAction.CREATE,
              entityType: input.kind === 'INVOICE' ? 'OPENING_INVOICES' : 'OPENING_BILLS',
              entityId: created[0].id,
              newValues: { documents: created.length, total: summary.total, booksStart, numbers: created.slice(0, 100).map((c) => c.reference) },
            },
            tx,
          );
          return { kind: input.kind, booksStart, created: created.length, total: summary.total, documents: created };
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }

  /** The opening documents taken on so far, with what is still open on each. */
  async list(companyId: string, kind: OpeningKind) {
    if (kind === 'INVOICE') {
      const rows = await this.prisma.invoiceHeader.findMany({
        where: { shop: { companyId }, isOpening: true },
        orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
        take: 1000,
        select: {
          id: true, invoiceNumber: true, invoiceDate: true, dueDate: true, status: true, totalValue: true, paidValue: true, creditedValue: true, createdAt: true,
          shop: { select: { shopName: true } },
          customer: { select: { customerCode: true, customerName: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id, number: r.invoiceNumber, reference: r.invoiceNumber, date: day(r.invoiceDate), dueDate: r.dueDate ? day(r.dueDate) : null, status: r.status,
        shopName: r.shop.shopName, partyCode: r.customer.customerCode, partyName: r.customer.customerName,
        amount: r.totalValue.toFixed(2), open: r.status === InvoiceStatus.VOID ? '0.00' : r.totalValue.sub(r.paidValue).sub(r.creditedValue).toFixed(2), takenOn: r.createdAt.toISOString(),
      }));
    }
    const rows = await this.prisma.supplierBillHeader.findMany({
      where: { shop: { companyId }, isOpening: true },
      orderBy: [{ billDate: 'asc' }, { billNumber: 'asc' }],
      take: 1000,
      select: {
        id: true, billNumber: true, supplierInvoiceNumber: true, billDate: true, dueDate: true, status: true, totalValue: true, paidValue: true, debitedValue: true, tdsAmount: true, createdAt: true,
        shop: { select: { shopName: true } },
        supplier: { select: { supplierCode: true, supplierName: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id, number: r.billNumber, reference: r.supplierInvoiceNumber ?? r.billNumber, date: day(r.billDate), dueDate: r.dueDate ? day(r.dueDate) : null, status: r.status,
      shopName: r.shop.shopName, partyCode: r.supplier.supplierCode, partyName: r.supplier.supplierName,
      amount: r.totalValue.toFixed(2),
      open: r.status === SupplierBillStatus.VOID ? '0.00' : r.totalValue.sub(r.paidValue).sub(r.debitedValue).sub(r.tdsAmount).toFixed(2),
      takenOn: r.createdAt.toISOString(),
    }));
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async check(db: Prisma.TransactionClient, user: RequestUser, companyId: string, input: { kind: OpeningKind; rows: OpeningRowInput[] }) {
    if (!input.rows.length) throw new BadRequestException('The file has no rows');
    if (input.rows.length > MAX_OPENING_ROWS) throw new BadRequestException(`Take on at most ${MAX_OPENING_ROWS} rows at a time`);
    const settings = await assertBooksActive(db, companyId);
    const booksStart = day(settings.booksStartDate!);
    const shops = (await db.shop.findMany({ where: { companyId }, select: { id: true, shopNumber: true, shopName: true }, orderBy: { shopNumber: 'asc' } })).filter((s) => inScope(user, s.id));
    if (!shops.length) throw new BadRequestException('You have no shop of this company to take documents on in');

    const codes = [...new Set(input.rows.map((r) => (r.party ?? '').toString().trim()).filter(Boolean))];
    const parties = new Map<string, OpeningParty>();
    if (input.kind === 'INVOICE') {
      const customers = await db.customer.findMany({
        where: { shopId: { in: shops.map((s) => s.id) }, customerCode: { in: codes, mode: 'insensitive' } },
        select: { id: true, shopId: true, customerCode: true, customerName: true },
      });
      for (const c of customers) parties.set(`${c.shopId}:${c.customerCode.toUpperCase()}`, { id: c.id, name: c.customerName });
    } else {
      const suppliers = await db.supplier.findMany({ where: { companyId, supplierCode: { in: codes, mode: 'insensitive' } }, select: { id: true, supplierCode: true, supplierName: true } });
      for (const s of suppliers) parties.set(s.supplierCode.toUpperCase(), { id: s.id, name: s.supplierName });
    }

    const taken = new Map<string, string>();
    const numbers = [...new Set(input.rows.map((r) => (r.number ?? '').toString().trim()).filter(Boolean))];
    if (input.kind === 'INVOICE') {
      const used = await db.invoiceHeader.findMany({ where: { shopId: { in: shops.map((s) => s.id) }, invoiceNumber: { in: numbers } }, select: { shopId: true, invoiceNumber: true } });
      for (const u of used) taken.set(`${u.shopId}:${u.invoiceNumber}`, u.invoiceNumber);
    }
    const draft = checkRows(input.rows, { kind: input.kind, booksStart, shops, parties, taken, billKey: supplierInvoiceKey });
    if (input.kind === 'BILL') {
      const keys = draft.map((r) => r.key).filter((k): k is string => Boolean(k));
      const used = keys.length ? await db.supplierBillHeader.findMany({ where: { supplierInvoiceKey: { in: keys } }, select: { supplierInvoiceKey: true, billNumber: true } }) : [];
      if (used.length) {
        for (const u of used) taken.set(u.supplierInvoiceKey!, u.billNumber);
        return { booksStart, base: settings.baseCurrency, rows: checkRows(input.rows, { kind: input.kind, booksStart, shops, parties, taken, billKey: supplierInvoiceKey }) };
      }
    }
    return { booksStart, base: settings.baseCurrency, rows: draft };
  }

  private async createInvoice(tx: Prisma.TransactionClient, user: RequestUser, row: CheckedRow, base: string, booksStart: string, temporaryId: string) {
    assertShopScope(user, row.shopId);
    const amount = new Prisma.Decimal(row.amount!);
    const invoice = await tx.invoiceHeader.create({
      data: {
        invoiceNumber: row.number,
        invoiceDate: asDate(row.date!),
        dueDate: row.dueDate ? asDate(row.dueDate) : null,
        customerId: row.partyId!,
        shopId: row.shopId!,
        status: InvoiceStatus.ISSUED,
        kind: InvoiceKind.INVOICE,
        currency: base,
        totalValue: amount,
        isOpening: true,
        remarks: row.remarks ?? 'Opening balance from the previous system',
        createdById: user.id,
        updatedById: user.id,
      },
      select: { id: true },
    });
    await this.vouchers.post(tx, {
      shopId: row.shopId!,
      sourceType: 'INVOICE',
      sourceId: invoice.id,
      sourceEvent: 'POST',
      postingDate: asDate(booksStart),
      reference: row.number,
      description: `Opening invoice ${row.number} (${row.date})`,
      createdById: user.id,
      lines: [
        { key: 'debtors', shopId: row.shopId!, amount, partyType: GlPartyType.CUSTOMER, partyId: row.partyId! },
        { accountId: temporaryId, shopId: row.shopId!, amount: amount.neg() },
      ],
    });
    return { id: invoice.id, number: row.number, reference: row.number };
  }

  private async createBill(tx: Prisma.TransactionClient, user: RequestUser, row: CheckedRow, base: string, booksStart: string, temporaryId: string) {
    assertShopScope(user, row.shopId);
    const amount = new Prisma.Decimal(row.amount!);
    const billDate = asDate(row.date!);
    const billNumber = await this.numbers.nextConfiguredNumber(tx, { shopId: row.shopId!, docType: 'SBILL', date: billDate });
    const bill = await tx.supplierBillHeader.create({
      data: {
        billNumber,
        billDate,
        dueDate: row.dueDate ? asDate(row.dueDate) : null,
        shopId: row.shopId!,
        supplierId: row.partyId!,
        status: SupplierBillStatus.ISSUED,
        currency: base,
        totalValue: amount,
        taxableValue: amount,
        supplierInvoiceNumber: row.number,
        supplierInvoiceDate: billDate,
        supplierInvoiceKey: row.key,
        isOpening: true,
        remarks: row.remarks ?? 'Opening balance from the previous system',
        createdById: user.id,
        updatedById: user.id,
      },
      select: { id: true },
    });
    await this.vouchers.post(tx, {
      shopId: row.shopId!,
      sourceType: 'SUPPLIER_BILL',
      sourceId: bill.id,
      sourceEvent: 'POST',
      postingDate: asDate(booksStart),
      reference: billNumber,
      description: `Opening bill ${billNumber}: ${row.partyName}'s invoice ${row.number} (${row.date})`,
      createdById: user.id,
      lines: [
        { accountId: temporaryId, shopId: row.shopId!, amount },
        { key: 'creditors', shopId: row.shopId!, amount: amount.neg(), partyType: GlPartyType.SUPPLIER, partyId: row.partyId! },
      ],
    });
    return { id: bill.id, number: billNumber, reference: row.number };
  }
}

function inScope(user: RequestUser, shopId: string): boolean {
  try {
    assertShopScope(user, shopId);
    return true;
  } catch {
    return false;
  }
}

function publicRow(row: CheckedRow) {
  const { key: _key, ...rest } = row;
  return rest;
}
