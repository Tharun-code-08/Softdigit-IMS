import { describe, expect, it } from 'vitest';
import { CONTRACTS } from '@/contracts/index';
import requests from '@/contracts/requests.json';
import { emptyExpense, expenseBody } from '@/lib/cash-expense';
import { commentRequest } from '@/lib/comments';
import { customerBody, EMPTY_CUSTOMER } from '@/lib/customer-form';
import { newBillLine } from '@/lib/documents/bill-lines';
import { billBody, billCore, emptyBill } from '@/lib/documents/bill-form';
import { emptyOrder, orderCore, orderExtras } from '@/lib/documents/order-form';
import { emptyQuote, quoteCore, quoteExtras } from '@/lib/documents/quote-form';
import { addProductLine, freeLine } from '@/lib/documents/sale-lines';
import { billBody as supplierBillBody, emptyBill as emptySupplierBill, emptyReceiptBill, receiptBillBody, termsBody } from '@/lib/documents/supplier-bill-form';
import { emptyIssue, goodsIssueBody, manualLine } from '@/lib/goods-issue-form';
import { emptyForm, paymentBody } from '@/lib/payment-form';
import { lowStockSeen } from '@/lib/order-seed';
import { emptyPurchaseOrder, purchaseOrderBody, type PoLineDraft } from '@/lib/po-form';
import { inviteBody } from '@/lib/people';
import { cashTaken, tillLines, tillPayments, withReferences } from '@/lib/pos/till';
import { walkInFields } from '@/lib/pos/walk-in';
import { emptyProduct, productBody, type ProductRules } from '@/lib/product-form';
import { emptyReceipt, receiptBody, type ReceiptLine } from '@/lib/receipt-form';
import { EMPTY_SUPPLIER, supplierBody } from '@/lib/supplier-form';

/**
 * src/contracts/requests.json: what the app sends to make each kind of record. The server has to go on taking these for as long as somebody uses this
 * version, and its tests send them (apps/api/test/phone-answers.e2e-spec.ts). Here they are made again by the rules of the forms. When this fails, a rule has
 * changed: write the new body into the file. What was released before stays in released-contracts.
 */
const [shopId, today, later] = ['{shopId}', '{today}', '{later}'];
const PHONE = '98400 12345';
const customer = { id: '{customerId}', customerName: 'Anand Stores', customerCode: 'C-1', shopId };
const supplier = { id: '{supplierId}', supplierName: 'Kumar Traders' };
const rice = { id: '{productId}', productCode: 'RICE', description: 'Rice', uom: 'PCS', sellingPrice: 20 };
const [riceLine] = addProductLine([], rice);
const RULES: ProductRules = { rates: ['0', '5', '18'], company: { own: [], mandatory: new Set(), hidden: new Set() }, makesCode: true, hasSerials: false };

const order = { ...emptyOrder(shopId, today), customer, expectedDate: later, remarks: ' Call first ', lines: [{ ...riceLine, quantity: '2', unitPrice: '18.50', discount: '1' }] };
const quote = { ...emptyQuote(shopId, today), customer, validUntil: later, remarks: 'For two weeks', lines: [{ ...riceLine, quantity: '2', unitPrice: '18.50' }] };
const bill = { ...emptyBill(shopId, today), customer, dueDate: later, remarks: 'Second floor', lines: [{ ...riceLine, quantity: '2' }, { ...freeLine('f1'), label: 'Delivery', unitPrice: '50' }] };
const walkInBill = { ...emptyBill(shopId, today), isWalkIn: true, walkInName: 'Meena', walkInPhone: PHONE, lines: [{ ...freeLine('f1'), label: 'Repair', unitPrice: '50' }] };

const sale = { shopId, walkIn: true, lines: tillLines([{ productId: rice.id, label: 'RICE — Rice', uom: 'PCS', quantity: '2', discount: '1' }]).lines };
const paid = tillPayments('39', 'CASH', { method: 'UPI', amount: '9' }).payments ?? [];
const cash = new Set(['CASH']);

