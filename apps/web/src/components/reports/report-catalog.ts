import type { ComponentType } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  BarChart3,
  Boxes,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Clock3,
  FileCheck2,
  FileSignature,
  FileSpreadsheet,
  FileText,
  HandCoins,
  Handshake,
  IndianRupee,
  LayoutDashboard,
  Network,
  Package,
  ReceiptText,
  Repeat2,
  ScrollText,
  ShoppingCart,
  Store,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Zap,
} from '@/components/ui/icons';
import type { ResolvedApp } from '@/lib/apps/types';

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
 * A report that has a page of its own; the Reports home lists it as a card that opens that page.
 * - `linkId` names the page's link in the app manifest (lib/apps/manifest.ts). The card then follows the
 *   page: it shows when the page shows in its own app, shows locked when the plan leaves the page out, and
 *   is left out when the page is (module switched off, permission missing, books not set up). No access
 *   rule is repeated here.
 * - `to` is for a page that works out for itself what it can show, so its card is always there.
 */
export type ReportPage = { id: string; label: string; description: string; icon: IconType } & ({ linkId: string } | { to: string });

/**
 * Every report, grouped by area, in the order people reach for them. `tabs` open on the Reports page itself
 * (stock and documents, no books needed); `pages` are reports that live in another app or on their own page.
 * One question has one card: customer aging is the one aging page, whichever source it reads. Profitability
 * (Sales: margin by product, from sales) and Financial analysis (Accounts: from the books) measure different
 * things, so both are listed.
 */
export const REPORT_GROUPS: ReadonlyArray<{ label: string; tabs: readonly ReportTab[]; pages?: readonly ReportPage[] }> = [
  {
    label: 'Overview',
    tabs: ['executive-summary', 'action-center'],
    pages: [{ id: 'enterprise-reports', to: '/reports/enterprise', label: 'Enterprise reports', description: 'Outstanding balances, GST summary and cash closing.', icon: Building2 }],
  },
  {
    label: 'Sales',
    tabs: ['sales-orders', 'product-profitability'],
    pages: [
      // The one aging page: from the books when they are active, from invoices and payments otherwise.
      { id: 'customer-aging', to: '/aging', label: 'Customer aging', description: 'What customers owe you, by how overdue.', icon: Clock3 },
      { id: 'statements', linkId: 'statements', label: 'Account statements', description: 'A customer or supplier statement with running balances.', icon: ReceiptText },
    ],
  },
  { label: 'Stock', tabs: ['low-stock', 'stock-ledger', 'inventory-aging', 'dead-stock', 'reorder-intelligence', 'gi-register', 'shop-summary'] },
  { label: 'Buying', tabs: ['purchase-orders', 'gr-register', 'rfq-analytics'] },
  {
    label: 'Accounts',
    tabs: [],
    pages: [
      { id: 'profit-and-loss', linkId: 'profit-and-loss', label: 'Profit and loss', description: 'Income, expenses and profit for a period, from the books.', icon: TrendingUp },
      { id: 'balance-sheet', linkId: 'balance-sheet', label: 'Balance sheet', description: 'What the business owns and owes on a date.', icon: Wallet },
      { id: 'trial-balance', linkId: 'trial-balance', label: 'Trial balance', description: 'The balance of every account, debits against credits.', icon: ClipboardCheck },
      { id: 'cash-flow', linkId: 'cash-flow', label: 'Cash flow', description: 'Where the cash came from and where it went.', icon: Banknote },
      { id: 'general-ledger', linkId: 'general-ledger', label: 'General ledger', description: 'Every posting to an account, with running balances.', icon: ScrollText },
      { id: 'party-ledger', linkId: 'party-ledger', label: 'Party ledger', description: 'The postings of one customer or supplier.', icon: Users },
      { id: 'party-balances', linkId: 'party-balances', label: 'Party balances', description: 'Opening, charged, settled and closing amounts for each party.', icon: Handshake },
      { id: 'analysis', linkId: 'analysis', label: 'Financial analysis', description: 'Ratios, gross profit on sales and profit by shop or cost center, from the books.', icon: Activity },
      { id: 'budget-variance', linkId: 'budget-variance', label: 'Budget variance', description: 'Budget against actual spending, by cost center.', icon: BarChart3 },
      { id: 'custom-statements', linkId: 'custom-statements', label: 'Custom statements', description: 'Financial statements laid out row by row.', icon: FileSpreadsheet },
      { id: 'group-reports', linkId: 'group-reports', label: 'Group reports', description: 'Profit and loss and balance sheet of your companies together.', icon: Network },
      { id: 'bank-clearance', linkId: 'bank-clearance', label: 'Bank clearance', description: 'Bank postings that have cleared and those still outstanding.', icon: CheckCircle2 },
      { id: 'it-depreciation', linkId: 'it-depreciation', label: 'Income Tax depreciation', description: 'Depreciation of fixed assets by Income Tax block.', icon: CalendarClock },
    ],
  },
  {
    label: 'Tax',
    tabs: [],
    pages: [
      { id: 'gst-registers', linkId: 'gst-registers', label: 'GST registers and returns', description: 'Sales and purchase registers, HSN summary, GSTR-1 and GSTR-3B.', icon: FileCheck2 },
      { id: 'gstr2b', linkId: 'gstr2b', label: 'GSTR-2B reconciliation', description: 'Supplier invoices in GSTR-2B matched to your bills.', icon: ArrowLeftRight },
      { id: 'tds-report', linkId: 'tds-report', label: 'TDS computation', description: 'TDS deducted and what is still to be paid over.', icon: HandCoins },
      { id: 'tds-26q', linkId: 'tds-26q', label: 'Form 26Q', description: 'The quarterly TDS return, and Form 16A certificates.', icon: FileSignature },
    ],
  },
];

