import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CreditNoteStatus, InvoiceStatus, PaymentEntryStatus, PaymentEntryType, ReturnStatus, SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Posted documents only, as the outstanding reports, GST registers and ledger count them:
 * a draft invoice, credit note or supplier bill has not been issued, so it is not yet owed.
 */
const billed = { notIn: [InvoiceStatus.VOID, InvoiceStatus.DRAFT] };
const issuedCredits = { notIn: [CreditNoteStatus.VOID, CreditNoteStatus.DRAFT] };
const billedBills = { notIn: [SupplierBillStatus.VOID, SupplierBillStatus.DRAFT] };

type StatementRow = { date: Date; type: string; reference: string; description: string; debit: number; credit: number; sourceId: string };
function range(from?: string, to?: string) { const start = from ? new Date(from) : new Date('1970-01-01'); start.setUTCHours(0, 0, 0, 0); const end = to ? new Date(to) : new Date('2999-12-31'); end.setUTCHours(23, 59, 59, 999); return { start, end }; }
function sortAndBalance(rows: StatementRow[], opening: number) { rows.sort((a, b) => a.date.getTime() - b.date.getTime()); let balance = opening; return rows.map((row) => { balance += row.debit - row.credit; return { ...row, balance: Math.round(balance * 100) / 100 }; }); }

