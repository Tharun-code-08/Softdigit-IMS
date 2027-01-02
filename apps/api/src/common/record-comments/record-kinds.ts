import type { CommentedRecordType } from '@prisma/client';

/**
 * The records a comment can sit on: the path they are reached by, who may open them, and their module (none where the
 * record itself belongs to none). `orPermission`: a narrower permission that opens the record too.
 */
export const RECORD_KINDS = {
  'material-requests': { type: 'MATERIAL_REQUEST', permission: 'shop:read', orPermission: 'material_request:read', module: 'purchase-orders' },
  'purchase-orders': { type: 'PURCHASE_ORDER', permission: 'purchase_order:read', module: 'purchase-orders' },
  'goods-receipts': { type: 'GOODS_RECEIPT', permission: 'goods_receipt:read', module: 'goods-receipts' },
  products: { type: 'PRODUCT', permission: 'product:read', module: 'products' },
  'goods-issues': { type: 'GOODS_ISSUE', permission: 'goods_issue:read', module: 'goods-issues' },
  'returns/supplier': { type: 'SUPPLIER_RETURN', permission: 'shop:read', module: 'returns' },
  'stock-transfers': { type: 'STOCK_TRANSFER', permission: 'stock_transfer:read', module: 'stock-transfers' },
  stocktakes: { type: 'STOCKTAKE', permission: 'shop:read', orPermission: 'stock:read', module: 'warehouse' },
  'sales-quotations': { type: 'SALES_QUOTATION', permission: 'shop:read', module: 'sales-quotations' },
  'sales-orders': { type: 'SALES_ORDER', permission: 'shop:read', module: 'sales' },
  'delivery-notes': { type: 'DELIVERY_NOTE', permission: 'shop:read', module: 'dispatch' },
  'crm/leads': { type: 'LEAD', permission: 'crm_lead:read', module: 'crm' },
  'crm/deals': { type: 'DEAL', permission: 'crm_lead:read', module: 'crm' },
  'crm/complaints': { type: 'TICKET', permission: 'crm_lead:read', module: 'crm' },
  'supplier-bills': { type: 'SUPPLIER_BILL', permission: 'shop:read', module: 'supplier-bills' },
  'damaged-stock': { type: 'DAMAGED_STOCK', permission: 'damage:read' },
} as const satisfies Record<string, { type: CommentedRecordType; permission: string; orPermission?: string; module?: string }>;

export type RecordKind = keyof typeof RECORD_KINDS;
