/** A price quote (hooks/use-quotations). */
import { entered } from './order';
import { amount, buyer, goods, list, moment, one, text, z, type Answer } from './shape';

const line = z.object({ id: text, productId: text, quantity: amount, uom: text, unitPrice: amount, lineValue: amount, product: goods, ...entered });
const row = z.object({
  id: text,
  quoteNumber: text,
  quoteDate: moment,
  validUntil: z.nullable(moment),
  status: text,
  totalValue: z.nullable(amount),
  remarks: z.nullable(text),
  shopId: text,
  salesOrderId: z.nullable(text),
  customer: z.extend(buyer, { email: z.nullable(text) }),
  items: z.array(line),
  updatedAt: moment,
  customerRequestedTotal: z.nullable(amount),
  customerRequestNote: z.nullable(text),
});

export const quoteList = list('quote.list', '/sales-quotations', row);
/** `sendBy`: how it can reach the customer. */
export const quoteOne = one('quote.one', 'GET', '/sales-quotations/:id', z.extend(row, { sendBy: text }));
export const quoteCreate = one('quote.create', 'POST', '/sales-quotations', z.object({ id: text, quoteNumber: text, status: text }));
/** A quote knows no GST. A saved one may have no total: then a change that leaves its lines alone comes without one. */
export const quotePreview = one(
  'quote.preview',
  'POST',
  '/sales-quotations/preview',
  z.object({
    lines: z.array(z.object({ lineNo: z.number(), description: z.nullable(text), productCode: z.nullable(text), quantity: amount, uom: text, unitPrice: amount, lineValue: amount })),
    totals: z.object({ totalValue: z.nullable(amount) }),
  }),
);

export type QuoteAnswer = Answer<typeof quoteOne>;
export type QuoteLineAnswer = Partial<z.infer<typeof line>>;
