import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { CreditNoteStatus, EinvoiceDocumentType, GstSupplyType, InvoiceStatus, Prisma, type CustomerRefund, type PaymentReceipt } from '@prisma/client';
import type {
  BillingPort,
  CreditApplication,
  CustomerRefundFact,
  DayGstr1,
  PosSaleFact,
  PosSaleIssued,
  ReturnBill,
  ReturnBillLine,
  ReturnCreditNoteFact,
  SupplierReturnDebit,
  SupplierReturnLineAmounts,
  SupplierReturnPricingInput,
  SupplierReturnTotals,
} from '../../../common/ledger-port/billing-port';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import type { Takings } from '../../../common/finance/takings';
import { documentTaxTemplate, templateAccounts } from '../../../common/tax/document-tax';
import { invoiceOpenBalance } from '../../../common/utils/invoice-balance';
import { roundMoney } from '../../../common/utils/money';
import { GstRegistersService } from '../../compliance/gst/gst-registers.service';
import { applyCreditToInvoice } from '../../invoices/apply-credit';
import { invoiceCreatedEvent } from '../../invoices/invoice-created-event';
import { linesFromSalesOrder } from '../../invoices/invoice-lines';
import { emitInvoicePaid } from '../../invoices/invoice-paid.event';
import { POS_SERVICE_PLACEHOLDER } from '../../pos/service-placeholder';
import { SO_LINE_ORDER } from '../../sales-orders/line-order';
import { cashMethods, shopTakings } from '../../store-closing/day-takings';
import { applyDebitToSupplierBill } from '../../supplier-bills/apply-debit';
import { supplierReturnAmounts } from '../../supplier-bills/supplier-return-lines';
import { assertNoLiveDeferral } from '../deferred/deferred.service';
import { storedDimensions } from '../dimensions/dimension-rules';
import { assertBaseCurrencyInvoice } from './document-fx';
import { DocumentVoucherService } from './document-voucher.service';
import { EinvoiceRequestService } from './einvoice-request.service';
import { creditNoteLines, invoiceLines, receiptLines } from './sales-lines';

type Tx = Prisma.TransactionClient;

/** The invoice a return was sold on, as the credit note and its guards read it. */
const SALE_SELECT = { id: true, taxTemplateId: true, invoiceNumber: true, shopId: true, currency: true, fxRateUsed: true, dimensions: true } as const;

/** The GST and cess a posted return reverses, summed from its lines, for its credit note. */
function sumReturnGst(items: ReturnCreditNoteFact['items']) {
  const add = (pick: (i: (typeof items)[number]) => Prisma.Decimal) => roundMoney(items.reduce((sum, i) => sum.add(pick(i)), new Prisma.Decimal(0)));
  return {
    taxableValue: add((i) => i.taxableValue),
    cgstAmount: add((i) => i.cgstAmount),
    sgstAmount: add((i) => i.sgstAmount),
    igstAmount: add((i) => i.igstAmount),
    cessAmount: add((i) => i.cessAmount),
  };
}

const ZERO = new Prisma.Decimal(0);

/** The reason a check refuses, in its own words, or null when it passes. Anything else it throws goes on. */
async function refusalOf(check: () => Promise<void>): Promise<string | null> {
  try {
    await check();
    return null;
  } catch (error) {
    if (error instanceof BadRequestException) return error.message;
    throw error;
  }
}

/**
 * The books' side of `BILLING_PORT`: creates the invoice, receipts and credit notes that a counter sale and a return
 * raise, inside the caller's transaction, with the ledger vouchers and e-invoice requests that go with them, and
 * answers the few things the till reads back (cash methods, takings, GSTR-1 for a day). Inventory says what happened
 * (`common/ledger-port/billing-port.ts`); the documents, their accounts and their tax are Accounting's.
 *
 * Like every voucher they do nothing while the company's books are not active, and a refusal is thrown, not caught,
 * so the sale or return that asked is rolled back with it.
 */
