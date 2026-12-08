import { create } from 'zustand';
import type { SidebarItemId } from '@/lib/simple-navigation';

/**
 * The guided walkthrough of every area of the app: one step per sidebar entry, then
 * Help & Settings and the AI assistant. A step with `navId` points at that sidebar
 * entry and is left out when the user cannot open it; `target` points at any other
 * element. Steps whose element is not on screen (collapsed or mobile sidebar) show
 * as a centred card instead.
 */
export type WalkthroughStep = {
  id: string;
  title: string;
  body: string;
  /** Sidebar entry the step highlights (also decides whether the step is shown). */
  navId?: SidebarItemId;
  /** CSS selector of the element to highlight, for steps outside the sidebar entries. */
  target?: string;
};

export const WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to SoftdigitIMS',
    body: 'Here is a quick tour of everything you can do. Press Next to continue or Skip to close it. You can take the tour again any time from your account menu.',
  },
  {
    id: 'home',
    navId: 'home',
    title: 'Home',
    body: 'Your business at a glance: stock value, low-stock and out-of-stock items, today’s sales and purchases, pending orders, recent activity and quick actions.',
  },
  {
    id: 'products',
    navId: 'products',
    title: 'Products',
    body: 'Add and edit the items you sell: prices, GST, units, the stores that sell them, opening stock and reorder levels. Import many at once from a spreadsheet.',
  },
  {
    id: 'stock',
    navId: 'stock',
    title: 'Stock',
    body: 'See what you have in every store and storage area. Move stock between stores, record goods issues, print barcode labels and count stock. Every change is recorded in the stock ledger.',
  },
  {
    id: 'buying',
    navId: 'buying',
    title: 'Buying',
    body: 'Raise purchase orders, receive deliveries, return items to suppliers, ask suppliers for prices and keep supplier agreements. Supplier bills and payments are in the Accounting app.',
  },
  {
    id: 'selling',
    navId: 'selling',
    title: 'Selling',
    body: 'Sell at the counter with point of sale, set prices, take sales orders and prepare quotations. Invoices, payments, credit notes and store closing are in the Accounting app; e-way bills are in Compliance.',
  },
  {
    id: 'people',
    navId: 'people',
    title: 'People',
    body: 'Keep your customers and suppliers in one place, with balances and statements, and manage your team’s users, roles and store access.',
  },
  {
    id: 'reports',
    target: '.erp-launcher-trigger',
    title: 'Reports and other apps',
    body: 'Open the app launcher here to switch to Reports, Accounting or Compliance. Reports lists every report in one place: sales, stock and buying for any period and store with CSV export, and the accounts and tax reports.',
  },
  {
    id: 'more',
    navId: 'more',
    title: 'More tools',
    body: 'Every other page, grouped by area: accounting, compliance and admin tools. Press Ctrl+K anywhere to search for any page.',
  },
  {
    id: 'help-settings',
    target: '.simple-sidebar-footer',
    title: 'Help and Settings',
    body: 'Guides and support live under Help. Settings holds your profile, company details, locations, users and roles, and the light or dark theme.',
  },
  {
    id: 'ai',
    target: '[data-tour="ai-assistant"]',
    title: 'Ask AI',
    body: 'Ask questions in plain words, like “what is low on stock?”, “today’s sales” or “how do I receive stock?”, and get answers from your own data.',
  },
];

/** The steps this user sees: sidebar steps only for the entries they can open. */
export function stepsFor(visibleNavIds: readonly SidebarItemId[]): WalkthroughStep[] {
  const visible = new Set(visibleNavIds);
  return WALKTHROUGH_STEPS.filter((step) => !step.navId || visible.has(step.navId));
}

const SEEN_KEY = 'softdigit:walkthrough:v1';

/** Whether this user finished or skipped the tour on this device. */
export function walkthroughSeen(userId: string | null | undefined): boolean {
  if (!userId) return true;
  try {
    return localStorage.getItem(`${SEEN_KEY}:${userId}`) === 'done';
  } catch {
    // Storage blocked: don't keep opening the tour on every page.
    return true;
  }
}

export function markWalkthroughSeen(userId: string | null | undefined): void {
  if (!userId) return;
  try {
    localStorage.setItem(`${SEEN_KEY}:${userId}`, 'done');
  } catch {
    // Storage blocked: the tour simply may show again next time.
  }
}

/**
 * Open state and position of the tour. A store, not component state, so the tour keeps
 * its place when a page change remounts the layout.
 */
export const useWalkthroughStore = create<{
  open: boolean;
  index: number;
  start: () => void;
  setIndex: (index: number) => void;
  close: () => void;
}>((set) => ({
  open: false,
  index: 0,
  start: () => set({ open: true, index: 0 }),
  setIndex: (index) => set({ index }),
  close: () => set({ open: false, index: 0 }),
}));
