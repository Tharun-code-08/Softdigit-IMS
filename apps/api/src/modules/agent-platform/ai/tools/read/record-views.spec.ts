import { Prisma } from '@prisma/client';
import type { CustomFieldSnapshot } from '@/common/config/custom-fields';
import type { OpenDocument } from '@/common/finance/open-documents';
import { encodePoRemarks } from '@/common/pdf/po-remarks';
import { PurchaseOrdersService } from '@/modules/purchase-orders/purchase-orders.service';
import type { RecordKind } from '../../../assistant/page-context';
import { claimsDraftMade } from '../../reply-guard';
import { MODEL_RESULT_BUDGET, fitForModel } from './fit-for-model';
import {
  COUNT_IS_BLIND, NOT_SHOWN, RecordLinks, customerView, invoiceView, ownFieldsOf, productView, purchaseOrderView, salesOrderView, stateOf, stockCountView, supplierBillView, supplierView,
  type OrderPapers, type PurchaseOrderRecord, type RecordContext,
} from './record-views';

const D = (value: number | string) => new Prisma.Decimal(value);
const on = (day: string) => new Date(`${day}T00:00:00.000Z`);

const context = (over: Partial<RecordContext> = {}, closed: RecordKind[] = []): RecordContext => ({
  today: on('2027-01-10'),
  timeZone: 'Asia/Kolkata',
  currency: 'INR',
  shop: 'Main',
  ownFields: {},
  links: new RecordLinks((kind) => !closed.includes(kind)),
  ...over,
});

const product = (code: string, description: string, uom = 'PCS') => ({ id: `id-${code}`, productCode: code, description, uom });

