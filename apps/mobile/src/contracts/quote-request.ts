/** What suppliers are asked for prices of (hooks/use-supplier-quotes), and what each has answered. The quotes that go to customers are in ./quote. */
import { amount, goods, list, moment, one, text, z, type Answer } from './shape';

const product = z.nullable(z.extend(goods, { uom: text }));

const row = z.object({
  id: text,
  rfqNumber: text,
  title: text,
  shopId: text,
  deadline: z.nullable(moment),
  closedAt: z.nullable(moment),
  status: text,
  shop: z.object({ id: text, shopName: text }),
  suppliers: z.array(z.object({ supplierId: text, supplier: z.object({ id: text, supplierName: text }) })),
  items: z.array(z.object({ id: text, productId: z.nullable(text), description: z.nullable(text), quantity: amount, uom: text, product })),
  /** What has been ordered of it. No more orders are taken than it has lines. */
  fulfillment: z.object({ posCreated: z.number(), maxPos: z.number(), lines: z.array(z.object({ rfqItemId: text, remainingQty: amount })) }),
});

export const quoteRequestList = list('quoteRequest.list', '/rfqs', row, 'whole');
export const quoteRequestOne = one('quoteRequest.one', 'GET', '/rfqs/:id', row);

export const supplierQuoteList = list(
  'supplierQuote.list',
  '/quotations',
  z.object({
    id: text,
    rfqId: text,
    status: text,
    notes: z.nullable(text),
    supplier: z.object({ id: text, supplierName: text }),
    items: z.array(z.object({ id: text, rfqItemId: z.nullable(text), productId: z.nullable(text), description: z.nullable(text), quantity: amount, uom: text, unitPrice: amount, lineValue: amount, product })),
  }),
  'whole',
);

export type QuoteRequestAnswer = Answer<typeof quoteRequestOne>;
export type SupplierQuoteAnswer = Answer<typeof supplierQuoteList>;
