import { BadRequestException } from '@nestjs/common';
import { CreditNoteStatus, EinvoiceDocumentType, GstSupplyType, InvoiceStatus, Prisma } from '@prisma/client';
import type { PosSaleFact, ReturnCreditNoteFact } from '../../../common/ledger-port/billing-port';
import { BillingAdapter } from './billing.adapter';
import { creditNoteLines, invoiceLines, receiptLines } from './sales-lines';

// The tax template is looked up from the company's rules: the adapter only needs its id and accounts.
const ACCOUNTS = { cgst: { accountId: 'acc-cgst' }, sgst: { accountId: 'acc-sgst' } } as never;
jest.mock('../../../common/tax/document-tax', () => ({
  ...jest.requireActual('../../../common/tax/document-tax'),
  documentTaxTemplate: jest.fn(async () => ({ templateId: 'tmpl-1', accounts: ACCOUNTS })),
  templateAccounts: jest.fn(async () => ACCOUNTS),
}));

/**
 * What the counter sale and the return created inline before PR 3 (`pos.service.ts`, `returns.service.ts`), written
 * out as literals: the document rows, the voucher identities `(sourceType, sourceId, sourceEvent)` and the order of
 * the writes. The adapter must produce exactly these, so invoicing, receipts, credit notes and e-invoice requests
 * did not change when they moved behind `BILLING_PORT`.
 */
const D = (v: string | number) => new Prisma.Decimal(v);
const SHOP = 'shop-1';
const SALE_DAY = new Date('2026-12-10T00:00:00.000Z');

type Log = string[];

