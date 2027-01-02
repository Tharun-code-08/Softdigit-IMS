/** An order to a supplier (hooks/use-purchase-orders). Its amounts come as numbers. */
import { amount, goods, list, moment, one, ownFields, text, z, type Answer } from './shape';

const row = z.object({
  id: text,
  poNumber: text,
  poDate: moment,
  shopId: text,
  supplier: text,
  supplierId: z.nullable(text),
  oneTimeSupplierName: z.nullable(text),
  oneTimeSupplierPhone: z.nullable(text),
  oneTimeSupplierEmail: z.nullable(text),
  rfqId: z.nullable(text),
  contractId: z.nullable(text),
  status: text,
  /** How much of it has come. */
  lifecycleStatus: text,
  remarks: z.nullable(text),
  customFields: ownFields,
  currency: text,
  totalValue: z.nullable(amount),
  createdAt: moment,
  updatedAt: moment,
  items: z.array(
    z.object({
      id: text,
      productId: text,
      lineDescription: z.nullable(text),
      lineCategory: z.nullable(text),
      /** The line of the quote request that it is for. */
      rfqItemId: z.nullable(text),
      currentStock: amount,
      minStock: amount,
      orderQty: amount,
      rate: amount,
      lineValue: amount,
      entryUom: z.nullable(text),
      entryQuantity: z.nullable(amount),
      entryRate: z.nullable(amount),
      /** `uom`: the stock unit, which the line is in where `entryUom` is null. */
      product: z.extend(goods, { uom: text }),
    }),
  ),
  receiptProgress: z.array(z.object({ productId: text, productCode: text, orderedQty: amount, receivedQty: amount, remainingQty: amount })),
});

export const purchaseOrderList = list('purchaseOrder.list', '/purchase-orders', row, 'numbers');
export const purchaseOrderOne = one('purchaseOrder.one', 'GET', '/purchase-orders/:id', z.extend(row, { shop: z.object({ id: text, shopName: text, shopNumber: text }) }));
export const purchaseOrderCreate = one('purchaseOrder.create', 'POST', '/purchase-orders', z.object({ id: text, poNumber: text, status: text }));

export type PurchaseOrderAnswer = Answer<typeof purchaseOrderOne>;
