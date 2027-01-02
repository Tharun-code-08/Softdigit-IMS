/** A customer's bill (hooks/use-invoices, hooks/use-invoice-create). */
import { amount, buyer, list, moment, one, ownFields, previewLine, previewTotals, text, z, type Answer } from './shape';

const row = z.object({
  id: text,
  invoiceNumber: text,
  invoiceDate: moment,
  dueDate: z.nullable(moment),
  status: text,
  /** Whether it is a further charge on another bill. */
  kind: text,
  totalValue: amount,
  paidValue: amount,
  creditedValue: amount,
  currency: text,
  salesOrderId: z.nullable(text),
  shopId: text,
  invoiceType: text,
  walkInName: z.nullable(text),
  walkInPhone: z.nullable(text),
  customer: buyer,
  einvoice: z.nullable(z.object({ status: text })),
});

const line = z.object({ lineNo: z.number(), productId: z.nullable(text), description: text, quantity: amount, uom: text, unitPrice: amount, gstRate: amount, lineValue: amount });
const payment = z.object({ id: text, receiptNumber: text, receiptDate: moment, amount, method: z.nullable(text), reference: z.nullable(text), reversedAt: z.nullable(moment) });

const whole = z.extend(row, {
  updatedAt: moment,
  discountAmount: amount,
  taxAmount: amount,
  totalCgst: amount,
  totalSgst: amount,
  totalIgst: amount,
  totalCess: amount,
  /** The GST code of the state. Older bills have none. */
  placeOfSupply: z.nullable(text),
  remarks: z.nullable(text),
  customer: z.extend(buyer, { email: z.nullable(text), phone: z.nullable(text), taxId: z.nullable(text) }),
  salesOrder: z.nullable(z.object({ id: text, soNumber: text })),
  einvoice: z.nullable(z.object({ status: text, errorMessage: z.nullable(text), irn: z.nullable(text), ackNumber: z.nullable(text), ackDate: z.nullable(moment) })),
  items: z.array(line),
  /** Only of a till bill that keeps no lines of its own. */
  billLines: z.optional(z.array(line)),
  payments: z.array(payment),
  creditNotes: z.array(z.object({ id: text, creditNumber: text, creditDate: moment, amount, status: text, handedBack: amount })),
  ewayBills: z.array(z.object({ id: text, ewayBillNumber: text, status: text, validUpto: z.nullable(moment) })),
  voidedAt: z.nullable(moment),
  voidReason: z.nullable(text),
  voidedById: z.nullable(text),
  customFields: ownFields,
});

export const invoiceList = list('invoice.list', '/invoices', row);
export const invoiceOne = one('invoice.one', 'GET', '/invoices/:id', whole);
export const invoiceCreate = one('invoice.create', 'POST', '/invoices', z.object({ id: text, invoiceNumber: text }));
export const invoicePreview = one(
  'invoice.preview',
  'POST',
  '/invoices/preview',
  z.object({
    lines: z.array(previewLine),
    totals: previewTotals,
    placeOfSupply: z.nullable(text),
    pricesIncludeTax: z.boolean(),
    currency: z.nullable(text),
    dueDate: z.nullable(moment),
    creditLimitWarning: z.nullable(text),
  }),
);

/** A row of the list has only a part of it. */
export type InvoiceAnswer = Answer<typeof invoiceOne>;
export type InvoiceLineAnswer = Partial<z.infer<typeof line>>;