function setup(over: { deferred?: number; cashAccount?: ({ key: string } | { accountId: string } | null)[] } = {}) {
  const log: Log = [];
  const cashAccounts = [...(over.cashAccount ?? [{ key: 'cash' }, { accountId: 'acc-upi' }])];
  const row = (label: string, extra: object = {}) =>
    jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      log.push(label);
      return { id: `${label}-${log.filter((l) => l === label).length}`, ...data, ...extra };
    });
  const tx = {
    invoiceHeader: {
      create: row('invoice.create'),
      findUnique: jest.fn(async () => ({ id: 'inv-9', taxTemplateId: 'tmpl-9', invoiceNumber: 'INV-9', shopId: SHOP, currency: 'INR', fxRateUsed: null, dimensions: { dim1: 'v1', dim2: '' } })),
      findFirst: jest.fn(async () => ({ id: 'inv-8', taxTemplateId: null, invoiceNumber: 'INV-8', shopId: SHOP, currency: 'INR', fxRateUsed: null, dimensions: null })),
      findUniqueOrThrow: jest.fn(async () => ({ id: 'inv-9', invoiceNumber: 'INV-9', customerId: 'cust-1', shopId: SHOP, status: InvoiceStatus.ISSUED, totalValue: D(118), paidValue: D(0), creditedValue: D(0) })),
      updateMany: jest.fn(async (_args: { where: unknown; data: Record<string, unknown> }) => ({ count: 1 })),
    },
    invoiceItem: { createMany: jest.fn(async (_args: { data: unknown[] }) => (log.push('invoice.items'), { count: 2 })) },
    paymentReceipt: { create: row('receipt.create') },
    creditNote: {
      create: row('creditNote.create'),
      findUniqueOrThrow: jest.fn(async () => ({ id: 'creditNote.create-1', customerId: 'cust-1', shopId: SHOP, status: CreditNoteStatus.ISSUED, amount: D(118), appliedAmt: D(0) })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    shop: { findUnique: jest.fn(async () => ({ companyId: 'co-1' })) },
    deferredSchedule: { count: jest.fn(async () => over.deferred ?? 0) },
  };
  const vouchers = {
    post: jest.fn(async (_tx: unknown, input: { sourceType: string }) => {
      log.push(`voucher.${input.sourceType}`);
      return { voucher: { id: 'v' }, replayed: false };
    }),
    cashOrBankAccount: jest.fn(async () => {
      log.push('cashOrBank');
      return cashAccounts.shift() ?? null;
    }),
  };
  const einvoices = { requestInTx: jest.fn(async (_tx: unknown, input: { documentType: string }) => void log.push(`einvoice.${input.documentType}`)) };
  const outbox = { emit: jest.fn(async (_tx: unknown, event: { eventType: string }) => void log.push(`event.${event.eventType}`)) };
  const gst = { gstr1: jest.fn() };
  const adapter = new BillingAdapter(vouchers as never, einvoices as never, outbox as never, gst as never);
  return { adapter, tx: tx as never, rows: tx, vouchers, einvoices, outbox, gst, log };
}

function saleFact(over: Partial<PosSaleFact> = {}): PosSaleFact {
  return {
    companyId: 'co-1',
    shopId: SHOP,
    userId: 'user-1',
    salesOrderId: 'so-1',
    invoiceNumber: 'INV-1',
    saleDate: SALE_DAY,
    customer: { id: 'cust-1', salesPersonId: 'sp-1', taxId: '29ABCDE1234F1Z5' },
    shiftId: 'shift-1',
    currency: 'INR',
    pricesIncludeTax: false,
    placeOfSupply: '29',
    supplyType: GstSupplyType.INTRA_STATE,
    remarks: 'POS sale',
    walkInName: null,
    walkInPhone: null,
    amountReceived: D(200),
    discountAmount: D(0),
    taxAmount: D(18),
    totalCgst: D(9),
    totalSgst: D(9),
    totalIgst: D(0),
    totalCess: D(0),
    totalValue: D(118),
    serviceLines: null,
    payments: [
      { receiptNumber: 'RCPT-1', amount: D(100), method: 'CASH', reference: null },
      { receiptNumber: 'RCPT-2', amount: D(18), method: 'UPI', reference: 'UTR-77' },
    ],
    ...over,
  };
}

describe('BillingAdapter: the counter sale', () => {
  it('saves the paid invoice, its receipts, their vouchers and the e-invoice request, in the order the till did', async () => {
    const { adapter, tx, log } = setup();
    await adapter.issuePosSale(tx, saleFact());
    expect(log).toEqual([
      'invoice.create',
      'event.invoice.created',
      'receipt.create',
      'receipt.create',
      'voucher.INVOICE',
      `einvoice.${EinvoiceDocumentType.INVOICE}`,
      'cashOrBank',
      'voucher.PAYMENT_RECEIPT',
      'cashOrBank',
      'voucher.PAYMENT_RECEIPT',
    ]);
  });

  it('creates the invoice row exactly as the till did', async () => {
    const { adapter, tx, rows } = setup();
    await adapter.issuePosSale(tx, saleFact({ walkInName: 'Ravi Kumar', walkInPhone: '+919876543210' }));
    expect(rows.invoiceHeader.create).toHaveBeenCalledTimes(1);
    expect(rows.invoiceHeader.create.mock.calls[0][0]).toStrictEqual({
      data: {
        pricesIncludeTax: false,
        invoiceNumber: 'INV-1',
        invoiceDate: SALE_DAY,
        salesOrderId: 'so-1',
        customerId: 'cust-1',
        salesPersonId: 'sp-1',
        posShiftId: 'shift-1',
        fromTill: true,
        shopId: SHOP,
        status: InvoiceStatus.PAID,
        currency: 'INR',
        discountAmount: D(0),
        taxAmount: D(18),
        totalCgst: D(9),
        totalSgst: D(9),
        totalIgst: D(0),
        totalCess: D(0),
        totalValue: D(118),
        paidValue: D(118),
        remarks: 'POS sale',
        walkInName: 'Ravi Kumar',
        walkInPhone: '+919876543210',
        posAmountReceived: D(200),
        taxTemplateId: 'tmpl-1',
        placeOfSupply: '29',
        createdById: 'user-1',
      },
    });
  });

  it('takes the tax template the way the sale was taxed: from the buyer, the place and the supply type', async () => {
    const { documentTaxTemplate } = jest.requireMock('../../../common/tax/document-tax');
    documentTaxTemplate.mockClear();
    const { adapter, tx } = setup();
    await adapter.issuePosSale(tx, saleFact());
    expect(documentTaxTemplate).toHaveBeenCalledWith(tx, SHOP, { kind: 'SALES', partyGstin: '29ABCDE1234F1Z5', partyStateCode: '29', supply: GstSupplyType.INTRA_STATE });
  });

  it('creates one receipt row per payment, as the till did', async () => {
    const { adapter, tx, rows } = setup();
    await adapter.issuePosSale(tx, saleFact());
    expect(rows.paymentReceipt.create.mock.calls.map((call) => call[0])).toStrictEqual([
      { data: { receiptNumber: 'RCPT-1', receiptDate: SALE_DAY, invoiceId: 'invoice.create-1', shopId: SHOP, amount: D(100), currency: 'INR', method: 'CASH', reference: null, createdById: 'user-1' } },
      { data: { receiptNumber: 'RCPT-2', receiptDate: SALE_DAY, invoiceId: 'invoice.create-1', shopId: SHOP, amount: D(18), currency: 'INR', method: 'UPI', reference: 'UTR-77', createdById: 'user-1' } },
    ]);
  });

  it('posts the invoice as INVOICE/POST and each payment as PAYMENT_RECEIPT/POST, with the descriptions and lines it always had', async () => {
    const { adapter, tx, vouchers } = setup();
    const { invoice, payments } = await adapter.issuePosSale(tx, saleFact());
    const [invoiceVoucher, firstReceipt, secondReceipt] = vouchers.post.mock.calls.map((call) => call[1]);
    expect(invoiceVoucher).toStrictEqual({
      shopId: SHOP,
      sourceType: 'INVOICE',
      sourceId: invoice.id,
      sourceEvent: 'POST',
      postingDate: SALE_DAY,
      reference: 'INV-1',
      description: 'POS invoice INV-1',
      createdById: 'user-1',
      lines: invoiceLines(invoice, { cgst: D(9), sgst: D(9), igst: D(0), cess: D(0) }, ACCOUNTS),
    });
    expect((invoiceVoucher as unknown as { lines: { amount: Prisma.Decimal }[] }).lines.reduce((sum, line) => sum.add(line.amount), D(0)).toString()).toBe('0');
    expect(firstReceipt).toStrictEqual({
      shopId: SHOP,
      sourceType: 'PAYMENT_RECEIPT',
      sourceId: payments[0].id,
      sourceEvent: 'POST',
      postingDate: SALE_DAY,
      reference: 'RCPT-1',
      description: 'POS receipt RCPT-1 for INV-1',
      createdById: 'user-1',
      lines: receiptLines({ shopId: SHOP, amount: D(100) }, 'cust-1', { key: 'cash' }),
    });
    expect(secondReceipt).toStrictEqual({
      shopId: SHOP,
      sourceType: 'PAYMENT_RECEIPT',
      sourceId: payments[1].id,
      sourceEvent: 'POST',
      postingDate: SALE_DAY,
      reference: 'RCPT-2',
      description: 'POS receipt RCPT-2 for INV-1',
      createdById: 'user-1',
      lines: receiptLines({ shopId: SHOP, amount: D(18) }, 'cust-1', { accountId: 'acc-upi' }),
    });
    expect(payments.map((payment) => payment.id)).toEqual(['receipt.create-1', 'receipt.create-2']);
  });

  it('asks for the e-invoice of the saved invoice, as the sale\'s user', async () => {
    const { adapter, tx, einvoices } = setup();
    const { invoice } = await adapter.issuePosSale(tx, saleFact());
    expect(einvoices.requestInTx).toHaveBeenCalledWith(tx, { documentType: EinvoiceDocumentType.INVOICE, documentId: invoice.id, userId: 'user-1' });
  });

  it('announces the invoice to the webhooks as a POS invoice of the company', async () => {
    const { adapter, tx, outbox } = setup();
    const { invoice } = await adapter.issuePosSale(tx, saleFact());
    expect(outbox.emit).toHaveBeenCalledTimes(1);
    expect(outbox.emit.mock.calls[0][1]).toEqual(expect.objectContaining({ eventType: 'invoice.created', aggregateId: invoice.id, companyId: 'co-1', payload: expect.objectContaining({ source: 'POS', invoiceNumber: 'INV-1', shopId: SHOP }) }));
  });

  it('stops posting receipts at the first payment with no cash or bank account (the invoice voucher and the receipt rows stay)', async () => {
    const { adapter, tx, vouchers, rows } = setup({ cashAccount: [] });
    await adapter.issuePosSale(tx, saleFact());
    expect(rows.paymentReceipt.create).toHaveBeenCalledTimes(2);
    expect(vouchers.cashOrBankAccount).toHaveBeenCalledTimes(1);
    expect(vouchers.post.mock.calls.map((call) => call[1].sourceType)).toEqual(['INVOICE']);
  });

  it('writes the lines of a sale with a service as the till built them, on the new invoice', async () => {
    const { adapter, tx, rows, log } = setup();
    const serviceLines = [
      { lineNo: 1, productId: 'p1', description: 'Product', quantity: D(1), uom: 'UNIT', unitPrice: D(100), lineValue: D(118) },
      { lineNo: 2, productId: null, description: 'Fitting charges', hsnCode: '998714', quantity: D(2), uom: 'HRS', unitPrice: D(250), lineValue: D(590) },
    ] as never;
    await adapter.issuePosSale(tx, saleFact({ serviceLines }));
    expect(rows.invoiceItem.createMany.mock.calls[0][0]).toStrictEqual({
      data: (serviceLines as { lineNo: number }[]).map((line) => ({ ...line, invoiceId: 'invoice.create-1' })),
    });
    // After the invoice, before its event, as before.
    expect(log.slice(0, 3)).toEqual(['invoice.create', 'invoice.items', 'event.invoice.created']);
  });

  it('writes no invoice lines for a sale without a service', async () => {
    const { adapter, tx, rows } = setup();
    await adapter.issuePosSale(tx, saleFact({ serviceLines: null }));
    expect(rows.invoiceItem.createMany).not.toHaveBeenCalled();
  });

  it('does not catch what the books refuse: the sale is rolled back with it', async () => {
    const { adapter, tx, vouchers } = setup();
    vouchers.post.mockRejectedValueOnce(new BadRequestException('Period is closed'));
    await expect(adapter.issuePosSale(tx, saleFact())).rejects.toThrow('Period is closed');
  });
});

function returnFact(over: Partial<ReturnCreditNoteFact> = {}): ReturnCreditNoteFact {
  return {
    shopId: SHOP,
    userId: 'user-1',
    customerId: 'cust-1',
    returnId: 'ret-1',
    returnNumber: 'CRT-1',
    returnDate: SALE_DAY,
    invoiceId: 'inv-9',
    salesOrderId: 'so-9',
    creditNumber: 'CN-1',
    amount: D(118),
    items: [
      { taxableValue: D(60), cgstAmount: D('5.4'), sgstAmount: D('5.4'), igstAmount: D(0), cessAmount: D(0) },
      { taxableValue: D(40), cgstAmount: D(3.6), sgstAmount: D(3.6), igstAmount: D(0), cessAmount: D(0) },
    ],
    ...over,
  };
}

describe('BillingAdapter: the credit note of a return', () => {
  it('reads the sale, guards it, saves the credit note, posts it, asks for its e-invoice and settles the invoice, in that order', async () => {
    const { adapter, tx, log, rows } = setup();
    await adapter.issueCreditNoteForReturn(tx, returnFact());
    expect(rows.invoiceHeader.findUnique).toHaveBeenCalledWith({ where: { id: 'inv-9' }, select: { id: true, taxTemplateId: true, invoiceNumber: true, shopId: true, currency: true, fxRateUsed: true, dimensions: true } });
    expect(log).toEqual(['creditNote.create', 'voucher.CREDIT_NOTE', `einvoice.${EinvoiceDocumentType.CREDIT_NOTE}`, 'event.invoice.paid']);
  });

  it('creates the credit note row exactly as the return did, on the sale\'s template and dimensions', async () => {
    const { adapter, tx, rows } = setup();
    await adapter.issueCreditNoteForReturn(tx, returnFact());
    expect(rows.creditNote.create.mock.calls[0][0]).toStrictEqual({
      data: {
        creditNumber: 'CN-1',
        creditDate: SALE_DAY,
        shopId: SHOP,
        customerId: 'cust-1',
        invoiceId: 'inv-9',
        returnId: 'ret-1',
        status: CreditNoteStatus.ISSUED,
        amount: D(118),
        taxableValue: D(100),
        cgstAmount: D(9),
        sgstAmount: D(9),
        igstAmount: D(0),
        cessAmount: D(0),
        taxTemplateId: 'tmpl-9',
        dimensions: { dim1: 'v1' },
        createdById: 'user-1',
      },
    });
  });

  it('posts it as CREDIT_NOTE/POST with the number, return and lines it always had', async () => {
    const { adapter, tx, vouchers } = setup();
    await adapter.issueCreditNoteForReturn(tx, returnFact());
    const posted = vouchers.post.mock.calls[0][1];
    expect(posted).toStrictEqual({
      shopId: SHOP,
      sourceType: 'CREDIT_NOTE',
      sourceId: 'creditNote.create-1',
      sourceEvent: 'POST',
      postingDate: SALE_DAY,
      reference: 'CN-1',
      description: 'Credit note CN-1 for return CRT-1',
      createdById: 'user-1',
      lines: creditNoteLines(
        { shopId: SHOP, customerId: 'cust-1', amount: D(118), taxableValue: D(100), cgstAmount: D(9), sgstAmount: D(9), igstAmount: D(0), cessAmount: D(0), dimensions: { dim1: 'v1' } },
        ACCOUNTS,
      ),
    });
  });

  it('asks for the credit note\'s e-invoice, and settles the return\'s invoice with it (paid in full: invoice.paid)', async () => {
    const { adapter, tx, einvoices, rows, outbox } = setup();
    await adapter.issueCreditNoteForReturn(tx, returnFact());
    expect(einvoices.requestInTx).toHaveBeenCalledWith(tx, { documentType: EinvoiceDocumentType.CREDIT_NOTE, documentId: 'creditNote.create-1', userId: 'user-1' });
    // 118 of credit on a 118 invoice with nothing paid: the invoice is settled.
    expect(rows.invoiceHeader.updateMany.mock.calls[0][0]).toEqual(expect.objectContaining({ data: expect.objectContaining({ status: InvoiceStatus.PAID, creditedValue: D(118) }) }));
    expect(outbox.emit.mock.calls[0][1]).toEqual(expect.objectContaining({ eventType: 'invoice.paid', aggregateId: 'inv-9', companyId: 'co-1' }));
  });

  it('asks for no e-invoice when the note credits nothing', async () => {
    const { adapter, tx, einvoices } = setup();
    await adapter.issueCreditNoteForReturn(tx, returnFact({ amount: D(0), invoiceId: null }));
    expect(einvoices.requestInTx).not.toHaveBeenCalled();
  });

  it('finds the sale by its sales order (not void) when the return names no invoice, and settles nothing', async () => {
    const { adapter, tx, rows, log } = setup();
    await adapter.issueCreditNoteForReturn(tx, returnFact({ invoiceId: null }));
    expect(rows.invoiceHeader.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { salesOrderId: 'so-9', status: { not: InvoiceStatus.VOID } } }));
    expect(rows.creditNote.create.mock.calls[0][0].data).toEqual(expect.objectContaining({ invoiceId: null, taxTemplateId: null, dimensions: {} }));
    expect(log).toEqual(['creditNote.create', 'voucher.CREDIT_NOTE', `einvoice.${EinvoiceDocumentType.CREDIT_NOTE}`]);
  });

  it('saves the credit note with no template and no dimensions when the return names no sale at all', async () => {
    const { adapter, tx, rows } = setup();
    await adapter.issueCreditNoteForReturn(tx, returnFact({ invoiceId: null, salesOrderId: null }));
    expect(rows.invoiceHeader.findUnique).not.toHaveBeenCalled();
    expect(rows.invoiceHeader.findFirst).not.toHaveBeenCalled();
    expect(rows.creditNote.create.mock.calls[0][0].data).toEqual(expect.objectContaining({ taxTemplateId: null, dimensions: {} }));
  });

  it('refuses a return on an invoice whose revenue is deferred, before saving anything', async () => {
    const { adapter, tx, rows, vouchers } = setup({ deferred: 1 });
    await expect(adapter.issueCreditNoteForReturn(tx, returnFact())).rejects.toThrow('A return cannot be applied to invoice INV-9');
    expect(rows.creditNote.create).not.toHaveBeenCalled();
    expect(vouchers.post).not.toHaveBeenCalled();
  });

  it('refuses a return on a foreign-currency invoice, before saving anything', async () => {
    const { adapter, tx, rows } = setup();
    rows.invoiceHeader.findUnique.mockResolvedValueOnce({ id: 'inv-9', taxTemplateId: null, invoiceNumber: 'INV-9', shopId: SHOP, currency: 'USD', fxRateUsed: D(83), dimensions: null } as never);
    rows.shop.findUnique.mockResolvedValue({ companyId: null } as never);
    await expect(adapter.issueCreditNoteForReturn(tx, returnFact())).rejects.toThrow('A return cannot be applied to invoice INV-9: it is in USD');
    expect(rows.creditNote.create).not.toHaveBeenCalled();
  });
});

