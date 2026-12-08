import type { ComponentType } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  ClipboardList,
  Clock,
  FileText,
  IndianRupee,
  LayoutDashboard,
  Package,
  Repeat2,
  ShoppingCart,
  Store,
  Truck,
  Zap,
} from '@/components/ui/icons';

export const REPORT_TABS = [
  'executive-summary',
  'purchase-orders',
  'sales-orders',
  'low-stock',
  'stock-ledger',
  'gr-register',
  'gi-register',
  'shop-summary',
  'inventory-aging',
  'rfq-analytics',
  'action-center',
  'dead-stock',
  'reorder-intelligence',
  'product-profitability',
] as const;

export type ReportTab = (typeof REPORT_TABS)[number];

export function isReportTab(value: string | null | undefined): value is ReportTab {
  return REPORT_TABS.includes(value as ReportTab);
}

type IconType = ComponentType<{ className?: string; size?: number | string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

export type ReportInfo = {
  label: string;
  /** One line under the title: what the report answers. */
  description: string;
  icon: IconType;
  /** Follows the period picker. Reports without it show stock as it is now. */
  dated: boolean;
};

export const REPORT_CATALOG: Record<ReportTab, ReportInfo> = {
  'executive-summary': { label: 'Executive summary', description: 'Sales, stock and buying at a glance, against the period before.', icon: LayoutDashboard, dated: true },
  'action-center': { label: 'Action center', description: 'What needs attention today: stock-outs, overdue orders and stuck documents.', icon: Zap, dated: false },
  'low-stock': { label: 'Low stock', description: 'Products at or below their minimum stock level.', icon: AlertTriangle, dated: false },
  'stock-ledger': { label: 'Stock ledger', description: 'Every stock movement in and out, with running balances.', icon: ClipboardList, dated: true },
  'inventory-aging': { label: 'Inventory aging', description: 'How long stock has been sitting, in age buckets.', icon: Clock, dated: false },
  'dead-stock': { label: 'Dead stock', description: 'Products that have not moved for a long time and the money tied up in them.', icon: Boxes, dated: false },
  'reorder-intelligence': { label: 'Reorder intelligence', description: 'What to reorder and how much, from sales in the period.', icon: Repeat2, dated: true },
  'gi-register': { label: 'Goods issues', description: 'Goods issued out of stock in the period (GI register).', icon: Package, dated: true },
  'shop-summary': { label: 'Shop summary', description: 'Stock value and activity for each store.', icon: Store, dated: true },
  'purchase-orders': { label: 'Purchase orders', description: 'Purchase orders by status and supplier, with values.', icon: FileText, dated: true },
  'gr-register': { label: 'Goods receipts', description: 'Goods received against purchase orders (GR register).', icon: Truck, dated: true },
  'rfq-analytics': { label: 'RFQ analytics', description: 'Quotation requests and how suppliers responded.', icon: BarChart3, dated: true },
  'sales-orders': { label: 'Sales', description: 'Sales orders by status and customer, with values.', icon: ShoppingCart, dated: true },
  'product-profitability': { label: 'Profitability', description: 'Margin on each product: what it sold for against what it cost.', icon: IndianRupee, dated: true },
};

/**
 * Reports grouped by area, in the order people reach for them. A group may end with
 * links to related reports that live on their own page.
 */
export const REPORT_GROUPS: ReadonlyArray<{ label: string; tabs: readonly ReportTab[]; links?: ReadonlyArray<{ to: string; label: string; hint: string }> }> = [
  { label: 'Overview', tabs: ['executive-summary', 'action-center'], links: [{ to: '/reports/enterprise', label: 'Enterprise reports', hint: 'Outstanding balances, GST summary and cash closing.' }] },
  { label: 'Sales', tabs: ['sales-orders', 'product-profitability'], links: [{ to: '/aging', label: 'Customer aging', hint: 'What customers owe you, by how overdue.' }] },
  { label: 'Stock', tabs: ['low-stock', 'stock-ledger', 'inventory-aging', 'dead-stock', 'reorder-intelligence', 'gi-register', 'shop-summary'] },
  { label: 'Buying', tabs: ['purchase-orders', 'gr-register', 'rfq-analytics'] },
];

export function reportGroupLabel(tab: ReportTab): string {
  return REPORT_GROUPS.find((group) => group.tabs.includes(tab))?.label ?? 'Reports';
}

/** Reports whose name or description contains every word typed (case ignored). */
export function matchesReportSearch(tab: ReportTab, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const info = REPORT_CATALOG[tab];
  const haystack = `${info.label} ${info.description} ${reportGroupLabel(tab)}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}