export function reportGroupLabel(tab: ReportTab): string {
  return REPORT_GROUPS.find((group) => group.tabs.includes(tab))?.label ?? 'Reports';
}

/** Whether the text contains every word typed (case ignored). */
function hasEveryWord(text: string, query: string): boolean {
  const haystack = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}

/** Reports whose name or description contains every word typed (case ignored). */
export function matchesReportSearch(tab: ReportTab, query: string): boolean {
  const info = REPORT_CATALOG[tab];
  return hasEveryWord(`${info.label} ${info.description} ${reportGroupLabel(tab)}`, query);
}

/** A page card as one user gets it. */
export type ReportPageCard = {
  id: string;
  label: string;
  description: string;
  icon: IconType;
  to: string;
  /** The plan leaves the page out: the card shows with a lock and the page offers the upgrade. */
  locked: boolean;
  /** The app the page opens in, when that is not Reports. */
  app: string | null;
  /** The page's search words in the manifest ("P&L"), so the Reports search finds it by them too. */
  keywords: readonly string[];
};

/**
 * The page cards of one group for this user. `apps` is the list the sidebars and the launcher use
 * (`useVisibleApps`): plan locks, permissions, module switches and the books rule are already applied to it.
 */
export function reportPageCards(pages: readonly ReportPage[] | undefined, apps: readonly ResolvedApp[]): ReportPageCard[] {
  return (pages ?? []).flatMap((page): ReportPageCard[] => {
    const card = { id: page.id, label: page.label, description: page.description, icon: page.icon };
    if ('to' in page) return [{ ...card, to: page.to, locked: false, app: null, keywords: [] }];
    for (const app of apps) {
      const link = app.sections.flatMap((section) => section.links).find((candidate) => candidate.id === page.linkId);
      if (link) return [{ ...card, to: link.path, locked: link.locked, app: app.id === 'reports' ? null : app.title, keywords: link.keywords ?? [] }];
    }
    return [];
  });
}

/** Page cards whose name, description, area, app or search words contain every word typed. */
export function matchesPageSearch(card: ReportPageCard, group: string, query: string): boolean {
  return hasEveryWord(`${card.label} ${card.description} ${group} ${card.app ?? ''} ${card.keywords.join(' ')}`, query);
}