@Injectable()
export class BillingAdapter implements BillingPort {
  constructor(
    private readonly vouchers: DocumentVoucherService,
    private readonly einvoices: EinvoiceRequestService,
    private readonly outbox: OutboxService,
    private readonly gst: GstRegistersService,
  ) {}

  async issuePosSale(tx: Tx, fact: PosSaleFact): Promise<PosSaleIssued> {
    const { shopId, userId, invoiceNumber, customer } = fact;
    // The tax template the rules pick for the sale (as its GST was charged): its accounts take the tax.
    const tax = await documentTaxTemplate(tx, shopId, { kind: 'SALES', partyGstin: customer.taxId, partyStateCode: fact.placeOfSupply, supply: fact.supplyType });
    const invoice = await tx.invoiceHeader.create({
      data: {
        pricesIncludeTax: fact.pricesIncludeTax,
        invoiceNumber,
        invoiceDate: fact.saleDate,
        salesOrderId: fact.salesOrderId,
        customerId: customer.id,
        salesPersonId: customer.salesPersonId,
        posShiftId: fact.shiftId,
        fromTill: true,
        shopId,
        status: InvoiceStatus.PAID,
        currency: fact.currency,
        discountAmount: fact.discountAmount,
        taxAmount: fact.taxAmount,
        totalCgst: fact.totalCgst,
        totalSgst: fact.totalSgst,
        totalIgst: fact.totalIgst,
        totalCess: fact.totalCess,
        totalValue: fact.totalValue,
        paidValue: fact.totalValue,
        remarks: fact.remarks,
        walkInName: fact.walkInName,
        walkInPhone: fact.walkInPhone,
        posAmountReceived: fact.amountReceived,
        taxTemplateId: tax.templateId,
        placeOfSupply: fact.placeOfSupply,
        createdById: userId,
      },
    });
    // A sale with a service line keeps its own invoice lines, so the bill, e-invoice and GST returns carry the
    // service's own text and SAC (the order line only knows the service placeholder).
    if (fact.serviceLines) {
      await tx.invoiceItem.createMany({ data: fact.serviceLines.map((line) => ({ ...line, invoiceId: invoice.id })) });
    }
    await this.outbox.emit(tx, invoiceCreatedEvent(invoice, fact.companyId, 'POS'));
    const payments: PaymentReceipt[] = [];
    for (const payment of fact.payments) {
      payments.push(
        await tx.paymentReceipt.create({
          data: {
            receiptNumber: payment.receiptNumber,
            receiptDate: fact.saleDate,
            invoiceId: invoice.id,
            shopId,
            amount: payment.amount,
            currency: fact.currency,
            method: payment.method,
            reference: payment.reference,
            createdById: userId,
          },
        }),
      );
    }
    // Books active: the sale's invoice (Dr Debtors / Cr Output GST / Cr Sales, with the GST worked out by the till)
    // and each payment (Dr Cash or Bank / Cr Debtors), so the customer's balance nets to zero.
    await this.vouchers.post(tx, {
      shopId,
      sourceType: 'INVOICE',
      sourceId: invoice.id,
      sourceEvent: 'POST',
      postingDate: invoice.invoiceDate,
      reference: invoiceNumber,
      description: `POS invoice ${invoiceNumber}`,
      createdById: userId,
      lines: invoiceLines(invoice, { cgst: fact.totalCgst, sgst: fact.totalSgst, igst: fact.totalIgst, cess: fact.totalCess }, tax.accounts),
    });
    // A sale to a registered business under a GSTIN with e-invoicing on: its IRN is asked for once this commits.
    await this.einvoices.requestInTx(tx, { documentType: EinvoiceDocumentType.INVOICE, documentId: invoice.id, userId });
    for (const payment of payments) {
      const receivedInto = await this.vouchers.cashOrBankAccount(tx, shopId, payment.method);
      if (!receivedInto) break;
      await this.vouchers.post(tx, {
        shopId,
        sourceType: 'PAYMENT_RECEIPT',
        sourceId: payment.id,
        sourceEvent: 'POST',
        postingDate: invoice.invoiceDate,
        reference: payment.receiptNumber,
        description: `POS receipt ${payment.receiptNumber} for ${invoiceNumber}`,
        createdById: userId,
        lines: receiptLines({ shopId, amount: payment.amount }, customer.id, receivedInto),
      });
    }
    return { invoice, payments };
  }