@Injectable()
export class StatementsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Opening balance journal lines for a party, in the statement's sign: for a
   * customer debit raises the balance, for a supplier credit does (statements
   * show what is owed as the running balance). Reversals appear as their own rows.
   */
  private async openingBalanceRows(party: { customerId?: string; supplierId?: string; shopId: string }, start: Date, end: Date, side: 'customer' | 'supplier') {
    const lines = await this.prisma.openingBalanceLine.findMany({
      where: { customerId: party.customerId, supplierId: party.supplierId, journal: { shopId: party.shopId, entryDate: { lte: end } } },
      select: { debit: true, credit: true, journal: { select: { id: true, journalNumber: true, entryDate: true, reversalOfId: true } } },
    });
    let before = 0;
    const rows: StatementRow[] = [];
    for (const line of lines) {
      const raises = side === 'customer' ? Number(line.debit) : Number(line.credit);
      const lowers = side === 'customer' ? Number(line.credit) : Number(line.debit);
      if (line.journal.entryDate < start) {
        before += raises - lowers;
        continue;
      }
      rows.push({
        date: line.journal.entryDate,
        type: line.journal.reversalOfId ? 'OPENING_BALANCE_REVERSAL' : 'OPENING_BALANCE',
        reference: line.journal.journalNumber,
        description: line.journal.reversalOfId ? 'Opening balance reversed' : 'Opening balance',
        debit: raises,
        credit: lowers,
        sourceId: line.journal.id,
      });
    }
    return { before, rows };
  }

  async customer(user: RequestUser, customerId: string, filters: { shopId?: string; from?: string; to?: string } = {}) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, shopId: true, customerCode: true, customerName: true, email: true, phone: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    assertShopScope(user, customer.shopId); if (filters.shopId && filters.shopId !== customer.shopId) throw new BadRequestException('Customer is outside the selected shop');
    const { start, end } = range(filters.from, filters.to); const shopId = customer.shopId;
    // A posted return is credited through its credit note, so returns are not listed separately (RET-05).
    // Receipts written by a payment entry's allocations are counted through the entry itself (whole amount, on its date).
    const ownReceipts = { invoice: { customerId }, shopId, reversedAt: null, paymentEntryId: null };
    const entries = { paymentType: PaymentEntryType.RECEIVE, partyId: customerId, shopId, status: PaymentEntryStatus.SUBMITTED };
    const [beforeInvoices, beforePayments, beforeCredits, invoices, payments, credits, beforeEntries, entryRows, beforeRefunds, refunds] = await Promise.all([
      this.prisma.invoiceHeader.aggregate({ where: { customerId, shopId, invoiceDate: { lt: start }, status: billed }, _sum: { totalValue: true } }),
      this.prisma.paymentReceipt.aggregate({ where: { ...ownReceipts, receiptDate: { lt: start } }, _sum: { amount: true } }),
      this.prisma.creditNote.aggregate({ where: { customerId, shopId, creditDate: { lt: start }, status: issuedCredits }, _sum: { amount: true } }),
      this.prisma.invoiceHeader.findMany({ where: { customerId, shopId, invoiceDate: { gte: start, lte: end }, status: billed }, select: { id: true, invoiceNumber: true, invoiceDate: true, totalValue: true } }),
      this.prisma.paymentReceipt.findMany({ where: { ...ownReceipts, receiptDate: { gte: start, lte: end } }, select: { id: true, receiptNumber: true, receiptDate: true, amount: true, method: true } }),
      this.prisma.creditNote.findMany({ where: { customerId, shopId, creditDate: { gte: start, lte: end }, status: issuedCredits }, select: { id: true, creditNumber: true, creditDate: true, amount: true } }),
      this.prisma.paymentEntry.aggregate({ where: { ...entries, postingDate: { lt: start } }, _sum: { amount: true } }),
      this.prisma.paymentEntry.findMany({ where: { ...entries, postingDate: { gte: start, lte: end } }, select: { id: true, entryNumber: true, postingDate: true, amount: true, method: true } }),
      // Money handed back for a return takes the credit the customer held.
      this.prisma.customerRefund.aggregate({ where: { customerId, shopId, refundDate: { lt: start } }, _sum: { amount: true } }),
      this.prisma.customerRefund.findMany({ where: { customerId, shopId, refundDate: { gte: start, lte: end } }, select: { id: true, refundDate: true, amount: true, method: true, return: { select: { returnNumber: true } } } }),
    ]);
    // Imported opening balances (E21) and their reversals: debit raises what the customer owes.
    const ob = await this.openingBalanceRows({ customerId, shopId }, start, end, 'customer');
    const opening =
      Number(beforeInvoices._sum.totalValue ?? 0) - Number(beforePayments._sum.amount ?? 0) - Number(beforeEntries._sum.amount ?? 0) - Number(beforeCredits._sum?.amount ?? 0) + Number(beforeRefunds._sum.amount ?? 0) + ob.before;
    const rows: StatementRow[] = [
      ...ob.rows,
      ...invoices.map((row) => ({ date: row.invoiceDate, type: 'INVOICE', reference: row.invoiceNumber, description: 'Sales invoice', debit: Number(row.totalValue), credit: 0, sourceId: row.id })),
      ...payments.map((row) => ({ date: row.receiptDate, type: 'PAYMENT', reference: row.receiptNumber, description: `Payment received${row.method ? ` · ${row.method}` : ''}`, debit: 0, credit: Number(row.amount), sourceId: row.id })),
      ...entryRows.map((row) => ({ date: row.postingDate, type: 'PAYMENT', reference: row.entryNumber, description: `Payment received · ${row.method}`, debit: 0, credit: Number(row.amount), sourceId: row.id })),
      ...credits.map((row) => ({ date: row.creditDate, type: 'CREDIT_NOTE', reference: row.creditNumber, description: 'Credit note', debit: 0, credit: Number(row.amount), sourceId: row.id })),
      ...refunds.map((row) => ({ date: row.refundDate, type: 'REFUND', reference: row.return.returnNumber, description: `Money handed back · ${row.method}`, debit: Number(row.amount), credit: 0, sourceId: row.id })),
    ];
    return { party: customer, period: { from: start, to: end }, openingBalance: opening, closingBalance: sortAndBalance(rows, opening).at(-1)?.balance ?? opening, entries: sortAndBalance(rows, opening) };
  }

  async supplier(user: RequestUser, supplierId: string, filters: { shopId?: string; from?: string; to?: string } = {}) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true, supplierName: true, supplierCode: true, email: true, phone: true, companyId: true } });
    if (!supplier) throw new NotFoundException('Supplier not found'); const shopId = filters.shopId ?? user.shopId; if (!shopId) throw new BadRequestException('shopId is required'); assertShopScope(user, shopId);
    const { start, end } = range(filters.from, filters.to);
    // A supplier return counts once its goods have left (POSTED or DONE): that is when it debits the supplier (RET-06).
    const returned = { in: [ReturnStatus.POSTED, ReturnStatus.DONE] };
    // Payments written by a payment entry's allocations are counted through the entry itself (whole amount, on its date).
    const ownPayments = { supplierBill: { supplierId }, shopId, reversedAt: null, paymentEntryId: null };
    const supplierEntries = { paymentType: PaymentEntryType.PAY, partyId: supplierId, shopId, status: PaymentEntryStatus.SUBMITTED };
    const [beforeBills, beforePayments, beforeReturns, bills, payments, returns, beforeEntries, entryRows] = await Promise.all([
      this.prisma.supplierBillHeader.aggregate({ where: { supplierId, shopId, billDate: { lt: start }, status: billedBills }, _sum: { totalValue: true, tdsAmount: true } }),
      this.prisma.supplierPayment.aggregate({ where: { ...ownPayments, paymentDate: { lt: start } }, _sum: { amount: true } }),
      this.prisma.supplierReturn.aggregate({ where: { supplierId, shopId, returnDate: { lt: start }, status: returned }, _sum: { totalValue: true } }),
      this.prisma.supplierBillHeader.findMany({ where: { supplierId, shopId, billDate: { gte: start, lte: end }, status: billedBills }, select: { id: true, billNumber: true, billDate: true, totalValue: true, tdsAmount: true } }),
      this.prisma.supplierPayment.findMany({ where: { ...ownPayments, paymentDate: { gte: start, lte: end } }, select: { id: true, paymentNumber: true, paymentDate: true, amount: true, method: true } }),
      this.prisma.supplierReturn.findMany({ where: { supplierId, shopId, returnDate: { gte: start, lte: end }, status: returned }, select: { id: true, returnNumber: true, returnDate: true, totalValue: true } }),
      this.prisma.paymentEntry.aggregate({ where: { ...supplierEntries, postingDate: { lt: start } }, _sum: { amount: true } }),
      this.prisma.paymentEntry.findMany({ where: { ...supplierEntries, postingDate: { gte: start, lte: end } }, select: { id: true, entryNumber: true, postingDate: true, amount: true, tdsAmount: true, method: true } }),
    ]);
    // Imported opening payables (E21): a credit raises what is owed to the supplier.
    const ob = await this.openingBalanceRows({ supplierId, shopId }, start, end, 'supplier');
    const opening =
      Number(beforeBills._sum.totalValue ?? 0) - Number(beforeBills._sum.tdsAmount ?? 0) - Number(beforePayments._sum.amount ?? 0) - Number(beforeEntries._sum.amount ?? 0) - Number(beforeReturns._sum?.totalValue ?? 0) + ob.before;
    const rows: StatementRow[] = [
      ...ob.rows,
      ...bills.map((row) => ({ date: row.billDate, type: 'BILL', reference: row.billNumber, description: 'Supplier bill', debit: Number(row.totalValue), credit: 0, sourceId: row.id })),
      // TDS a bill deducted is paid to the government for the supplier: it comes off what they are owed.
      ...bills
        .filter((row) => Number(row.tdsAmount) > 0)
        .map((row) => ({ date: row.billDate, type: 'TDS', reference: row.billNumber, description: 'TDS deducted', debit: 0, credit: Number(row.tdsAmount), sourceId: row.id })),
      ...payments.map((row) => ({ date: row.paymentDate, type: 'PAYMENT', reference: row.paymentNumber, description: `Payment made${row.method ? ` · ${row.method}` : ''}`, debit: 0, credit: Number(row.amount), sourceId: row.id })),
      // A payment entry settles its whole amount: what the bank paid out, and the TDS deducted on an advance.
      ...entryRows.map((row) => ({ date: row.postingDate, type: 'PAYMENT', reference: row.entryNumber, description: `Payment made · ${row.method}`, debit: 0, credit: Number(row.amount) - Number(row.tdsAmount), sourceId: row.id })),
      ...entryRows
        .filter((row) => Number(row.tdsAmount) > 0)
        .map((row) => ({ date: row.postingDate, type: 'TDS', reference: row.entryNumber, description: 'TDS deducted on advance', debit: 0, credit: Number(row.tdsAmount), sourceId: row.id })),
      ...returns.map((row) => ({ date: row.returnDate, type: 'RETURN', reference: row.returnNumber, description: 'Purchase return', debit: 0, credit: Number(row.totalValue), sourceId: row.id })),
    ];
    const entries = sortAndBalance(rows, opening); return { party: supplier, period: { from: start, to: end }, openingBalance: opening, closingBalance: entries.at(-1)?.balance ?? opening, entries };
  }
}