describe('invoiceView', () => {
  const line = { productId: 'p1', description: 'Blue Pen', quantity: D(20), uom: 'PCS', unitPrice: D('12.5'), gstRate: D(18), lineValue: D(295), entryUom: null, entryQuantity: null, entryRate: null };
  const invoice = (over: Record<string, unknown> = {}) =>
    ({
      id: 'i1', invoiceNumber: 'INV-0042', kind: 'INVOICE', status: 'PARTIALLY_PAID', invoiceDate: on('2026-12-01'), dueDate: on('2026-12-20'), customerId: 'c1', customer: { customerName: 'Kumar Traders' }, walkInName: null,
      discountAmount: D(0), taxAmount: D(45), totalValue: D(1000), paidValue: D(300), creditedValue: D(100), payments: [], salesOrder: null, debitNotes: [], againstInvoice: null, remarks: null, items: [line], ...over,
    }) as never;
  const more = { products: new Map([['p1', product('PEN-01', 'Blue Pen')]]), seesPayments: true };
  const view = (over: Record<string, unknown> = {}, about = context()) => invoiceView(invoice(over), about, more);

  it('says what is still owed, and how late it is by the day of the company', () => {
    expect(view()).toMatchObject({ number: 'INV-0042', state: 'Partially paid', total: '1000.00', paid: '300.00', credited: '100.00', stillOwed: '600.00', dueDate: '2026-12-20', overdue: true, daysOverdue: 21, customer: 'Kumar Traders', shop: 'Main', currency: 'INR' });
    expect(view().lines).toEqual([{ name: 'Blue Pen', code: 'PEN-01', quantity: 20, unit: 'PCS', rate: '12.50', taxPercent: 18, total: '295.00' }]);
  });

  it('is late from the day after the due date', () => {
    expect(view({ dueDate: on('2027-01-10') })).toMatchObject({ overdue: false, dueInDays: 0 });
    expect(view({ dueDate: on('2027-01-09') })).toMatchObject({ overdue: true, daysOverdue: 1 });
    expect(view({ dueDate: on('2027-01-15') })).toMatchObject({ overdue: false, dueInDays: 5 });
    expect(view({ dueDate: null })).toMatchObject({ dueDate: 'none set', overdue: false });
  });

  it('is never late when nothing is owed on it', () => {
    expect(view({ status: 'PAID', paidValue: D(900) })).toMatchObject({ stillOwed: '0.00', overdue: false });
    for (const status of ['DRAFT', 'VOID']) expect(view({ status })).toMatchObject({ stillOwed: '0.00', overdue: false });
    expect(view({ creditedValue: D(700) })).toMatchObject({ stillOwed: '0.00', overdue: false });
    expect(view({ status: 'PAID', paidValue: D(900) })).not.toHaveProperty('daysOverdue');
  });

  it('says nothing about a due date the company does not show', () => {
    expect(Object.keys(view({ dueDate: undefined })).filter((key) => /due/i.test(key))).toEqual([]);
  });

  it('gives the last payment that still stands, to who may see payments', () => {
    const paid = (day: string, amount: number, reversedAt: Date | null = null) => ({ receiptDate: on(day), createdAt: on(day), amount: D(amount), method: 'UPI', reversedAt });
    const payments = [paid('2026-12-05', 100), paid('2026-12-08', 200), paid('2026-12-09', 999, on('2026-12-10'))];
    expect(view({ payments }).lastPayment).toBe('2026-12-08, 200.00, UPI');
    expect(invoiceView(invoice({ payments }), context(), { ...more, seesPayments: false }).lastPayment).toBe(NOT_SHOWN);
    expect(view({ payments: [payments[2]] })).not.toHaveProperty('lastPayment');
  });

  it('keeps the currency it was written in, and names a walk-in buyer', () => {
    expect(view({ walkInName: 'Ravi', customer: { customerName: 'Walk-in customer' } }, context({ currency: 'AED' }))).toMatchObject({ currency: 'AED', customer: 'Ravi (Walk-in customer)' });
  });

  it('takes the lines of its order when it has none of its own', () => {
    const view2 = view({ items: [], billLines: [{ ...line, description: 'Masala dosa', productId: null }] });
    expect(view2).toMatchObject({ lineCount: 1, lines: [{ name: 'Masala dosa' }] });
  });

  it('says how many of its lines fit, and never passes a part of them as all', () => {
    const items = Array.from({ length: 200 }, (_, i) => ({ ...line, description: `Item number ${i}` }));
    const fitted = fitForModel(view({ items, remarks: 'x'.repeat(5_000) })) as { lineCount: number; lines: unknown[]; note: string; stillOwed: string };
    expect(JSON.stringify(fitted).length).toBeLessThan(MODEL_RESULT_BUDGET + 200);
    expect(fitted).toMatchObject({ lineCount: 200, stillOwed: '600.00', note: expect.stringContaining('of 200') });
    expect(fitted.lines.length).toBeGreaterThan(15);
  });

  it('points at its customer and its order, only where the person may open them', () => {
    const salesOrder = { id: 'so1', soNumber: 'SO-7' };
    const open = context();
    expect(view({ salesOrder }, open).salesOrder).toBe('SO-7');
    expect(open.links.records).toEqual([{ kind: 'customer', id: 'c1', number: 'Kumar Traders' }, { kind: 'sales-order', id: 'so1', number: 'SO-7' }]);
    const closed = context({}, ['customer', 'sales-order']);
    expect(view({ salesOrder }, closed)).toMatchObject({ salesOrder: NOT_SHOWN, customer: 'Kumar Traders' });
    expect(closed.links.records).toEqual([]);
  });
});

describe('salesOrderView', () => {
  const item = (code: string, quantity: number, shippedQty: number) => ({
    description: null, product: product(code, `Product ${code}`), quantity: D(quantity), shippedQty: D(shippedQty), uom: 'PCS', unitPrice: D(10), cgstRate: D(9), sgstRate: D(9), igstRate: D(0), lineValue: D(quantity * 10),
  });
  const order = (over: Record<string, unknown> = {}) =>
    ({
      id: 'so1', soNumber: 'SO-7', status: 'CONFIRMED', orderDate: on('2027-01-02'), expectedDate: null, customerId: 'c1', customer: { customerName: 'Kumar Traders' }, taxAmount: D(0), totalValue: D(150),
      invoices: [], deliveryNotes: [], salesQuotation: null, remarks: null, items: [item('A', 10, 10), item('B', 5, 2)], ...over,
    }) as never;

  it('says what is still to ship, line by line', () => {
    const view = salesOrderView(order(), context());
    expect(view).toMatchObject({ state: 'Confirmed, partly shipped', linesStillToShip: 1, invoices: 'none' });
    expect(view.lines).toMatchObject([{ code: 'A', ordered: 10, shipped: 10, stillToShip: 0, taxPercent: 18 }, { code: 'B', ordered: 5, shipped: 2, stillToShip: 3 }]);
    expect(salesOrderView(order({ items: [item('A', 10, 0)] }), context()).state).toBe('Confirmed, nothing shipped yet');
  });

  it('has nothing to ship before it is confirmed and after it is closed', () => {
    for (const status of ['DRAFT', 'CLOSED', 'CANCELLED']) {
      const view = salesOrderView(order({ status }), context());
      expect(view).not.toHaveProperty('linesStillToShip');
      expect(JSON.stringify(view)).not.toContain('stillToShip');
    }
  });
});