  async issueCreditNoteForReturn(tx: Tx, fact: ReturnCreditNoteFact): Promise<void> {
    // The credit note reverses the tax on the sale's own tax accounts: its invoice's template (the return's
    // invoice, else its sales order's), else the default accounts the sale posted to.
    const sale = fact.invoiceId
      ? await tx.invoiceHeader.findUnique({ where: { id: fact.invoiceId }, select: SALE_SELECT })
      : fact.salesOrderId
        ? await tx.invoiceHeader.findFirst({ where: { salesOrderId: fact.salesOrderId, status: { not: InvoiceStatus.VOID } }, select: SALE_SELECT })
        : null;
    if (sale) await assertBaseCurrencyInvoice(tx, sale, 'A return');
    if (sale) await assertNoLiveDeferral(tx, sale, 'A return');
    const saleTemplateId = sale?.taxTemplateId ?? null;
    const creditNote = await tx.creditNote.create({
      data: {
        creditNumber: fact.creditNumber,
        creditDate: fact.returnDate,
        shopId: fact.shopId,
        customerId: fact.customerId,
        invoiceId: fact.invoiceId,
        returnId: fact.returnId,
        status: CreditNoteStatus.ISSUED,
        amount: fact.amount,
        ...sumReturnGst(fact.items),
        taxTemplateId: saleTemplateId,
        // Its sale's accounting dimensions (10.1b), so the returns line sits with the sale's income.
        dimensions: storedDimensions(sale?.dimensions),
        createdById: fact.userId,
      },
    });
    // Books active: Dr Sales Returns and Dr Output GST (the tax reversed) / Cr Debtors (customer). Applying the
    // credit to an invoice below only allocates it within the customer's balance; it posts nothing.
    await this.vouchers.post(tx, {
      shopId: creditNote.shopId,
      sourceType: 'CREDIT_NOTE',
      sourceId: creditNote.id,
      sourceEvent: 'POST',
      postingDate: creditNote.creditDate,
      reference: creditNote.creditNumber,
      description: `Credit note ${creditNote.creditNumber} for return ${fact.returnNumber}`,
      createdById: fact.userId,
      lines: creditNoteLines(creditNote, await templateAccounts(tx, saleTemplateId)),
    });
    // B2B under a GSTIN with e-invoicing on: the credit note's IRN is asked for once this commits. A note that credits
    // nothing (goods already credited in full) is not sent to the portal.
    if (new Prisma.Decimal(fact.amount).gt(0)) {
      await this.einvoices.requestInTx(tx, { documentType: EinvoiceDocumentType.CREDIT_NOTE, documentId: creditNote.id, userId: fact.userId });
    }
    // A return against an invoice settles that invoice first (RET-05); any credit
    // left over stays on the credit note for another invoice or a refund.
    if (fact.invoiceId) {
      await applyCreditToInvoice(tx, { creditNoteId: creditNote.id, invoiceId: fact.invoiceId, userId: fact.userId }, (invoice) => emitInvoicePaid(this.outbox, tx, invoice));
    }
  }

  applyCreditNoteToInvoice(tx: Tx, application: CreditApplication): Promise<Prisma.Decimal> {
    return applyCreditToInvoice(tx, application, (invoice) => emitInvoicePaid(this.outbox, tx, invoice));
  }

