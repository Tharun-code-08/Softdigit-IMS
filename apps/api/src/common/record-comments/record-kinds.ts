import type { CommentedRecordType } from '@prisma/client';

/** The records a comment can sit on: the path they are reached by, who may open them, and their module. */
export const RECORD_KINDS = {
  'material-requests': { type: 'MATERIAL_REQUEST', permission: 'shop:read', module: 'purchase-orders' },
  'purchase-orders': { type: 'PURCHASE_ORDER', permission: 'purchase_order:read', module: 'purchase-orders' },
  'goods-receipts': { type: 'GOODS_RECEIPT', permission: 'goods_receipt:read', module: 'goods-receipts' },
  products: { type: 'PRODUCT', permission: 'product:read', module: 'products' },
} as const satisfies Record<string, { type: CommentedRecordType; permission: string; module: string }>;

export type RecordKind = keyof typeof RECORD_KINDS;
