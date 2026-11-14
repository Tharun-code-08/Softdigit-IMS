import type { Ionicons } from '@expo/vector-icons';
import type { Href } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { features } from '@/lib/feature-flags';
import { routeModule, useMobileConfig } from '@/hooks/use-mobile-config';

export type MenuItem = {
  label: string;
  description?: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: Href;
  permission?: string;
  feature?: keyof typeof features;
  /** Route to create a new document, shown as a "New" action where it exists. */
  createRoute?: Href;
  createPermission?: string;
};

export type MenuSection = { title: string; items: MenuItem[] };

/** Stock movements: the Transactions tab. */
export const TRANSACTION_ITEMS: MenuItem[] = [
  {
    label: 'Goods issues',
    description: 'Stock going out of a warehouse',
    icon: 'exit-outline',
    route: '/goods-issues' as Href,
    permission: 'goods_issue:read',
    createRoute: '/goods-issues/new' as Href,
    createPermission: 'goods_issue:create',
  },
  {
    label: 'Goods receipts',
    description: 'Stock coming in, against a PO or not',
    icon: 'enter-outline',
    route: '/goods-receipts' as Href,
    permission: 'goods_receipt:read',
    feature: 'mobileGoodsReceipts',
    createRoute: '/goods-receipts/new' as Href,
    createPermission: 'goods_receipt:create',
  },
  {
    label: 'Stock transfers',
    description: 'Moves between warehouses',
    icon: 'swap-horizontal-outline',
    route: '/stock-transfers' as Href,
    permission: 'stock_transfer:read',
    createRoute: '/stock-transfers/new' as Href,
    createPermission: 'stock_transfer:create',
  },
  {
    label: 'Stock counts',
    description: 'Count, approve and post adjustments',
    icon: 'clipboard-outline',
    route: '/stock-count' as Href,
    permission: 'shop:read',
    feature: 'mobileStockCount',
  },
  {
    label: 'Damaged stock',
    description: 'Write off broken or expired items',
    icon: 'warning-outline',
    route: '/damaged-stock' as Href,
    permission: 'damage:read',
    createRoute: '/damaged-stock/new' as Href,
    createPermission: 'damage:create',
  },
];

/** Everything else: the More tab (and the drawer). */
export const MORE_SECTIONS: MenuSection[] = [
  {
    title: 'Procurement',
    items: [
      { label: 'Purchase orders', icon: 'document-text-outline', route: '/purchase-orders' as Href, permission: 'purchase_order:read', feature: 'mobilePurchaseOrders' },
      { label: 'Suppliers', icon: 'business-outline', route: '/suppliers' as Href, permission: 'supplier:read', feature: 'mobileSuppliers' },
    ],
  },
  {
    title: 'Sales',
    items: [
      { label: 'Sales orders', icon: 'cart-outline', route: '/sales-orders' as Href, permission: 'shop:read', feature: 'mobileSalesOrders' },
      { label: 'Customer returns', icon: 'return-down-back-outline', route: '/returns' as Href, permission: 'shop:read' },
      { label: 'Invoices', icon: 'receipt-outline', route: '/invoices' as Href, permission: 'shop:read', feature: 'mobileInvoices' },
      { label: 'Customers', icon: 'people-outline', route: '/customers' as Href, permission: 'shop:read', feature: 'mobileCustomers' },
    ],
  },
  {
    title: 'Inventory',
    items: [
      { label: 'Warehouses', icon: 'storefront-outline', route: '/warehouses' as Href, permission: 'shop:read', feature: 'mobileWarehouses' },
      { label: 'Low stock alerts', icon: 'alert-circle-outline', route: '/alerts' as Href, permission: 'report:view' },
      { label: 'Print labels', icon: 'pricetags-outline', route: '/barcode-print' as Href, permission: 'product:read', feature: 'mobileBarcodePrint' },
      { label: 'Barcode mappings', icon: 'barcode-outline', route: '/barcode-management' as Href, permission: 'product:read' },
    ],
  },
  {
    title: 'Insights',
    items: [{ label: 'Reports', icon: 'bar-chart-outline', route: '/reports' as Href, permission: 'report:view', feature: 'mobileReports' }],
  },
  {
    title: 'Workspace',
    items: [
      { label: 'Approvals', icon: 'checkmark-done-outline', route: '/approvals' as Href, feature: 'mobileApprovals' },
      { label: 'Sync status', icon: 'cloud-upload-outline', route: '/sync-status' as Href },
      { label: 'Settings', icon: 'settings-outline', route: '/settings' as Href },
    ],
  },
];

/** Filters menu items by module availability, feature flag and permission. */
export function useMenuFilter(): (item: MenuItem) => boolean {
  const config = useMobileConfig();
  const user = useAuthStore((s) => s.user);
  return (item) => {
    const module = routeModule(String(item.route));
    if (module && config.data && !config.data.modules[module]?.usable) return false;
    if (item.feature && !features[item.feature]) return false;
    if (item.permission && !hasPermission(user, item.permission)) return false;
    return true;
  };
}