describe('BillingAdapter: crediting an invoice, the supplier debit and the till\'s reads', () => {
  it('applies a credit note to an invoice and announces the invoice as paid once it is settled', async () => {
    const { adapter, tx, outbox, rows } = setup();
    rows.creditNote.findUniqueOrThrow.mockResolvedValueOnce({ id: 'cn-1', customerId: 'cust-1', shopId: SHOP, status: CreditNoteStatus.ISSUED, amount: D(118), appliedAmt: D(0) });
    const applied = await adapter.applyCreditNoteToInvoice(tx, { creditNoteId: 'cn-1', invoiceId: 'inv-9', userId: 'user-1' });
    expect(applied.toString()).toBe('118');
    expect(outbox.emit).toHaveBeenCalledTimes(1);
    expect(outbox.emit.mock.calls[0][1]).toEqual(expect.objectContaining({ eventType: 'invoice.paid' }));
  });

  it('sets a supplier return against the open bill, and tells the caller which bill, so the return records it', async () => {
    const { adapter, tx } = setup();
    const bill = { id: 'bill-1', goodsReceiptId: 'gr-1', status: 'PARTIALLY_PAID', totalValue: D(1000), paidValue: D(950), debitedValue: D(0), tdsAmount: null };
    const supplierBillHeader = { findMany: jest.fn(async () => [bill]), updateMany: jest.fn(async () => ({ count: 1 })) };
    const supplierReturn = { update: jest.fn() };
    const result = await adapter.applyDebitToSupplierBill({ supplierBillHeader, supplierReturn } as never, { shopId: SHOP, supplierId: 'sup-1', goodsReceiptId: 'gr-1', purchaseOrderId: null, totalValue: D(200), userId: 'user-1' });
    expect(result.supplierBillId).toBe('bill-1');
    expect(result.applied.toString()).toBe('50');
    // Accounting never writes the return: that row is Inventory's.
    expect(supplierReturn.update).not.toHaveBeenCalled();
    void tx;
  });

  it('answers the end-of-day GSTR-1 for one shop and day with the figures the register built', async () => {
    const { adapter, gst } = setup();
    gst.gstr1.mockResolvedValue({ gstin: '29ABCDE1234F1Z5', gstins: ['29ABCDE1234F1Z5'], summary: [{ section: 'b2cs' }], b2cs: [], warnings: ['w'], period: {} });
    const result = await adapter.gstr1ForDay('co-1', { shopId: SHOP, date: '2026-12-10' });
    expect(gst.gstr1).toHaveBeenCalledWith('co-1', { from: '2026-12-10', to: '2026-12-10', shopId: SHOP });
    expect(result).toStrictEqual({ gstin: '29ABCDE1234F1Z5', summary: [{ section: 'b2cs' }], b2cs: [], warnings: ['w'] });
  });

  it('knows which payment methods are cash, and the takings of a day', async () => {
    const { adapter } = setup();
    const db = {
      modeOfPayment: { findMany: jest.fn(async () => [{ name: ' upi cash ' }]) },
      paymentReceipt: { findMany: jest.fn(async () => [{ method: 'cash', amount: D(100) }, { method: 'UPI', amount: D(18) }]) },
      paymentEntry: { findMany: jest.fn(async () => [{ method: 'UPI CASH', amount: D(5) }]) },
    };
    expect([...(await adapter.cashPaymentMethods(db as never, 'co-1'))].sort()).toEqual(['CASH', 'UPI CASH']);
    const takings = await adapter.shopTakings(db as never, 'co-1', SHOP, SALE_DAY, new Date('2026-12-11T00:00:00.000Z'));
    expect(takings.byMethod).toEqual({ CASH: 100, UPI: 18, 'UPI CASH': 5 });
    expect(takings.cash.toString()).toBe('105');
    expect(takings.total.toString()).toBe('123');
  });
});
