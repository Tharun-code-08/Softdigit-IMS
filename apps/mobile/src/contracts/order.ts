/** A sales order (hooks/use-sales-orders). Its list comes without the lines. */
import { amount, buyer, goods, list, moment, one, ownFields, previewLine, previewTotals, text, z, type Answer } from './shape';

const row = z.object({
  id: text,
  soNumber: text,
  orderDate: moment,
  expectedDate: z.nullable(moment),
  status: text,
  totalValue: z.nullable(amount),
  remarks: z.nullable(text),
  shopId: text,
  customerId: text,
  customer: buyer,
  shop: z.object({ id: text, shopName: text, shopNumber: text }),
});

/** A line of an order or a quote as it was entered, where that was another unit than the one the goods are kept in. */
export const entered = { entryUom: z.nullable(text), entryQuantity: z.nullable(amount), entryRate: z.nullable(amount), isFree: z.boolean() };
const line = z.object({
  id: text,
  productId: text,
  quantity: amount,
  uom: text,
  unitPrice: amount,
  lineValue: amount,
  shippedQty: amount,
  serialNumbers: z.array(text),
  discountAmount: amount,
  cgstRate: amount,
  sgstRate: amount,
  igstRate: amount,
  cessRate: amount,
  cessPerUnit: amount,
  product: z.extend(goods, { isSerialised: z.boolean() }),
  ...entered,
});

export const orderList = list('order.list', '/sales-orders', row);
export const orderOne = one(
  'order.one',
  'GET',
  '/sales-orders/:id',
  z.extend(row, {
    updatedAt: moment,
    customFields: ownFields,
    items: z.array(line),
    invoices: z.array(z.object({ id: text, invoiceNumber: text, status: text })),
    deliveryNotes: z.array(z.object({ id: text, dnNumber: text, status: text })),
  }),
);
export const orderCreate = one('order.create', 'POST', '/sales-orders', z.object({ id: text, soNumber: text, status: text }));
export const orderPreview = one('order.preview', 'POST', '/sales-orders/preview', z.object({ lines: z.array(previewLine), totals: previewTotals, placeOfSupply: z.nullable(text), pricesIncludeTax: z.boolean() }));

export type OrderAnswer = Answer<typeof orderOne>;
export type OrderLineAnswer = Partial<z.infer<typeof line>>;
