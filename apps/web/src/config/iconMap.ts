/**
 * Centralized Icon Map — every sidebar entry has a unique, semantically
 * appropriate icon. No two modules share the same component.
 *
 * STRICT RULE: No duplicate icon components.
 * New modules must verify their icon is not already used below.
 */

import {
  // Overview
  LayoutDashboard,

  // Master Data
  Building2,       // Companies     — legal entity / HQ building
  Factory,         // Plants        — manufacturing / shop floor
  Boxes,           // Storage Locs  — bins, zones, shelf slots
  Calculator,      // Payroll       — payslip keypad
  IdCard,          // Employees     — staff ID card / HR master
  Package,         // Products      — SKU / inventory item
  Tags,            // Pricing       — price lists and pricing rules
  Handshake,       // Suppliers     — vendor relationship / partnership
  Users,           // Customers     — people / client master
  Leads,           // Leads         — people who asked about something
  Network,         // Customer groups — groups, territories and sales persons

  // Procurement
  FileSearch,      // RFQs          — document with search / discovery
  FileSignature,   // Contracts     — signed agreement
  ClipboardCheck,  // Purchase Orders — approved procurement list
  ArrowDownToLine, // Goods Receipt — inbound stock arrow
  PackageOpen,     // Goods Returns — returned / opened package
  Store,           // Supplier Portal — vendor storefront / external portal
  Receipt,         // Supplier Bills — billing document
  HandCoins,       // Supplier Payments — hand-off of cash to vendor

  // Accounting
  Wallet,          // Accounting    — the books / money held

  // Sales & Finance
  ScrollText,      // Sales Quotations — quote / estimate scroll
  ShoppingCart,    // Sales          — sales order / cart
  ArrowUpFromLine, // Goods Issue    — outbound stock arrow
  FileCheck,       // Invoices       — verified billing document
  Route,           // E-Way Bills    — goods transit routing
  Banknote,        // Payments       — cash / settlement

  // Operations
  ArrowLeftRight,  // Stock Transfers — lateral movement between locations
  Warehouse,       // Warehouse Ops  — warehouse overview / stock view
  BarChart3,       // Reports        — analytics / register charts
  Bell,            // Notifications  — alerts inbox
  BadgeCheck,      // Approvals      — stamped approval badge
  CreditCard,        // Upgrade        — premium / upgrade prompt

  // Admin
  Monitor,         // Platform Admin — SaaS platform monitoring dashboard
  Printer,         // Print Labels   — label / barcode printer
  Settings,        // Settings       — configuration / preferences
} from '@/components/ui/icons';

/**
 * Menu icon registry
 *
 * Validation checklist:
 * - No duplicates (enforced at runtime in dev)
 * - Each icon is semantically meaningful for its module
 * - Icons are visually distinct at 20px
 * - Consistent custom SVG strokes and sizing
 */
export const menuIcons = {
  // Overview
  dashboard: LayoutDashboard,

  // Master Data
  companies: Building2,
  plants: Factory,
  storageLocations: Boxes,
  products: Package,
  pricing: Tags,
  suppliers: Handshake,
  customers: Users,
  employees: IdCard,
  payroll: Calculator,
  customerGroups: Network,
  leads: Leads,

  // Procurement
  rfqs: FileSearch,
  contracts: FileSignature,
  purchaseOrders: ClipboardCheck,
  goodsReceipt: ArrowDownToLine,
  goodsReturns: PackageOpen,
  supplierPortal: Store,
  supplierBills: Receipt,
  supplierPayments: HandCoins,

  // Sales & Finance
  salesQuotations: ScrollText,
  sales: ShoppingCart,
  goodsIssue: ArrowUpFromLine,
  invoices: FileCheck,
  ewayBills: Route,
  payments: Banknote,

  // Accounting
  accounting: Wallet,

  // Operations & Warehouse
  stockTransfers: ArrowLeftRight,
  warehouseOps: Warehouse,
  reports: BarChart3,
  notifications: Bell,
  approvals: BadgeCheck,
  upgrade: CreditCard,

  // Admin
  platformAdmin: Monitor,
  printLabels: Printer,
  settings: Settings,
} as const;

export type MenuIconKey = keyof typeof menuIcons;

// Runtime duplicate guard (dev only)
if (import.meta.env.DEV) {
  const icons = Object.values(menuIcons);
  const iconNames = icons.map((icon) => (icon as { displayName?: string; name: string }).displayName ?? icon.name);
  const duplicates = iconNames.filter((name, idx) => iconNames.indexOf(name) !== idx);
  if (duplicates.length > 0) {
    console.error(
      'ICON MAP ERROR: Duplicate icons detected.',
      'Duplicates:',
      [...new Set(duplicates)],
    );
  }
}