const orderLine: PoLineDraft = { key: 'l1', productId: rice.id, label: 'RICE — Rice', lineDescription: 'Rice', lineCategory: '', currentStock: 0, minStock: 0, orderQty: '4', uom: 'PCS', rate: '10', taxPercent: '', nonTaxable: false };
const purchase = { ...emptyPurchaseOrder({ shopId, today, requisitioner: '' }), supplier, lines: [orderLine] };
/** The person has seen more of it than there ever is, so it is never ordered twice. */
const lowLine: PoLineDraft = { ...orderLine, onTheWay: 0, seen: 100000 };
/** The remarks carry the printed fields of the order, packed as text (lib/po-document). To the server they are words. */
const withWords = (body: ReturnType<typeof purchaseOrderBody>) => ({ ...body, remarks: body.remarks ? '{words}' : '' });

const receiptLine: ReceiptLine = { lineId: 'l1', productId: rice.id, label: 'RICE — Rice', quantity: '3', uom: 'PCS', purchaseRate: '10', storageLocationId: '', expiryDate: later, batchNumber: 'B-1' };
const receipt = { ...emptyReceipt(shopId, today), supplierName: supplier.supplierName };
const received = { defaultLocationId: '{storageLocationId}', own: [] };

const expense = { ...emptySupplierBill(shopId, today), supplier, supplierInvoiceNumber: '{CODE}', supplierInvoiceDate: today, dueDate: later, remarks: 'April', lines: [{ ...newBillLine('l1'), description: 'Electricity', unitCost: '500' }] };
const ofReceipt = { ...emptyReceiptBill(), supplier, billDate: today, supplierInvoiceNumber: '{CODE}', prices: { '{grItemId}': '10' }, rates: { '{grItemId}': '5' } };

