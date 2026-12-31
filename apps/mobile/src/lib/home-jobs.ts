/**
 * The main job buttons of the two Homes. Where a job has a page in the phone's page list it is taken
 * from there, so that what hides the page (module, phone switch, permission) hides its button too.
 * Money jobs are on the Accounting Home only.
 */
import type { Href } from 'expo-router';
import { section, type PhoneAppId, type PhoneLink } from '@/lib/apps/manifest';

const r = (path: string) => path as Href;

function job(app: PhoneAppId, sectionId: string, linkId: string, change: Partial<PhoneLink>): PhoneLink[] {
  const link = section(app, sectionId)?.links.find((l) => l.id === linkId);
  return link ? [{ ...link, ...change }] : [];
}

export const INVENTORY_JOBS: PhoneLink[] = [
  ...job('inventory', 'sales', 'pos', { label: 'New sale' }),
  ...job('inventory', 'transactions', 'goods-receipts', { label: 'Receive goods', route: r('/goods-receipts/new'), permission: 'goods_receipt:create' }),
  { id: 'add-product', label: 'Add product', icon: 'add-circle-outline', route: r('/products/new'), module: 'products', permission: 'product:write' },
  ...job('inventory', 'transactions', 'stock-count', { label: 'Stock count' }),
  ...job('inventory', 'transactions', 'goods-issues', { label: 'Issue goods', route: r('/goods-issues/new'), permission: 'goods_issue:create' }),
  ...job('inventory', 'transactions', 'stock-transfers', { label: 'Move stock', route: r('/stock-transfers/new'), permission: 'stock_transfer:create' }),
];

/** Each of these also needs the right to make bills (lib/permissions canMakeBills). */
export const ACCOUNTING_JOBS: PhoneLink[] = [
  // A payment is recorded against a bill, so this opens the customer bills.
  { id: 'receive-payment', label: 'Receive payment', icon: 'cash-outline', route: r('/accounting/bills?side=customer'), module: 'payments' },
  { id: 'new-bill', label: 'New bill', icon: 'receipt-outline', route: r('/invoices/new'), module: 'invoices' },
  { id: 'supplier-bill', label: 'Supplier bill', icon: 'document-text-outline', route: r('/supplier-bills/new'), module: 'supplier-bills' },
];
