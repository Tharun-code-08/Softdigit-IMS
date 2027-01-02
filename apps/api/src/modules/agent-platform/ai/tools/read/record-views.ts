import { Prisma } from '@prisma/client';
import { canReadField } from '@/common/config/custom-field-values';
import type { CustomFieldSnapshot } from '@/common/config/custom-fields';
import { summarizeOpen, type OpenDocument } from '@/common/finance/open-documents';
import { parsePoRemarks, taxPercentForPoLine } from '@/common/pdf/po-remarks';
import { leftOnLines } from '@/common/purchasing/order-progress';
import { businessDate } from '@/common/utils/business-date';
import { supplierDisplayName } from '@/common/utils/casual-parties';
import type { CustomersService } from '@/modules/customers/customers.service';
import type { DeliveryNotesService } from '@/modules/dispatch/delivery-notes.service';
import type { GoodsIssuesService } from '@/modules/goods-issues/goods-issues.service';
import type { GoodsReceiptsService } from '@/modules/goods-receipts/goods-receipts.service';
import type { InvoicesService } from '@/modules/invoices/invoices.service';
import type { ProductsService } from '@/modules/products/products.service';
import type { PurchaseOrdersService } from '@/modules/purchase-orders/purchase-orders.service';
import type { SalesOrdersService } from '@/modules/sales-orders/sales-orders.service';
import type { SalesQuotationsService } from '@/modules/sales-quotations/sales-quotations.service';
import type { StockTransfersService } from '@/modules/stock-transfers/stock-transfers.service';
import { COUNTABLE } from '@/modules/stocktake/stocktake-rules';
import type { StocktakeService } from '@/modules/stocktake/stocktake.service';
import type { SupplierBillsService } from '@/modules/supplier-bills/supplier-bills.service';
import type { SuppliersService } from '@/modules/suppliers/suppliers.service';
import type { RecordKind } from '../../../assistant/page-context';
import type { LookedUpRecord } from '../../answer-records';

/**
 * One record as the model reads it: its state in words, its lines, and the figures a person asks about (what is still to come,
 * still owed, how late), worked out here so that the model never has to. Only the fields named here leave: no ids of people,
 * no links. Pure: what a record does not carry itself comes in `RecordContext`.
 */

type Of<Service, Method extends keyof Service> = Service[Method] extends (...args: never[]) => Promise<infer Result> ? Result : never;
export type InvoiceRecord = Of<InvoicesService, 'get'>;
export type SalesOrderRecord = Of<SalesOrdersService, 'get'>;
export type PurchaseOrderRecord = Of<PurchaseOrdersService, 'get'>;
export type GoodsReceiptRecord = Of<GoodsReceiptsService, 'get'>;
export type SupplierBillRecord = Of<SupplierBillsService, 'get'>;
export type StockCountRecord = Of<StocktakeService, 'detail'>;
export type QuotationRecord = Of<SalesQuotationsService, 'get'>;
export type DeliveryNoteRecord = Of<DeliveryNotesService, 'get'>;
export type GoodsIssueRecord = Of<GoodsIssuesService, 'get'>;
export type StockTransferRecord = Of<StockTransfersService, 'get'>;
export type CustomerRecord = Of<CustomersService, 'get'>;
export type SupplierRecord = Of<SuppliersService, 'get'>;
export type ProductRecord = Of<ProductsService, 'get'>;

export type RecordContext = {
  /** The company's day, as the UTC midnight a date column holds, and its time zone. */
  today: Date;
  timeZone: string;
  /** The currency the record's amounts are in. */
  currency: string;
  /** The name of the record's shop; null when it has none. */
  shop: string | null;
  /** The company's own fields, by their labels. */
  ownFields: Record<string, string>;
  links: RecordLinks;
};

/** A document has a number; a customer, a supplier and a product have a name. */
export type RecordView = { kind: RecordKind; id: string; state: string } & ({ number: string } | { name: string }) & Record<string, unknown>;

/** Said in place of a figure or a document that has rules of its own, which the person does not meet. */
export const NOT_SHOWN = 'not shown to you';
const MOST_LINKED = 10;

type LinkedDocument = { id: string; number: string; about?: Array<string | null | undefined> };

/** What a record points at: in words for the model, and kept beside them for the app to open. Only kinds the person may open. */
export class RecordLinks {
  readonly records: LookedUpRecord[] = [];

  constructor(private readonly mayOpen: (kind: RecordKind) => boolean) {}

