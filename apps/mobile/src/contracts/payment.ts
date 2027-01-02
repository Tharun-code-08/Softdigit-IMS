/** Money from customers and to suppliers (lib/payment-record). The two are named differently, and a list names the party beside the bill. */
import { amount, list, moment, one, text, z, type Answer } from './shape';

const shared = { id: text, amount, method: z.nullable(text), reference: z.nullable(text), shopId: text, paymentEntryId: z.nullable(text), reversedAt: z.nullable(moment) };
/** What stands only on the page of one. */
const ofOne = { reversedById: z.nullable(text), reversalReason: z.nullable(text), remarks: z.nullable(text), updatedAt: moment, shop: z.object({ shopName: text }) };

const customer = z.object({ id: text, customerCode: text, customerName: text });
const receipt = { ...shared, receiptNumber: text, receiptDate: moment, currency: text };
const receiptWhole = z.object({
  ...receipt,
  ...ofOne,
  invoice: z.object({
    id: text,
    invoiceNumber: text,
    status: text,
    currency: text,
    walkInName: z.nullable(text),
    walkInPhone: z.nullable(text),
    fromTill: z.boolean(),
    posShiftId: z.nullable(text),
    customer: z.extend(customer, { email: z.nullable(text) }),
  }),
});

const supplier = z.object({ id: text, supplierName: text });
const paid = { ...shared, paymentNumber: text, paymentDate: moment, currency: z.nullable(text) };
const paidWhole = z.object({
  ...paid,
  ...ofOne,
  supplierBill: z.object({ id: text, billNumber: text, status: text, currency: z.nullable(text), supplier: z.extend(supplier, { email: z.nullable(text) }) }),
});

export const receiptList = list('receipt.list', '/payments', z.object({ ...receipt, walkInName: z.nullable(text), customer, invoice: z.object({ id: text, invoiceNumber: text }) }));
export const receiptOne = one('receipt.one', 'GET', '/payments/:id', receiptWhole);
/** Of a payment that was just recorded only this is read. Sent again under its key, it comes with less about its bill. */
export const receiptCreate = one('receipt.create', 'POST', '/payments', z.object({ id: text, receiptNumber: text, reversedAt: z.nullable(moment) }));

export const paidList = list('paid.list', '/supplier-payments', z.object({ ...paid, oneTimeSupplierName: z.nullable(text), supplier, supplierBill: z.object({ id: text, billNumber: text, currency: z.nullable(text) }) }));
export const paidOne = one('paid.one', 'GET', '/supplier-payments/:id', paidWhole);
export const paidCreate = one('paid.create', 'POST', '/supplier-payments', z.object({ id: text, paymentNumber: text, reversedAt: z.nullable(moment) }));

/** The ways to pay that the books know. */
const mode = z.object({ id: text, name: text, type: text, account: z.object({ code: text, name: text }) });
export const receiptModes = list('receipt.modes', '/payments/modes-of-payment', mode, 'whole');
export const paidModes = list('paid.modes', '/supplier-payments/modes-of-payment', mode, 'whole');

export type ReceiptAnswer = Answer<typeof receiptOne> & Answer<typeof receiptList>;
export type PaidAnswer = Answer<typeof paidOne> & Answer<typeof paidList>;
