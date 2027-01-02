/**
 * Which pages of the signed-in app need what. A menu only hides a link; a deep link, a tapped
 * notification or a button elsewhere can still lead to the page, so every page is checked when it
 * opens. The module of each page is the one the page list (lib/apps/manifest) names for its link;
 * route-gates.test.ts keeps the two in step. Accounting's tabs are not here: they send a person who
 * cannot open Accounting to another app (useAppShell), and each tab shows only what may be seen.
 * Pure rules.
 */
import { isSwitchedOff, type PhoneSwitch } from '@/lib/phone-switches';
import { isGuestHouse } from '@/lib/pos/till';

export type RouteRule = {
  /** A `/me/config` module that must be usable. */
  module?: string;
  /** The office can switch the page off for phones. */
  phoneSwitch?: PhoneSwitch;
  /** The page says itself why it cannot show its module's figures: it opens whatever the module's state. */
  screenDecides?: boolean;
};

/** By the first part of the route (the folder or file under app/(app); `products` sits in the tabs). */
export const ROUTE_RULES: Record<string, RouteRule> = {
  approvals: { module: 'approvals' },
  assistant: { phoneSwitch: 'assistant' },
  'barcode-management': { module: 'products' },
  'barcode-print': { module: 'barcode-print' },
  'cash-bank': { module: 'accounting', screenDecides: true },
  'cash-expenses': { module: 'accounting', screenDecides: true },
  'credit-notes': { module: 'invoices' },
  crm: { module: 'crm' },
  customers: { module: 'customers' },
  'delivery-notes': { module: 'dispatch' },
  'eway-bills': { module: 'eway-bills', phoneSwitch: 'eway-bills' },
  'finance-reports': { module: 'accounting', screenDecides: true },
  'goods-issues': { module: 'goods-issues' },
  'goods-receipts': { module: 'goods-receipts' },
  hr: { module: 'employees', phoneSwitch: 'hr' },
  invoices: { module: 'invoices' },
  'journal-entries': { module: 'accounting' },
  'low-stock': { module: 'reports', screenDecides: true },
  'material-requests': { module: 'purchase-orders' },
  'payment-entries': { module: 'accounting' },
  payments: { module: 'payments' },
  pos: { module: 'invoices', phoneSwitch: 'pos' },
  products: { module: 'products' },
  'purchase-orders': { module: 'purchase-orders' },
  quotations: { module: 'sales-quotations', phoneSwitch: 'quotations' },
  reports: { module: 'reports' },
  returns: { module: 'returns', phoneSwitch: 'customer-returns' },
  'sales-orders': { module: 'sales' },
  'serial-numbers': { module: 'serials' },
  'stock-count': { module: 'warehouse' },
  'stock-movements': { module: 'reports' },
  'stock-transfers': { module: 'stock-transfers' },
  'store-closing': { module: 'payments' },
  'supplier-bills': { module: 'supplier-bills' },
  'supplier-payments': { module: 'supplier-payments' },
  'supplier-quotes': { module: 'rfqs' },
  'supplier-returns': { module: 'returns', phoneSwitch: 'supplier-returns' },
  suppliers: { module: 'suppliers' },
  warehouses: { module: 'warehouse' },
};

export type ModuleState = { usable: boolean; blockedBy?: string | null; requiredPlan?: string | null; label?: string };

export type GateState =
  | { kind: 'open' }
  | { kind: 'switched-off' }
  /** The till, for a business that sells from a canteen menu (a guest house). */
  | { kind: 'no-till' }
  | { kind: 'loading' }
  | { kind: 'blocked'; module?: ModuleState };

export type GateInput = {
  /** `/me/config`, when it has loaded (now or saved from before). */
  config: { modules?: Record<string, ModuleState | undefined>; businessTemplate?: string | null } | null | undefined;
  phoneOff: readonly string[];
  /** The config is being asked for the first time. */
  loading: boolean;
  /** The server refused to give the config (`configRefused`). */
  refused: boolean;
};

/**
 * Whether the answer to the latest request for `/me/config` closes the pages. A 403 does. A 401 does only while none is
 * saved: with one, it is a renewal that failed in the background, and an open page stays as it is.
 */
export function configRefused(status: number | undefined, hasConfig: boolean): boolean {
  return status === 403 || (status === 401 && !hasConfig);
}

export function gateFor(routeName: string, input: GateInput): GateState {
  const key = routeName.split('/').filter((part) => part && !part.startsWith('('))[0] ?? '';
  const rule = Object.prototype.hasOwnProperty.call(ROUTE_RULES, key) ? ROUTE_RULES[key] : undefined;
  if (!rule) return { kind: 'open' };
  if (rule.phoneSwitch && isSwitchedOff(input.phoneOff, rule.phoneSwitch)) return { kind: 'switched-off' };
  if (!rule.module || rule.screenDecides) return { kind: 'open' };
  if (input.refused) return { kind: 'blocked' };
  const { config } = input;
  if (!config) {
    // No answer and none saved (offline on a fresh install): the server still guards every page.
    return input.loading ? { kind: 'loading' } : { kind: 'open' };
  }
  const module = config.modules?.[rule.module];
  if (module && !module.usable) return { kind: 'blocked', module };
  if (key === 'pos' && isGuestHouse(config)) return { kind: 'no-till' };
  return { kind: 'open' };
}

/** Apps of their own behind a gate. */
const WHOLE_APPS = ['hr', 'crm'];

/**
 * HR and the CRM are apps of their own, and the app used last opens by itself. Where one is closed for this person, this
 * company or on phones, it gives way to another app, as Accounting does (useAppShell). Not when the settings themselves were
 * refused: then nothing says which app is open.
 */
export function givesWay(routeName: string, state: GateState): boolean {
  return WHOLE_APPS.includes(routeName.split('/')[0]) && (state.kind === 'switched-off' || (state.kind === 'blocked' && state.module !== undefined));
}