describe('purchaseOrderView', () => {
  const item = (code: string, orderQty: number, over: Record<string, unknown> = {}) => ({ productId: `id-${code}`, orderQty, rate: 10, lineValue: orderQty * 10, lineDescription: null, entryUom: null, entryQuantity: null, entryRate: null, product: product(code, `Product ${code}`), ...over });
  const row = (code: string, orderedQty: number, receivedQty: number, remainingQty = Math.max(0, orderedQty - receivedQty)) => ({ productId: `id-${code}`, productCode: code, orderedQty, receivedQty, remainingQty });
  const order = (items: unknown[], receiptProgress: unknown[], over: Record<string, unknown> = {}) =>
    ({
      id: 'po1', poNumber: 'PO-00012', poDate: '2026-12-01T00:00:00.000Z', status: 'CONFIRMED', lifecycleStatus: 'PARTIALLY_RECEIVED', supplierId: 's1', supplier: 'Acme Foods', oneTimeSupplierName: null,
      remarks: null, totalValue: 150, items, receiptProgress, ...over,
    }) as unknown as PurchaseOrderRecord;
  const none: OrderPapers = { receipts: [], bills: [] };
  const view = (one: PurchaseOrderRecord, papers = none, about = context()) => purchaseOrderView(one, about, { products: new Map([['id-A', product('A', 'Product A', 'BOX')]]), papers });
  const figures = (one: PurchaseOrderRecord) => (view(one).lines as Array<Record<string, number>>).map(({ ordered, received, stillToCome }) => [ordered, received, stillToCome]);

  it('says for each line what came and what is still to come', () => {
    const made = view(order([item('A', 10), item('B', 5)], [row('A', 10, 4), row('B', 5, 0)]));
    expect(made).toMatchObject({ state: 'Partially received', linesStillToCome: 2, supplier: 'Acme Foods', receipts: 'none', bills: 'none' });
    expect(made.lines).toMatchObject([{ code: 'A', ordered: 10, received: 4, stillToCome: 6, unit: 'BOX' }, { code: 'B', ordered: 5, received: 0, stillToCome: 5 }]);
  });

  it('shares what came of a product among its lines, and does not count it twice', () => {
    expect(figures(order([item('A', 10), item('A', 5)], [row('A', 10, 12), row('A', 5, 12, 3)]))).toEqual([[10, 10, 0], [5, 2, 3]]);
    expect(figures(order([item('A', 10), item('A', 5)], [row('A', 10, 17), row('A', 5, 17)]))).toEqual([[10, 10, 0], [5, 7, 0]]);
  });

  it.each([0, 3, 10, 12, 15])('says the same as the page of the order when %d of 10 and 5 have come', (came) => {
    const page = new PurchaseOrdersService(...(Array(9).fill({}) as ConstructorParameters<typeof PurchaseOrdersService>)) as unknown as { withLifecycle(po: object): object; serialize(po: object): PurchaseOrderRecord };
    const line = (orderQty: number, minute: number) => ({ ...item('A', orderQty), id: `l${minute}`, createdAt: new Date(2027, 0, 1, 9, minute) });
    const made = { ...order([], []), status: 'CONFIRMED', items: [line(5, 2), line(10, 1)], goodsReceipts: [{ status: 'POSTED', items: [{ productId: 'id-A', quantity: D(came) }] }] };
    const shown = page.serialize(page.withLifecycle(made));
    expect(figures(shown).map(([ordered, , stillToCome]) => [ordered, stillToCome])).toEqual(shown.receiptProgress.map(({ orderedQty, remainingQty }) => [orderedQty, remainingQty]));
    expect(figures(shown).reduce((sum, [, received]) => sum + received, 0)).toBe(came);
  });

  it('is received when all came, and says nothing of it before it is confirmed', () => {
    expect(view(order([item('A', 10)], [row('A', 10, 10)]))).toMatchObject({ state: 'Fully received', linesStillToCome: 0 });
    expect(view(order([item('A', 10)], [row('A', 10, 0)])).state).toBe('Confirmed, nothing received yet');
    const unsent = view(order([item('A', 10)], [], { status: 'DRAFT', lifecycleStatus: 'DRAFT' }));
    expect(unsent.state).toBe('Not confirmed yet');
    expect(JSON.stringify(unsent)).not.toMatch(/stillToCome|received/i);
  });

  it('reads the GST of each line out of the remarks, and shows only what a person wrote there', () => {
    const remarks = encodePoRemarks('Call before you come', { lineItemTaxes: [{ lineIndex: 0, productId: 'id-A', taxPercent: 18 }], shippingAmount: 50 });
    expect(view(order([item('A', 10)], [row('A', 10, 0)], { remarks }))).toMatchObject({ remarks: 'Call before you come', tax: '18.00', shipping: '50.00', total: '168.00', lines: [{ taxPercent: 18, total: '118.00' }] });
    const inclusive = encodePoRemarks('', { lineItemTaxes: [{ lineIndex: 0, productId: 'id-A', taxPercent: 25 }], pricesIncludeTax: true });
    expect(view(order([item('A', 10)], [row('A', 10, 0)], { remarks: inclusive, totalValue: 100 }))).toMatchObject({ tax: '20.00', total: '100.00', lines: [{ total: '100.00' }] });
  });

  it('names its receipts and bills, and keeps them from who may not see them', () => {
    const papers: OrderPapers = { receipts: [{ id: 'g1', grNumber: 'GR-0001', grDate: on('2026-12-05'), status: 'POSTED' }], bills: [{ id: 'b1', billNumber: 'BILL-9', billDate: on('2026-12-06'), status: 'ISSUED', totalValue: D(400) }] };
    const one = order([item('A', 10)], [row('A', 10, 4)]);
    const open = context();
    expect(view(one, papers, open)).toMatchObject({ receipts: 'GR-0001 (2026-12-05, Posted to stock)', bills: 'BILL-9 (2026-12-06, 400.00, Issued)' });
    expect(open.links.records.map(({ kind, id }) => [kind, id])).toEqual([['supplier', 's1'], ['goods-receipt', 'g1'], ['supplier-bill', 'b1']]);
    const closed = context({}, ['goods-receipt', 'supplier-bill', 'supplier']);
    const seen = view(one, papers, closed);
    expect(seen).toMatchObject({ receipts: NOT_SHOWN, bills: NOT_SHOWN });
    expect(JSON.stringify(seen)).not.toMatch(/GR-0001|BILL-9|400/);
    expect(closed.links.records).toEqual([]);
  });

  it('starts a long order with what is still to come', () => {
    const items = Array.from({ length: 40 }, (_, i) => item(`P${i}`, 1));
    const made = view(order(items, items.map((_, i) => row(`P${i}`, 1, i === 39 ? 0 : 1))));
    expect((made.lines as Array<{ code: string }>)[0]!.code).toBe('P39');
    expect(made.lineCount).toBe(40);
  });
});

