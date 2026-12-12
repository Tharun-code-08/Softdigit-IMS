import { Injectable } from '@nestjs/common';
import { CreditNoteStatus, EinvoiceDocumentType, InvoiceStatus, Prisma, type PaymentReceipt } from '@prisma/client';
import type {
  BillingPort,
  CreditApplication,
  DayGstr1,
  PosSaleFact,
  PosSaleIssued,
  ReturnCreditNoteFact,
  SupplierReturnDebit,
  SupplierReturnLineAmounts,
  SupplierReturnPricingInput,
  SupplierReturnTotals,
} from '../../../common/ledger-port/billing-port';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import type { Takings } from '../../../common/finance/takings';
import { documentTaxTemplate, templateAccounts } from '../../../common/tax/document-tax';
import { roundMoney } from '../../../common/utils/money';
import { GstRegistersService } from '../../compliance/gst/gst-registers.service';
import { applyCreditToInvoice } from '../../invoices/apply-credit';
import { invoiceCreatedEvent } from '../../invoices/invoice-created-event';
import { emitInvoicePaid } from '../../invoices/invoice-paid.event';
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
    // B2B under a GSTIN with e-invoicing on: the credit note's IRN is asked for once this commits.
    await this.einvoices.requestInTx(tx, { documentType: EinvoiceDocumentType.CREDIT_NOTE, documentId: creditNote.id, userId: fact.userId });
    // A return against an invoice settles that invoice first (RET-05); any credit
    // left over stays on the credit note for another invoice or a refund.
    if (fact.invoiceId) {
      await applyCreditToInvoice(tx, { creditNoteId: creditNote.id, invoiceId: fact.invoiceId, userId: fact.userId }, (invoice) => emitInvoicePaid(this.outbox, tx, invoice));
    }
  }

  applyCreditNoteToInvoice(tx: Tx, application: CreditApplication): Promise<Prisma.Decimal> {
    return applyCreditToInvoice(tx, application, (invoice) => emitInvoicePaid(this.outbox, tx, invoice));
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