const MADE: Record<string, [string, unknown]> = {
  customer: ['/customers', { ...customerBody({ ...EMPTY_CUSTOMER, customerName: '{name}', phone: PHONE, taxId: '29abcde1234f1zw', pan: 'ABCDE1234F', street: '12 Bazaar Street', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001' }, false).body, shopId }],
  supplier: ['/suppliers', supplierBody({ ...EMPTY_SUPPLIER, supplierName: '{name}', contactPerson: 'Meena', phone: '98400 54321', city: 'Chennai', paymentTerms: 'Net 30' }, false).body],
  invitation: ['/users/invite', inviteBody({ email: ' {email} ', name: 'Anil', role: 'SALES', shopId })],
  product: [
    '/products',
    productBody(
      { ...emptyProduct(shopId), code: '{CODE}', name: 'Basmati rice', category: 'e2e', sellingPrice: '20.50', purchasePrice: '12', mrp: '25', gstRate: '5', hsnCode: '1006', brand: 'Sri', openingStock: '5', minStock: '2', expiryDate: later },
      RULES,
    ),
  ],
  'product without a code': ['/products', productBody({ ...emptyProduct(shopId), name: 'Loose tea', category: 'e2e', sellingPrice: '10' }, RULES)],
  'order, worked out': ['/sales-orders/preview', orderCore(order)],
  order: ['/sales-orders', { ...orderCore(order), ...orderExtras(order) }],
  'quote, worked out': ['/sales-quotations/preview', quoteCore(quote)],
  quote: ['/sales-quotations', { ...quoteCore(quote), ...quoteExtras(quote) }],
  'bill, worked out': ['/invoices/preview', billCore(bill)],
  bill: ['/invoices', billBody(billCore(bill)!, bill)],
  'bill of a walk-in buyer': ['/invoices', billBody(billCore(walkInBill)!, walkInBill)],
  'sale, worked out': ['/pos/sales/preview', sale],
  sale: ['/pos/sales', { ...sale, ...walkInFields('Meena', PHONE), payments: withReferences(paid, { UPI: 'UPI-2' }, cash), amountReceived: cashTaken('39', paid, cash, '50').amountReceived }],
  'purchase order': ['/purchase-orders', withWords(purchaseOrderBody(purchase))],
  'purchase order from a one-time supplier': ['/purchase-orders', withWords(purchaseOrderBody({ ...purchase, poType: 'ONE_TIME', supplier: null, oneTime: { name: 'Murugan', phone: '98400 54321', email: '' } }))],
  'purchase order of what is low': ['/purchase-orders', { ...withWords(purchaseOrderBody({ ...purchase, lines: [lowLine] })), ...lowStockSeen([lowLine]) }],
  'purchase order from a quote': ['/purchase-orders', withWords(purchaseOrderBody({ ...purchase, rfqId: '{rfqId}', lines: [{ ...orderLine, rfqItemId: '{rfqItemId}', most: 10 }] }))],
  'goods receipt': ['/goods-receipts', receiptBody({ ...receipt, inwardShift: 'DAY_SHIFT', supplierRef: 'DC-7', remarks: 'Two boxes', lines: [receiptLine] }, { ...received, receiptType: 'FULL' })],
  'goods receipt of an order': ['/goods-receipts', receiptBody({ ...receipt, lines: [{ ...receiptLine, quantity: '1', expiryDate: '', batchNumber: '' }] }, { ...received, receiptType: 'PARTIAL', purchaseOrderId: '{orderId}' })],
  'goods issue': ['/goods-issues', goodsIssueBody({ ...emptyIssue(shopId, today, 'Others'), otherReason: 'Sample', notes: 'For the fair', lines: [manualLine(rice, false)] }, [])],
  'supplier bill, worked out': ['/supplier-bills/preview', supplierBillBody(expense, false)],
  'supplier bill': ['/supplier-bills', { ...supplierBillBody(expense, false), ...termsBody(expense, []) }],
  'supplier bill of a goods receipt': ['/supplier-bills/from-gr/{receiptId}', { ...receiptBillBody(ofReceipt), ...termsBody(ofReceipt, []) }],
  'payment of a customer': ['/payments', { ...paymentBody('customer', '{invoiceId}', { ...emptyForm(today), amount: '10.50', method: 'UPI', reference: 'UPI-1', remarks: 'Part of it' }), idempotencyKey: '{key}' }],
  'payment to a supplier': ['/supplier-payments', { ...paymentBody('supplier', '{supplierBillId}', { ...emptyForm(today), amount: '10.50', method: 'Cash' }), idempotencyKey: '{key}' }],
  'cash expense': ['/accounting/cash-expenses', expenseBody({ ...emptyExpense(shopId, today), amount: '250.50', note: ' Tea and snacks ', accountId: '{expenseAccountId}', reference: '77' }, 'Cash')],
  shift: ['/pos/shifts', { shopId, openingCash: 100 }],
  comment: ['/goods-receipts/{receiptId}/comments', { key: '{key}', ...commentRequest({ body: ' Two boxes came wet ', files: [{ key: '{key}', name: 'photo-1.jpg', size: 1200 }] }) }],
};

describe('what the app sends', () => {
  it('is what its forms make', () => {
    // As it goes out: what is not filled in is not there.
    const made = Object.entries(MADE).map(([name, [path, body]]) => ({ name, path, body: JSON.parse(JSON.stringify(body)) as unknown }));
    for (const one of made) expect(requests.find(({ name }) => name === one.name)).toEqual(one);
    expect(requests.map(({ name }) => name).sort()).toEqual(Object.keys(MADE).sort());
  });

  it('is there for every record that a contract says is made', () => {
    const paths = new Set(requests.map(({ path }) => path.replace(/\{\w+\}/g, ':id')));
    const makes = CONTRACTS.filter(({ method, path }) => method === 'POST' && path !== '/auth/mobile/refresh').map(({ path }) => path);
    expect(makes.filter((path) => !paths.has(path))).toEqual([]);
  });
});