describe('supplierBillView', () => {
  const bill = (over: Record<string, unknown> = {}) =>
    ({
      id: 'b1', billNumber: 'BILL-9', status: 'PARTIALLY_PAID', billDate: on('2026-12-06'), dueDate: on('2027-01-05'), supplierId: 's1', supplier: { supplierName: 'Acme Foods' }, purchaseOrder: null, goodsReceipt: null,
      supplierInvoiceNumber: 'AF/77', supplierInvoiceDate: null, totalValue: D(1000), paidValue: D(200), debitedValue: D(50), tdsAmount: D(20), remarks: null, items: [], ...over,
    }) as never;

  it('takes off what was paid, sent back and deducted as tax', () => {
    expect(supplierBillView(bill(), context())).toMatchObject({ total: '1000.00', paid: '200.00', returnsSetAgainstIt: '50.00', tdsDeducted: '20.00', stillToPay: '730.00', overdue: true, daysOverdue: 5, suppliersInvoice: 'AF/77' });
    expect(supplierBillView(bill({ status: 'VOID' }), context())).toMatchObject({ stillToPay: '0.00', overdue: false });
  });

  it('names a one-time supplier by their own name', () => {
    const view = supplierBillView(bill({ supplier: { supplierName: 'One Time Supplier' }, purchaseOrder: { id: 'po1', poNumber: 'PO-1', oneTimeSupplierName: 'Ravi' } }), context());
    expect(view.supplier).toBe('Ravi (one-time supplier)');
  });
});