  /** "GR-0001 (2026-12-01, Posted to stock); GR-0002 (…)", "none", or that they are not shown. */
  documents(kind: RecordKind, rows: readonly LinkedDocument[]): string {
    if (!this.mayOpen(kind)) return NOT_SHOWN;
    if (!rows.length) return 'none';
    this.records.push(...rows.map(({ id, number }) => ({ kind, id, number })));
    const said = rows.slice(0, MOST_LINKED).map(({ number, about = [] }) => {
      const words = about.filter(Boolean).join(', ');
      return words ? `${number} (${words})` : number;
    });
    return [...said, ...(rows.length > MOST_LINKED ? [`and ${rows.length - MOST_LINKED} more`] : [])].join('; ');
  }

  /** The one document a record was made from or became; nothing is said when there is none. */
  document(kind: RecordKind, row: LinkedDocument | null | undefined): string | undefined {
    return row ? this.documents(kind, [row]) : undefined;
  }

  party(kind: 'customer' | 'supplier', id: string | null | undefined, name: string): string {
    if (id && this.mayOpen(kind)) this.records.push({ kind, id, number: name });
    return name;
  }
}

type Amount = Prisma.Decimal | number | string | null | undefined;
const ZERO = new Prisma.Decimal(0);
const D = (value: Amount) => new Prisma.Decimal(value ?? 0);
const atLeastNothing = (value: Prisma.Decimal) => (value.isNegative() ? ZERO : value);

/** Two decimals always: the figures of an answer are compared with these. */
const money = (value: Amount) => D(value).toFixed(2);
const rate = (value: Amount) => (D(value).decimalPlaces() > 2 ? D(value).toFixed() : money(value));
const quantity = (value: Amount) => D(value).toNumber();
/** A figure that is only worth a word when there is one. */
const unlessNone = (value: Amount) => (D(value).isZero() ? undefined : money(value));
const day = (value: Date | string | null | undefined) => (value ? (typeof value === 'string' ? value : value.toISOString()).slice(0, 10) : undefined);
const text = (value: string | null | undefined, most = 300) => {
  const said = value?.replace(/\s+/g, ' ').trim();
  return said ? (said.length > most ? `${said.slice(0, most - 1)}…` : said) : undefined;
};

/** How a record stands, in the words of its page. What is not done yet is said as that: "draft" is the word for what the assistant prepares. */
const STATES: Record<Exclude<RecordKind, 'customer' | 'supplier' | 'product'>, Record<string, string>> = {
  invoice: { DRAFT: 'Not issued yet', ISSUED: 'Issued', PARTIALLY_PAID: 'Partially paid', PAID: 'Paid', VOID: 'Void' },
  'supplier-bill': { DRAFT: 'Not issued yet', ISSUED: 'Issued', PARTIALLY_PAID: 'Partially paid', PAID: 'Paid', VOID: 'Void' },
  'sales-order': { DRAFT: 'Not confirmed yet', CONFIRMED: 'Confirmed', FULFILLED: 'Fulfilled', CLOSED: 'Closed', CANCELLED: 'Cancelled' },
  'purchase-order': { DRAFT: 'Not confirmed yet', CONFIRMED: 'Confirmed', CANCELLED: 'Cancelled' },
  'goods-receipt': { DRAFT: 'Not posted to stock yet', POSTED: 'Posted to stock', DISPATCHED: 'Dispatched' },
  'goods-issue': { DRAFT: 'Not posted to stock yet', POSTED: 'Posted to stock', DISPATCHED: 'Dispatched' },
  'stock-transfer': { DRAFT: 'Not posted to stock yet', POSTED: 'Posted to stock', DISPATCHED: 'Dispatched, not received yet' },
  'sales-quotation': { DRAFT: 'Not sent yet', SENT: 'Sent', ACCEPTED: 'Accepted', USER_REQUESTED: 'Customer request', CONVERTED: 'Converted', CANCELLED: 'Cancelled' },
  'delivery-note': { DRAFT: 'Not delivered yet', POSTED: 'Delivered', CANCELLED: 'Cancelled' },
  'stock-count': {
    DRAFT: 'Not started yet', COUNTING: 'In progress', REJECTED: 'Recount required', PENDING_APPROVAL: 'Pending approval', APPROVED: 'Approved, not posted to stock yet', POSTED: 'Posted to stock',
    CANCELLED: 'Cancelled', SUBMITTED: 'Submitted', OPEN: 'Open', REVIEW: 'In review',
  },
};