  async billForReturn(db: Tx, invoiceId: string, opts: { lock?: boolean } = {}): Promise<ReturnBill | null> {
    if (opts.lock) {
      // The order first, then the bill: every return takes them in this order, so two cannot wait for each other.
      await db.$queryRaw`SELECT so.id FROM sales_order_header so JOIN invoice_header i ON i.sales_order_id = so.id WHERE i.id = ${invoiceId}::uuid FOR UPDATE OF so`;
      await db.$queryRaw`SELECT id FROM invoice_header WHERE id = ${invoiceId}::uuid FOR UPDATE`;
    }
    const invoice = await db.invoiceHeader.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        shopId: true,
        customerId: true,
        salesOrderId: true,
        deliveryNoteId: true,
        status: true,
        pricesIncludeTax: true,
        totalValue: true,
        paidValue: true,
        creditedValue: true,
        currency: true,
        fxRateUsed: true,
        items: { orderBy: { lineNo: 'asc' } },
        salesOrder: {
          select: { gstSupplyType: true, items: { select: { productId: true, lineNo: true, product: { select: { description: true } } }, orderBy: SO_LINE_ORDER } },
        },
        creditNotes: { where: { returnId: null, status: { not: CreditNoteStatus.VOID } }, select: { items: { select: { productId: true, description: true, taxableValue: true, lineValue: true, cessAmount: true } } } },
      },
    });
    if (!invoice) return null;
    // A bill keeps lines of its own when they differ from the order's (order bills, delivery notes, a till sale with a
    // service); a plain till sale has its order's.
    const rows = invoice.items.length ? invoice.items : invoice.salesOrderId ? await linesFromSalesOrder(db, invoice.salesOrderId) : [];
    const orderLines = new Map((invoice.salesOrder?.items ?? []).map((item, index) => [item.lineNo ?? index + 1, item]));
    const interState = rows.some((row) => new Prisma.Decimal(row.igstAmount).gt(0));
    const lines: ReturnBillLine[] = rows.map((row) => {
      const orderLine = row.productId ? undefined : orderLines.get(row.lineNo);
      const service = orderLine?.product.description === POS_SERVICE_PLACEHOLDER ? orderLine : undefined;
      const quantity = new Prisma.Decimal(row.quantity);
      // A line that charged no tax (exempt, or under a letter of undertaking) reverses none, whatever its rate says.
      const taxed = new Prisma.Decimal(row.cgstAmount).add(row.sgstAmount).add(row.igstAmount).add(row.cessAmount).gt(0);
      const rate = taxed ? new Prisma.Decimal(row.gstRate) : ZERO;
      const value = new Prisma.Decimal(invoice.pricesIncludeTax ? row.lineValue : row.taxableValue);
      return {
        lineNo: row.lineNo,
        productId: row.productId ?? service?.productId ?? null,
        isService: Boolean(service),
        description: row.description,
        uom: row.uom,
        quantity,
        netUnitPrice: quantity.gt(0) ? value.div(quantity) : ZERO,
        cgstRate: interState ? ZERO : rate.div(2),
        sgstRate: interState ? ZERO : rate.div(2),
        igstRate: interState ? rate : ZERO,
        cessRate: taxed ? new Prisma.Decimal(row.cessRate) : ZERO,
        cessPerUnit: taxed ? new Prisma.Decimal(row.cessPerUnit) : ZERO,
        cessAmount: taxed ? new Prisma.Decimal(row.cessAmount) : ZERO,
      };
    });
    let refusal: string | null = null;
    if (invoice.status === InvoiceStatus.VOID) refusal = 'Cannot return against a voided invoice';
    else if (invoice.status === InvoiceStatus.DRAFT) refusal = 'Cannot return against a draft invoice';
    else if (!lines.length) refusal = 'This invoice has no item lines to return against';
    refusal ??= await refusalOf(() => assertBaseCurrencyInvoice(db, invoice, 'A return'));
    refusal ??= await refusalOf(() => assertNoLiveDeferral(db, invoice, 'A return'));
    return {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      shopId: invoice.shopId,
      customerId: invoice.customerId,
      salesOrderId: invoice.salesOrderId,
      deliveryNoteId: invoice.deliveryNoteId,
      status: invoice.status,
      pricesIncludeTax: invoice.pricesIncludeTax,
      supplyType: interState ? GstSupplyType.INTER_STATE : GstSupplyType.INTRA_STATE,
      totalValue: invoice.totalValue,
      paidValue: invoice.paidValue,
      openBalance: invoiceOpenBalance(invoice),
      refusal,
      lines,
      // A note against the invoice is priced on the invoice's own basis.
      credited: (invoice.creditNotes ?? []).flatMap((note) => note.items.map((item) => ({ productId: item.productId, description: item.description, value: invoice.pricesIncludeTax ? item.lineValue : item.taxableValue, cessAmount: item.cessAmount }))),
    };
  }

  async recordCustomerRefund(tx: Tx, fact: CustomerRefundFact): Promise<CustomerRefund> {
    const note = await tx.creditNote.findUniqueOrThrow({ where: { id: fact.creditNoteId }, select: { id: true, status: true, amount: true, appliedAmt: true } });
    const unused = roundMoney(new Prisma.Decimal(note.amount).sub(note.appliedAmt));
    if (note.status === CreditNoteStatus.VOID || fact.amount.gt(unused)) {
      throw new BadRequestException(`Only ${unused.toFixed(2)} of this credit note is left to hand back`);
    }
    // Money handed back uses the credit up, as setting it against a bill does. Guarded, so it is not used twice.
    const used = roundMoney(new Prisma.Decimal(note.appliedAmt).add(fact.amount));
    const taken = await tx.creditNote.updateMany({
      where: { id: note.id, appliedAmt: note.appliedAmt },
      data: { appliedAmt: used, status: used.gte(note.amount) ? CreditNoteStatus.APPLIED : note.status, updatedById: fact.userId },
    });
    if (!taken.count) throw new ConflictException('This credit note changed; try again');
    const refund = await tx.customerRefund.create({
      data: {
        companyId: fact.companyId,
        shopId: fact.shopId,
        returnId: fact.returnId,
        creditNoteId: fact.creditNoteId,
        customerId: fact.customerId,
        invoiceId: fact.invoiceId,
        amount: fact.amount,
        method: fact.method,
        refundDate: fact.refundDate,
        posShiftId: fact.posShiftId,
        createdById: fact.userId,
      },
    });
    // Books active: Dr Debtors (customer) / Cr Cash or Bank, the other way round from a receipt.
    const paidFrom = await this.vouchers.cashOrBankAccount(tx, fact.shopId, fact.method);
    if (paidFrom) {
      await this.vouchers.post(tx, {
        shopId: fact.shopId,
        sourceType: 'CUSTOMER_REFUND',
        sourceId: refund.id,
        sourceEvent: 'POST',
        postingDate: fact.refundDate,
        reference: fact.returnNumber,
        description: `Money handed back for return ${fact.returnNumber}`,
        createdById: fact.userId,
        lines: receiptLines({ shopId: fact.shopId, amount: fact.amount.neg() }, fact.customerId, paidFrom),
      });
    }
    return refund;
  }

  applyDebitToSupplierBill(tx: Tx, debit: SupplierReturnDebit): Promise<{ applied: Prisma.Decimal; supplierBillId: string | null }> {
    return applyDebitToSupplierBill(tx, debit, debit.userId);
  }

  supplierReturnAmounts(
    db: Pick<Tx, 'hsnCode'>,
    input: SupplierReturnPricingInput,
  ): Promise<{ rows: SupplierReturnLineAmounts[]; totals: SupplierReturnTotals }> {
    return supplierReturnAmounts(db, input);
  }

  cashPaymentMethods(db: Pick<Tx, 'modeOfPayment'>, companyId: string): Promise<Set<string>> {
    return cashMethods(db, companyId);
  }

  shopTakings(db: Pick<Tx, 'modeOfPayment' | 'paymentReceipt' | 'paymentEntry'>, companyId: string, shopId: string, from: Date, to: Date): Promise<Takings> {
    return shopTakings(db, companyId, shopId, from, to);
  }

  async gstr1ForDay(companyId: string, query: { shopId: string; date: string }): Promise<DayGstr1> {
    const gstr1 = await this.gst.gstr1(companyId, { from: query.date, to: query.date, shopId: query.shopId });
    return { gstin: gstr1.gstin, summary: gstr1.summary, b2cs: gstr1.b2cs, warnings: gstr1.warnings };
  }
}