describe('stockCountView', () => {
  const item = (code: string, over: Record<string, unknown> = {}) => ({ product: product(code, `Product ${code}`), countedQty: D(0), expectedQty: null, countedAt: null, recountRequired: false, approvalReason: null, varianceReason: null, serialNumbers: [], serialTracked: 71, serialOnHand: 72, ...over });
  const count = (status: string, items: unknown[]) =>
    ({ id: 'n1', sessionNumber: 'STC-3', status, name: null, createdAt: new Date('2027-01-09T20:00:00.000Z'), scheduledDate: null, remarks: null, items, history: [{ expectedQty: D(73) }], people: [{ id: 'u9', name: 'Asha' }] }) as never;
  const counted = (code: string, countedQty: number, expectedQty: number | null, over = {}) => item(code, { countedQty: D(countedQty), expectedQty: expectedQty === null ? null : D(expectedQty), countedAt: on('2027-01-10'), ...over });

  it.each(['DRAFT', 'COUNTING', 'REJECTED'])('says nothing of the stock on record while it is %s, to nobody', (status) => {
    // As its approver gets it, with every figure in it.
    const view = stockCountView(count(status, [counted('A', 4, 74), item('B')]), context());
    expect(view).toMatchObject({ linesCounted: 1, linesNotCounted: 1, rule: COUNT_IS_BLIND, lines: [{ code: 'B', counted: 'not counted yet' }, { code: 'A', counted: 4 }] });
    expect(JSON.stringify(view)).not.toMatch(/onRecord|difference|7[1-4]/);
  });

  it('gives the differences once it was sent, those first', () => {
    const view = stockCountView(count('POSTED', [counted('A', 4, 4), counted('B', 3, 5, { varianceReason: 'THEFT_OR_LOSS' }), item('C')]), context());
    expect(view).toMatchObject({ state: 'Posted to stock', linesWithADifference: 1, linesNotCounted: 1, madeOn: '2027-01-10' });
    expect(view.lines).toMatchObject([{ code: 'B', counted: 3, onRecord: 5, difference: -2, reason: 'theft or loss' }, { code: 'A', counted: 4, onRecord: 4, difference: 0 }]);
    expect(JSON.stringify(view)).not.toContain('Asha');
  });
});

describe('productView', () => {
  const one = (over: Record<string, unknown> = {}) =>
    ({
      id: 'p1', description: 'Blue Pen', productCode: 'PEN-01', isActive: true, isTemplate: false, category: 'Stationery', uom: 'PCS', sellingPrice: 15, purchasePrice: 9.1234, mrp: null, effectiveGstRate: '18', totalStock: 30,
      stockByShop: { main: 26, town: 4 }, plants: [{ shopId: 'main', minStockLevel: 5 }, { shopId: 'town', minStockLevel: 10 }], ...over,
    }) as never;

  it('gives the stock of each shop by its name', () => {
    const view = productView(one(), context({ shop: null }), new Map([['main', 'Main'], ['town', 'Town']]));
    expect(view).toMatchObject({ name: 'Blue Pen', code: 'PEN-01', totalStock: 30, sellingPrice: '15.00', purchasePrice: '9.1234', stockByShop: [{ shop: 'Main', stock: 26, minimum: 5 }, { shop: 'Town', stock: 4, minimum: 10 }] });
  });

  it('sends a product with variants to them, instead of saying that there is none', () => {
    const view = productView(one({ isTemplate: true, totalStock: 0, stockByShop: {} }), context(), new Map());
    expect(view).toMatchObject({ stock: expect.stringContaining('variants') });
    expect(view).not.toHaveProperty('totalStock');
  });
});

