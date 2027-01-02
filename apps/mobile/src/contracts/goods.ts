/** Goods that come in and go out (hooks/use-goods-receipts, hooks/use-goods-issues, and what lib/warehouse-queue sends). */
import { amount, goods, list, moment, one, ownFields, text, z, type Answer } from './shape';

const receiptLine = z.object({
  id: text,
  productId: text,
  quantity: amount,
  uom: text,
  purchaseRate: amount,
  lineValue: amount,
  batchNumber: z.nullable(text),
  serialNumber: z.nullable(text),
  expiryDate: z.nullable(moment),
  product: goods,
});
const receiptRow = z.object({
  id: text,
  grNumber: text,
  grDate: moment,
  shopId: text,
  purchaseOrderId: z.nullable(text),
  purchaseOrder: z.nullable(z.object({ poNumber: text })),
  receiptType: text,
  receiptSource: text,
  supplierName: text,
  supplierRef: z.nullable(text),
  remarks: z.nullable(text),
  status: text,
  postedAt: z.nullable(moment),
  createdAt: moment,
  updatedAt: moment,
  shop: z.object({ shopName: text }),
  items: z.array(receiptLine),
});
/** What is made, or posted, by the queue. */
const queued = z.object({ id: text, status: text });

export const receiptDocumentList = list('goodsReceipt.list', '/goods-receipts', z.extend(receiptRow, { totalValue: amount }));
export const receiptDocument = one(
  'goodsReceipt.one',
  'GET',
  '/goods-receipts/:id',
  z.extend(receiptRow, {
    /** Null while it is a draft: then its lines are added up. */
    totalValue: z.nullable(amount),
    customFields: ownFields,
    /** What a draft needs to be changed: each of its lines is sent back whole. */
    items: z.array(
      z.extend(receiptLine, {
        storageLocationId: z.nullable(text),
        serialNumbers: z.array(text),
        entryUom: z.nullable(text),
        entryQuantity: z.nullable(amount),
        entryRate: z.nullable(amount),
        product: z.extend(goods, { uom: text, expiryTracking: text, isSerialised: z.boolean() }),
      }),
    ),
    supplierBills: z.array(z.object({ id: text, billNumber: text, billDate: moment, status: text, totalValue: amount })),
  }),
);
export const receiptDocumentCreate = one('goodsReceipt.create', 'POST', '/goods-receipts', queued);

const issueRow = z.object({
  id: text,
  giNumber: text,
  giDate: moment,
  shopId: text,
  issueType: text,
  otherReason: z.nullable(text),
  remarks: z.nullable(text),
  status: text,
  postedAt: z.nullable(moment),
  createdAt: moment,
  updatedAt: moment,
  shop: z.object({ id: text, shopName: text }),
});
export const issueList = list('goodsIssue.list', '/goods-issues', z.extend(issueRow, { itemCount: z.number() }));
export const issueOne = one(
  'goodsIssue.one',
  'GET',
  '/goods-issues/:id',
  z.extend(issueRow, {
    customFields: ownFields,
    /** What a draft needs to be changed: each of its lines is sent back whole. */
    items: z.array(z.object({ id: text, productId: text, quantity: amount, uom: text, serialNumbers: z.array(text), product: z.extend(goods, { isSerialised: z.boolean() }) })),
  }),
);
export const issueCreate = one('goodsIssue.create', 'POST', '/goods-issues', queued);

export type ReceiptDocumentAnswer = Answer<typeof receiptDocument>;
export type IssueAnswer = Answer<typeof issueOne> & { itemCount?: number };