export function stateOf(kind: keyof typeof STATES, status: string): string {
  const words = status.toLowerCase().replace(/_/g, ' ');
  return STATES[kind][status] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

const DAY_MS = 86_400_000;

type Due = { dueDate?: string; overdue?: boolean; daysOverdue?: number; dueInDays?: number };

/** Late from the day after the due date, while something is open. `undefined` is a date the company does not show. */
function dueOn(dueDate: Date | null | undefined, isOpen: boolean, today: Date): Due {
  if (dueDate === undefined) return {};
  if (dueDate === null) return { dueDate: 'none set', overdue: false };
  const days = Math.round((today.getTime() - dueDate.getTime()) / DAY_MS);
  const overdue = isOpen && days > 0;
  return { dueDate: day(dueDate), overdue, ...(overdue ? { daysOverdue: days } : isOpen ? { dueInDays: Math.abs(days) } : {}) };
}

const isOwed = (status: string) => status === 'ISSUED' || status === 'PARTIALLY_PAID';

/** A line that was entered in another unit: the quantities beside this are in the stock unit. */
const entered = (line: { entryUom?: string | null; entryQuantity?: Amount; entryRate?: Amount }) => (line.entryUom ? { enteredAs: `${quantity(line.entryQuantity)} ${line.entryUom} at ${rate(line.entryRate)}` } : {});

type Product = { productCode: string; description: string; uom?: string } | null | undefined;
const isPlaceholder = (product: Product) => Boolean(product?.description.startsWith('Service line ('));
/** A service line stands on a placeholder, whose code says nothing. */
const codeOf = (product: Product) => (product && !isPlaceholder(product) ? product.productCode : undefined);
const nameOf = (said: string | null | undefined, product: Product) => text(said, 80) ?? (isPlaceholder(product) ? 'Service' : text(product?.description, 80)) ?? 'Line';

/** The lines, with how many there are: a long record is cut to what fits, and the number still says all of them. */
const withLines = <Line>(lines: readonly Line[]) => (lines.length ? { lineCount: lines.length, lines: [...lines] } : {});

const MANY_LINES = 30;
/** On a long record the lines that are still open come first, as the end of it may not fit. */
const openFirst = <Line>(lines: Line[], isOpen: (line: Line) => boolean) => (lines.length > MANY_LINES ? [...lines.filter(isOpen), ...lines.filter((line) => !isOpen(line))] : lines);

const common = ({ shop, ownFields }: RecordContext) => ({ ...(shop ? { shop } : {}), ...(Object.keys(ownFields).length ? { ownFields } : {}) });

/** The company's own fields that hold something and that this role may see, by label, with an option in its words. */
export function ownFieldsOf(values: unknown, fields: readonly CustomFieldSnapshot[], role: string, most = 10): Record<string, string> {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return {};
  const held = values as Record<string, unknown>;
  const said = (field: CustomFieldSnapshot, value: unknown): string | undefined => {
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    const option = (one: unknown) => field.options?.find((each) => each.value === one)?.label ?? String(one);
    return text(Array.isArray(value) ? value.map(option).join(', ') : option(value), 100);
  };
  const shown = [...fields]
    .sort((one, other) => one.sortOrder - other.sortOrder)
    .filter((field) => canReadField(field, role) && held[field.fieldKey] !== undefined && held[field.fieldKey] !== null)
    .flatMap((field) => {
      const words = said(field, held[field.fieldKey]);
      return words ? [[text(field.label, 60) ?? field.fieldKey, words] as const] : [];
    });
  return Object.fromEntries(shown.slice(0, most));
}

// ------------------------------------------------------------------------------------------------------ selling

/** A line of a bill: its own, or that of the order it stands for. */
type BillLine = { productId: string | null; description: string; quantity: Amount; uom: string; unitPrice: Amount; gstRate: Amount; lineValue: Amount } & Parameters<typeof entered>[0];

/** The last email that asked for a payment. */
export type LastAsked = { sentAt: Date; amount: Amount; invoice: { invoiceNumber: string } };
/** Nothing is said where it was not looked for, as the person may not see it. */
const askedLast = (last: LastAsked | null | undefined, { timeZone }: RecordContext) =>
  last === undefined ? {} : { lastAskedToPay: last ? `${day(businessDate(last.sentAt, timeZone))} by email, for ${money(last.amount)} on ${last.invoice.invoiceNumber}` : 'no payment request was sent (automatic reminders are not counted here)' };

export function invoiceView(invoice: InvoiceRecord, context: RecordContext, more: { products: ReadonlyMap<string, Product>; seesPayments: boolean; lastAsked?: LastAsked | null }): RecordView {
  const { today, currency, links } = context;
  const open = isOwed(invoice.status) ? atLeastNothing(D(invoice.totalValue).sub(invoice.paidValue).sub(invoice.creditedValue)) : ZERO;
  // A receipt that was taken back counts for nothing.
  const [last] = invoice.payments.filter((payment) => !payment.reversedAt).sort((one, other) => other.receiptDate.getTime() - one.receiptDate.getTime() || other.createdAt.getTime() - one.createdAt.getTime());
  const lines: readonly BillLine[] = invoice.items.length ? invoice.items : (invoice.billLines ?? []);
  const customer = links.party('customer', invoice.customerId, invoice.customer.customerName);
  return {
    kind: 'invoice',
    id: invoice.id,
    number: invoice.invoiceNumber,
    ...(invoice.kind === 'DEBIT_NOTE' ? { type: 'Debit note' } : {}),
    state: stateOf('invoice', invoice.status),
    date: day(invoice.invoiceDate),
    ...dueOn(invoice.dueDate, open.gt(0), today),
    customer: invoice.walkInName ? `${invoice.walkInName} (${customer})` : customer,
    ...common(context),
    currency,
    discount: unlessNone(invoice.discountAmount),
    tax: money(invoice.taxAmount),
    total: money(invoice.totalValue),
    paid: money(invoice.paidValue),
    credited: unlessNone(invoice.creditedValue),
    stillOwed: money(open),
    ...(last ? { lastPayment: more.seesPayments ? [day(last.receiptDate), money(last.amount), text(last.method, 40)].filter(Boolean).join(', ') : NOT_SHOWN } : {}),
    ...askedLast(more.lastAsked, context),
    salesOrder: links.document('sales-order', invoice.salesOrder && { id: invoice.salesOrder.id, number: invoice.salesOrder.soNumber }),
    furtherCharges: invoice.debitNotes.length ? links.documents('invoice', invoice.debitNotes.map((note) => ({ id: note.id, number: note.invoiceNumber, about: [stateOf('invoice', note.status)] }))) : undefined,
    chargedOn: links.document('invoice', invoice.againstInvoice && { id: invoice.againstInvoice.id, number: invoice.againstInvoice.invoiceNumber }),
    remarks: text(invoice.remarks),
    ...withLines(
      lines.map((line) => {
        const product = line.productId ? more.products.get(line.productId) : undefined;
        return { name: nameOf(line.description, product), code: codeOf(product), quantity: quantity(line.quantity), unit: line.uom, rate: rate(line.unitPrice), taxPercent: quantity(line.gstRate), total: money(line.lineValue), ...entered(line) };
      }),
    ),
  };
}

export function salesOrderView(order: SalesOrderRecord, context: RecordContext): RecordView {
  const { currency, links } = context;
  const isShipping = order.status === 'CONFIRMED';
  const lines = order.items.map((item) => {
    const toShip = atLeastNothing(D(item.quantity).sub(item.shippedQty));
    return {
      name: nameOf(item.description, item.product),
      code: codeOf(item.product),
      ordered: quantity(item.quantity),
      shipped: quantity(item.shippedQty),
      stillToShip: isShipping ? toShip.toNumber() : undefined,
      unit: item.uom,
      rate: rate(item.unitPrice),
      taxPercent: quantity(D(item.cgstRate).add(item.sgstRate).add(item.igstRate)),
      total: money(item.lineValue),
      ...entered(item),
    };
  });
  const isLeft = (line: (typeof lines)[number]) => (line.stillToShip ?? 0) > 0;
  const hasShipped = lines.some((line) => line.shipped > 0);
  return {
    kind: 'sales-order',
    id: order.id,
    number: order.soNumber,
    state: isShipping ? (!hasShipped ? 'Confirmed, nothing shipped yet' : lines.some(isLeft) ? 'Confirmed, partly shipped' : 'Confirmed, all shipped') : stateOf('sales-order', order.status),
    date: day(order.orderDate),
    deliveryDate: day(order.expectedDate),
    customer: links.party('customer', order.customerId, order.customer.customerName),
    ...common(context),
    currency,
    tax: money(order.taxAmount),
    total: money(order.totalValue),
    ...(isShipping ? { linesStillToShip: lines.filter(isLeft).length } : {}),
    invoices: links.documents('invoice', order.invoices.map((invoice) => ({ id: invoice.id, number: invoice.invoiceNumber, about: [day(invoice.invoiceDate), money(invoice.totalValue), stateOf('invoice', invoice.status)] }))),
    deliveryNotes: order.deliveryNotes.length ? links.documents('delivery-note', order.deliveryNotes.map((note) => ({ id: note.id, number: note.dnNumber, about: [day(note.dnDate), stateOf('delivery-note', note.status)] }))) : undefined,
    quotation: links.document('sales-quotation', order.salesQuotation && { id: order.salesQuotation.id, number: order.salesQuotation.quoteNumber }),
    remarks: text(order.remarks),
    ...withLines(openFirst(lines, isLeft)),
  };
}

export function quotationView(quote: QuotationRecord, context: RecordContext): RecordView {
  const { currency, links } = context;
  return {
    kind: 'sales-quotation',
    id: quote.id,
    number: quote.quoteNumber,
    state: quote.refusedAt ? 'Refused by the customer' : stateOf('sales-quotation', quote.status),
    date: day(quote.quoteDate),
    validUntil: day(quote.validUntil),
    customer: links.party('customer', quote.customerId, quote.customer.customerName),
    ...common(context),
    currency,
    total: money(quote.totalValue),
    customerAskedForTotal: quote.customerRequestedTotal === null ? undefined : money(quote.customerRequestedTotal),
    customerWrote: text(quote.customerRequestNote),
    salesOrder: links.document('sales-order', quote.salesOrder && { id: quote.salesOrder.id, number: quote.salesOrder.soNumber, about: [stateOf('sales-order', quote.salesOrder.status)] }),
    remarks: text(quote.remarks),
    ...withLines(quote.items.map((item) => ({ name: nameOf(null, item.product), code: codeOf(item.product), quantity: quantity(item.quantity), unit: item.uom, rate: rate(item.unitPrice), total: money(item.lineValue), ...entered(item) }))),
  };
}

export function deliveryNoteView(note: DeliveryNoteRecord, context: RecordContext): RecordView {
  const { links } = context;
  return {
    kind: 'delivery-note',
    id: note.id,
    number: note.dnNumber,
    state: stateOf('delivery-note', note.status),
    date: day(note.dnDate),
    customer: links.party('customer', note.customer.id, note.customer.customerName),
    ...common(context),
    salesOrder: links.document('sales-order', { id: note.salesOrder.id, number: note.salesOrder.soNumber, about: [stateOf('sales-order', note.salesOrder.status)] }),
    invoices: links.documents('invoice', note.invoices.map((invoice) => ({ id: invoice.id, number: invoice.invoiceNumber, about: [stateOf('invoice', invoice.status)] }))),
    remarks: text(note.notes),
    ...withLines(note.items.map((item) => ({ name: nameOf(null, item.product), code: codeOf(item.product), quantity: quantity(item.quantity), unit: item.uom }))),
  };
}

// ------------------------------------------------------------------------------------------------------- buying

/** What belongs to an order, as the order itself does not give it. */
export type OrderPapers = {
  receipts: Array<{ id: string; grNumber: string; grDate: Date; status: string }>;
  bills: Array<{ id: string; billNumber: string; billDate: Date; status: string; totalValue: Amount }>;
};

/**
 * What came of each line and what is still to come, or null while nothing can come. What is still to come is that of the order's
 * page. What came is given there for each product, goods sent back taken off: with a product on several lines a line has what it
 * does not wait for any more, and the last one the rest, also when an older order holds more than was ordered.
 */
function comeSoFar({ items, receiptProgress }: Pick<PurchaseOrderRecord, 'items' | 'receiptProgress'>): Array<{ received: number; stillToCome: number }> | null {
  if (!receiptProgress.length) return null;
  const stillToCome = leftOnLines({ items, receiptProgress });
  const lastOf = new Map(items.map((item, index) => [item.productId, index]));
  const came = new Map(receiptProgress.map((row) => [row.productId, D(row.receivedQty)]));
  return items.map(({ productId, orderQty }, index) => {
    const rest = came.get(productId) ?? ZERO;
    const received = lastOf.get(productId) === index ? rest : D(orderQty).sub(stillToCome[index]);
    came.set(productId, rest.sub(received));
    return { received: received.toNumber(), stillToCome: stillToCome[index] };
  });
}

export function purchaseOrderView(order: PurchaseOrderRecord, context: RecordContext, more: { products: ReadonlyMap<string, Product>; papers: OrderPapers }): RecordView {
  const { currency, links } = context;
  // The GST of each line and the terms stand in the remarks, as the order's page writes them.
  const { humanRemarks, document } = parsePoRemarks(order.remarks);
  const isInclusive = document.pricesIncludeTax === true;
  const come = comeSoFar(order);
  let tax = 0;
  const lines = order.items.map((item, index) => {
    const taxPercent = taxPercentForPoLine(document.lineItemTaxes, item, index);
    const lineTax = isInclusive ? item.lineValue - item.lineValue / (1 + taxPercent / 100) : item.lineValue * (taxPercent / 100);
    tax += lineTax;
    return {
      name: nameOf(item.lineDescription, item.product),
      code: codeOf(item.product),
      ordered: item.orderQty,
      received: come?.[index]?.received,
      stillToCome: come?.[index]?.stillToCome,
      unit: more.products.get(item.productId)?.uom,
      rate: rate(item.rate),
      taxPercent,
      total: money(isInclusive ? item.lineValue : item.lineValue + lineTax),
      ...entered(item),
    };
  });
  const isLeft = (line: (typeof lines)[number]) => (line.stillToCome ?? 0) > 0;
  const toCome = lines.filter(isLeft).length;
  const allTax = document.lineItemTaxes?.length ? tax : Number(document.taxAmount) || 0;
  const net = order.items.reduce((sum, item) => sum + item.lineValue, 0) - (isInclusive ? allTax : 0);
  const shipping = Math.max(0, Number(document.shippingAmount) || 0);
  return {
    kind: 'purchase-order',
    id: order.id,
    number: order.poNumber,
    state: !come ? stateOf('purchase-order', order.status) : toCome === 0 ? 'Fully received' : come.some((line) => line.received > 0) ? 'Partially received' : 'Confirmed, nothing received yet',
    date: day(order.poDate),
    supplier: order.oneTimeSupplierName ? supplierDisplayName(order.supplier, order) : links.party('supplier', order.supplierId, order.supplier),
    ...common(context),
    currency,
    tax: money(allTax),
    shipping: unlessNone(shipping),
    total: money(Math.max(net + allTax + shipping, order.totalValue ?? 0)),
    paymentTerms: text(document.paymentTerms, 120),
    ...(come ? { linesStillToCome: toCome } : {}),
    receipts: links.documents('goods-receipt', more.papers.receipts.map((receipt) => ({ id: receipt.id, number: receipt.grNumber, about: [day(receipt.grDate), stateOf('goods-receipt', receipt.status)] }))),
    bills: links.documents('supplier-bill', more.papers.bills.map((bill) => ({ id: bill.id, number: bill.billNumber, about: [day(bill.billDate), money(bill.totalValue), stateOf('supplier-bill', bill.status)] }))),
    remarks: text(humanRemarks),
    ...withLines(openFirst(lines, isLeft)),
  };
}

export function goodsReceiptView(receipt: GoodsReceiptRecord, context: RecordContext): RecordView {
  const { currency, links } = context;
  return {
    kind: 'goods-receipt',
    id: receipt.id,
    number: receipt.grNumber,
    state: stateOf('goods-receipt', receipt.status),
    date: day(receipt.grDate),
    supplier: supplierDisplayName(receipt.supplierName, receipt.purchaseOrder),
    suppliersPaper: text(receipt.supplierRef, 60),
    ...common(context),
    currency,
    total: receipt.totalValue === null ? undefined : money(receipt.totalValue),
    purchaseOrder: links.document('purchase-order', receipt.purchaseOrderId && receipt.purchaseOrder ? { id: receipt.purchaseOrderId, number: receipt.purchaseOrder.poNumber } : null),
    bills: links.documents('supplier-bill', receipt.supplierBills.map((bill) => ({ id: bill.id, number: bill.billNumber, about: [day(bill.billDate), money(bill.totalValue), stateOf('supplier-bill', bill.status)] }))),
    remarks: text(receipt.remarks),
    ...withLines(
      receipt.items.map((item) => ({
        name: nameOf(null, item.product),
        code: codeOf(item.product),
        quantity: quantity(item.quantity),
        unit: item.uom,
        rate: rate(item.purchaseRate),
        total: money(item.lineValue),
        batch: text(item.batchNumber, 40),
        expires: day(item.expiryDate),
        ...entered(item),
      })),
    ),
  };
}

export function supplierBillView(bill: SupplierBillRecord, context: RecordContext): RecordView {
  const { today, currency, links } = context;
  const open = isOwed(bill.status) ? atLeastNothing(D(bill.totalValue).sub(bill.paidValue).sub(bill.debitedValue).sub(bill.tdsAmount)) : ZERO;
  return {
    kind: 'supplier-bill',
    id: bill.id,
    number: bill.billNumber,
    state: stateOf('supplier-bill', bill.status),
    date: day(bill.billDate),
    ...dueOn(bill.dueDate, open.gt(0), today),
    supplier: bill.purchaseOrder?.oneTimeSupplierName ? supplierDisplayName(bill.supplier.supplierName, bill.purchaseOrder) : links.party('supplier', bill.supplierId, bill.supplier.supplierName),
    suppliersInvoice: [text(bill.supplierInvoiceNumber, 60), day(bill.supplierInvoiceDate)].filter(Boolean).join(', ') || undefined,
    ...common(context),
    currency,
    total: money(bill.totalValue),
    tdsDeducted: unlessNone(bill.tdsAmount),
    paid: money(bill.paidValue),
    returnsSetAgainstIt: unlessNone(bill.debitedValue),
    stillToPay: money(open),
    goodsReceipt: links.document('goods-receipt', bill.goodsReceipt && { id: bill.goodsReceipt.id, number: bill.goodsReceipt.grNumber }),
    purchaseOrder: links.document('purchase-order', bill.purchaseOrder && { id: bill.purchaseOrder.id, number: bill.purchaseOrder.poNumber }),
    remarks: text(bill.remarks),
    ...withLines(
      bill.items.map((item) => ({ name: nameOf(item.description, item.product), code: codeOf(item.product), quantity: quantity(item.quantity), unit: item.uom, rate: rate(item.unitCost), taxPercent: quantity(item.gstRate), total: money(item.lineValue) })),
    ),
  };
}

// -------------------------------------------------------------------------------------------------------- stock

export function goodsIssueView(issue: GoodsIssueRecord, context: RecordContext): RecordView {
  return {
    kind: 'goods-issue',
    id: issue.id,
    number: issue.giNumber,
    state: stateOf('goods-issue', issue.status),
    date: day(issue.giDate),
    reason: text(issue.otherReason, 120) ?? text(issue.issueType, 120),
    ...common(context),
    remarks: text(issue.remarks),
    ...withLines(issue.items.map((item) => ({ name: nameOf(null, item.product), code: codeOf(item.product), quantity: quantity(item.quantity), unit: item.uom }))),
  };
}

export function stockTransferView(transfer: StockTransferRecord): RecordView {
  return {
    kind: 'stock-transfer',
    id: transfer.id,
    number: transfer.transferNumber,
    state: stateOf('stock-transfer', transfer.status),
    date: day(transfer.transferDate),
    from: transfer.fromShop.shopName,
    to: transfer.toShop.shopName,
    remarks: text(transfer.notes),
    ...withLines(transfer.items.map((item) => ({ name: nameOf(null, item.product), code: codeOf(item.product), quantity: quantity(item.quantity), unit: item.uom }))),
  };
}

/** A count is made without seeing what the system holds, and the assistant keeps to that. */
export const COUNT_IS_BLIND = 'This count is still open, and its products are counted without seeing the stock on record. Do not look up, name or hint at the stock of these products for somebody who is counting.';

/** While a count is open nobody gets the stock on record from here, also not its approver, and nothing of an earlier round. */
export function stockCountView(count: StockCountRecord, context: RecordContext): RecordView {
  const isOpen = COUNTABLE.includes(count.status);
  const counted = count.items.filter((item) => item.countedAt !== null);
  const notCounted = count.items.filter((item) => item.countedAt === null);
  const line = (item: StockCountRecord['items'][number]) => ({ name: nameOf(null, item.product), code: codeOf(item.product), unit: item.product.uom });
  const results = counted.map((item) => {
    const difference = isOpen || item.expectedQty === null ? undefined : D(item.countedQty).sub(item.expectedQty).toNumber();
    return {
      ...line(item),
      counted: quantity(item.countedQty),
      ...(difference === undefined ? {} : { onRecord: quantity(item.expectedQty), difference }),
      countAgain: isOpen && item.recountRequired ? true : undefined,
      reason: isOpen ? undefined : text(item.approvalReason ?? item.varianceReason, 60)?.toLowerCase().replace(/_/g, ' '),
    };
  });
  const isOff = (result: { difference?: number }) => Boolean(result.difference);
  const lines: object[] = isOpen
    ? [...notCounted.map((item) => ({ ...line(item), counted: 'not counted yet' as const })), ...results]
    : [...results.filter(isOff), ...results.filter((result) => !isOff(result))];
  return {
    kind: 'stock-count',
    id: count.id,
    number: count.sessionNumber,
    state: stateOf('stock-count', count.status),
    name: text(count.name, 80),
    madeOn: day(businessDate(count.createdAt, context.timeZone)),
    plannedFor: day(count.scheduledDate),
    ...common(context),
    linesCounted: counted.length,
    linesNotCounted: notCounted.length,
    ...(isOpen ? { rule: COUNT_IS_BLIND } : { linesWithADifference: results.filter(isOff).length }),
    remarks: text(count.remarks),
    ...withLines(lines),
  };
}

export function productView(product: ProductRecord, context: RecordContext, shops: ReadonlyMap<string, string>): RecordView {
  const minimums = new Map(product.plants.map((plant) => [plant.shopId, quantity(plant.minStockLevel)]));
  return {
    kind: 'product',
    id: product.id,
    name: product.description,
    code: product.productCode,
    state: product.isActive ? 'Active' : 'Switched off',
    category: product.category,
    brand: text(product.brand, 80),
    unit: product.uom,
    currency: context.currency,
    sellingPrice: rate(product.sellingPrice),
    purchasePrice: rate(product.purchasePrice),
    mrp: product.mrp === null ? undefined : rate(product.mrp),
    gstPercent: quantity(product.effectiveGstRate),
    hsnCode: text(product.hsnCode, 20),
    ...common(context),
    ...(product.isTemplate
      ? { stock: 'This product has variants, and the stock is on each of them: look a variant up by its name.' }
      : { totalStock: product.totalStock, stockByShop: [...shops].map(([id, shop]) => ({ shop, stock: product.stockByShop[id] ?? 0, minimum: minimums.get(id) })) }),
  };
}

// ------------------------------------------------------------------------------------------------------- people

const dueDayOf = (document: OpenDocument) => (document.dueDate ?? document.documentDate).getTime();

/** What is open with a customer or a supplier, and the five bills that are due longest. `null`: the person may not see these bills. */
function openWith(documents: readonly OpenDocument[] | null, bill: 'invoice' | 'supplier-bill', { today, currency, links }: RecordContext) {
  if (!documents) return NOT_SHOWN;
  const sum = summarizeOpen([...documents], today);
  const oldest = [...documents].sort((one, other) => dueDayOf(one) - dueDayOf(other)).slice(0, 5);
  links.records.push(...oldest.map(({ id, number }) => ({ kind: bill, id, number })));
  return {
    total: sum.open,
    late: sum.overdue,
    currency,
    openBills: sum.openCount,
    lateBills: sum.overdueCount,
    oldest: oldest.map((document) => {
      const days = Math.round((today.getTime() - dueDayOf(document)) / DAY_MS);
      return `${document.number}: ${document.open.toFixed(2)} of ${day(document.documentDate)}, ${days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} late` : `due ${day(document.dueDate ?? document.documentDate)}`}`;
    }).join('; ') || 'none',
  };
}

const contactOf = (party: CustomerRecord | SupplierRecord) => ({
  phone: text(party.phone, 40),
  email: text(party.email, 120),
  address: text([party.street, party.city, party.state, party.postalCode].filter(Boolean).join(', '), 200),
  gstin: text(party.taxId, 20),
  paymentTerms: text(party.paymentTerms, 80),
});

export function customerView(customer: CustomerRecord, context: RecordContext, open: readonly OpenDocument[] | null, lastAsked?: LastAsked | null): RecordView {
  const owes = openWith(open, 'invoice', context);
  return {
    kind: 'customer',
    id: customer.id,
    name: customer.customerName,
    code: customer.customerCode,
    state: customer.isActive ? 'Active' : 'Switched off',
    ...contactOf(customer),
    ...common(context),
    owesUs: owes,
    ...askedLast(lastAsked, context),
    ...(customer.creditLimit === null ? {} : { creditLimit: money(customer.creditLimit), ...(typeof owes === 'string' ? {} : { creditLeft: money(D(customer.creditLimit).sub(owes.total)) }) }),
  };
}

export function supplierView(supplier: SupplierRecord, context: RecordContext, open: readonly OpenDocument[] | null): RecordView {
  return {
    kind: 'supplier',
    id: supplier.id,
    name: supplier.supplierName,
    code: supplier.supplierCode,
    state: supplier.isActive ? 'Active' : 'Switched off',
    contactPerson: text(supplier.contactPerson, 80),
    ...contactOf(supplier),
    ...common(context),
    weOwe: openWith(open, 'supplier-bill', context),
  };
}