describe('customerView and supplierView', () => {
  const party = { phone: '98765', email: 'a@b.in', street: null, city: 'Pune', state: null, postalCode: null, taxId: null, paymentTerms: null, isActive: true };
  const customer = { ...party, id: 'c1', customerName: 'Kumar Traders', customerCode: 'CUS-1', creditLimit: D(1000) } as never;
  const supplier = { ...party, id: 's1', supplierName: 'Acme Foods', supplierCode: 'SUP-1', contactPerson: null, accountNumber: '000111222', iban: 'XX99', bankName: 'Some Bank' } as never;
  const bill = (number: string, open: number, dueDate: string | null, documentDate = '2026-12-01'): OpenDocument => ({ id: `id-${number}`, number, kind: 'INVOICE', partyId: 'c1', documentDate: on(documentDate), dueDate: dueDate ? on(dueDate) : null, total: D(open), open: D(open) });

  it('says what is owed, how much of it is late, and the five bills due longest', () => {
    const open = [bill('INV-6', 1, '2027-02-01'), bill('INV-1', 100, '2026-12-31'), bill('INV-2', 50, null, '2027-01-09'), bill('INV-3', 1, '2027-01-20'), bill('INV-4', 1, '2027-01-21'), bill('INV-5', 1, '2027-01-22')];
    const about = context();
    const view = customerView(customer, about, open);
    expect(view).toMatchObject({ owesUs: { total: '154.00', late: '150.00', openBills: 6, lateBills: 2, currency: 'INR' }, creditLimit: '1000.00', creditLeft: '846.00' });
    const { oldest } = view.owesUs as { oldest: string };
    expect(oldest.split('; ')).toEqual([expect.stringMatching(/^INV-1: 100\.00 of 2026-12-01, 10 days late$/), expect.stringMatching(/^INV-2: 50\.00 of 2027-01-09, 1 day late$/), expect.stringContaining('INV-3'), expect.stringContaining('INV-4'), expect.stringContaining('INV-5')]);
    expect(about.links.records.map(({ id }) => id)).toEqual(['id-INV-1', 'id-INV-2', 'id-INV-3', 'id-INV-4', 'id-INV-5']);
  });

  it('keeps what is owed from who may not see these bills', () => {
    expect(customerView(customer, context(), null)).toMatchObject({ owesUs: NOT_SHOWN, creditLimit: '1000.00' });
    expect(customerView(customer, context(), null)).not.toHaveProperty('creditLeft');
    expect(supplierView(supplier, context(), null).weOwe).toBe(NOT_SHOWN);
    expect(supplierView(supplier, context(), []).weOwe).toMatchObject({ total: '0.00', openBills: 0, oldest: 'none' });
  });

  it('does not hand out the bank details of a supplier', () => {
    expect(JSON.stringify(supplierView(supplier, context(), []))).not.toMatch(/000111222|XX99|Some Bank/);
  });
});

describe('ownFieldsOf', () => {
  const field = (fieldKey: string, over: Partial<CustomFieldSnapshot> = {}): CustomFieldSnapshot => ({ fieldKey, label: `Label of ${fieldKey}`, fieldType: 'text', required: false, searchable: false, readRoles: [], writeRoles: [], sortOrder: 0, ...over });

  it('gives those that hold something, by label, with an option in its words', () => {
    const fields = [field('route', { sortOrder: 2 }), field('grade', { fieldType: 'select', options: [{ value: 'a', label: 'First quality' }], sortOrder: 1 }), field('fragile', { fieldType: 'boolean', sortOrder: 3 }), field('empty')];
    expect(Object.entries(ownFieldsOf({ route: 'North', grade: 'a', fragile: false, empty: null, gone: 'x' }, fields, 'SALES'))).toEqual([['Label of grade', 'First quality'], ['Label of route', 'North'], ['Label of fragile', 'No']]);
  });

  it('leaves out a field this role may not read, and more than ten', () => {
    expect(ownFieldsOf({ margin: '12' }, [field('margin', { readRoles: ['OWNER'] })], 'SALES')).toEqual({});
    const many = Array.from({ length: 14 }, (_, i) => field(`f${i}`, { sortOrder: i }));
    expect(Object.keys(ownFieldsOf(Object.fromEntries(many.map(({ fieldKey }) => [fieldKey, 'x'])), many, 'SALES'))).toHaveLength(10);
    expect(ownFieldsOf(null, many, 'SALES')).toEqual({});
  });
});

describe('the words for how a record stands', () => {
  it('never read as if the assistant had prepared something', () => {
    const kinds = ['invoice', 'supplier-bill', 'sales-order', 'purchase-order', 'goods-receipt', 'goods-issue', 'stock-transfer', 'sales-quotation', 'delivery-note', 'stock-count'] as const;
    for (const kind of kinds) {
      for (const status of ['DRAFT', 'CONFIRMED', 'POSTED', 'APPROVED', 'SENT']) {
        expect([kind, status, claimsDraftMade(`Status: ${stateOf(kind, status)}`)]).toEqual([kind, status, false]);
      }
      expect(stateOf(kind, 'DRAFT')).toMatch(/^Not .* yet$/);
    }
    expect(stateOf('invoice', 'SOMETHING_NEW')).toBe('Something new');
  });
});
