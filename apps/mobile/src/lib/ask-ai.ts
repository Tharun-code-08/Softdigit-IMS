/**
 * Ask AI on the other pages: where its button stands, which page a question says it was asked on, and what is offered to be asked about a
 * record. Pure, tested in ask-ai.test.ts.
 */
import { websitePage } from '@/lib/assistant';
import { recordTitle } from '@/lib/assistant-draft';
import { RECORD_KINDS, type RecordKind, type RecordRef } from '@/lib/kit/record-kind';
import { savedRoute } from '@/lib/save-once';

/** `round`: over the page, at the bottom right. `top`: in the bar on top, where a page has its main action at the bottom. */
export type AskAiPlace = 'round' | 'top' | 'none';

/** A list, its records, and the forms of them. */
const RECORDS = { '': 'round', '[id]': 'top' } as const;

/**
 * By the first part of the route below app/(app), as in lib/route-gates; Home is ''. One place for a whole section, or one for each page in it, where
 * a page that is not named is a form and has none. Every page needs its line here (ask-ai.test.ts).
 */
const PLACES: Record<string, AskAiPlace | Readonly<Record<string, AskAiPlace>>> = {
  // The tabs.
  '': 'round',
  products: RECORDS,
  create: 'round',
  documents: 'round',
  more: 'round',
  accounting: 'round',
  // Lists and figures.
  alerts: 'round',
  'barcode-management': 'round',
  'cash-bank': 'round',
  'cash-expenses': { '': 'round' },
  'finance-reports': 'round',
  'low-stock': 'round',
  notifications: 'round',
  reports: 'round',
  // One number is no record that a question can be about.
  'serial-numbers': { '': 'round', '[id]': 'none' },
  statement: 'round',
  'stock-movements': 'round',
  // A quote request is no record that a question can be about.
  'supplier-quotes': { '': 'round', '[id]': 'none' },
  warehouses: 'round',
  // Records.
  'credit-notes': RECORDS,
  customers: RECORDS,
  'damaged-stock': RECORDS,
  'delivery-notes': RECORDS,
  'eway-bills': RECORDS,
  'goods-issues': RECORDS,
  'goods-receipts': RECORDS,
  invoices: RECORDS,
  'material-requests': RECORDS,
  payments: RECORDS,
  'purchase-orders': RECORDS,
  quotations: RECORDS,
  returns: RECORDS,
  'sales-orders': RECORDS,
  'stock-count': { '': 'round', '[sessionId]': 'top' },
  'stock-transfers': RECORDS,
  'supplier-bills': RECORDS,
  'supplier-payments': RECORDS,
  'supplier-returns': RECORDS,
  suppliers: RECORDS,
  // Apps of their own, the till, forms and questions, and the chats themselves.
  approvals: 'none',
  assistant: 'none',
  'assistant-chats': 'none',
  'assistant-review': 'none',
  'barcode-print': 'none',
  crm: 'none',
  hr: 'none',
  'journal-entries': 'none',
  'payment-entries': 'none',
  people: 'none',
  'pick-bill': 'none',
  pos: 'none',
  'record-payment': 'none',
  search: 'none',
  settings: 'none',
  'share-in': 'none',
  'store-closing': 'none',
  support: 'none',
  'sync-status': 'none',
};

/** The parts of a route that say which page it is: '(app)/(tabs)/products/index' is the page 'products'. */
const partsOf = (route: string) => route.split('/').filter((part) => part !== '' && part !== 'index' && !part.startsWith('('));

/** Where the button stands on a page, by the names of its files: '(app)/invoices/[id]'. Null for a page that nothing was decided for, which has none. */
export function askAiPlace(route: string): AskAiPlace | null {
  const [section = '', page = ''] = partsOf(route);
  if (!Object.prototype.hasOwnProperty.call(PLACES, section)) return null;
  const places = PLACES[section];
  return typeof places === 'string' ? places : (places[page] ?? 'none');
}

/** Whether the bar of the tabs stands below this page, as those of Inventory and of Accounting do. */
export const isOverTabs = (route: string): boolean => route.split('/').some((part) => part === '(tabs)' || part === 'accounting');

/** What the next question is about. `title`: its number, or its name. `what`: inside a sentence, such as "this sales order". */
export type AskedAbout = RecordRef & { title: string; what: string };

/** Known by their names, and the rest by a number. */
const NAMED: readonly string[] = ['customer', 'supplier', 'product'] satisfies RecordKind[];

/** "Purchase order PO-0012", or the name alone of a customer, a supplier or a product. */
export const recordName = ({ kind, number }: { kind: string; number: string | null }): string => (number && NAMED.includes(kind) ? number : recordTitle({ kind, number }));

/** The record that the chat can say it is asked about: one that the server opens by itself. */
export const askedAbout = (about: AskedAbout | null, canAsk: boolean): AskedAbout | null => (about && canAsk && RECORD_KINDS[about.kind].isAsked ? about : null);

/** The page that goes along with a question, as the website calls it: of the record it is about, or else the one the chat was opened from. */
export function questionPage(about: RecordRef | null, from: string | null): string | undefined {
  if (!about) return websitePage(from ?? undefined);
  return RECORD_KINDS[about.kind].isAsked ? websitePage(savedRoute(about.kind, about.id) ?? undefined) : undefined;
}

/** `needs` and `module`: the right and the module of what the answer is made of. Without them the answer could only be that it is not shown. */
type Suggestion = { text: string; needs?: string; module?: string };

const SUGGESTIONS: Partial<Record<RecordKind, readonly Suggestion[]>> = {
  invoice: [{ text: 'Is this overdue?' }, { text: 'What was sold on it?' }, { text: 'What else does this customer owe?', module: 'customers' }],
  'purchase-order': [{ text: 'What is still to come?' }, { text: 'Which receipts belong to it?', needs: 'goods_receipt:read', module: 'goods-receipts' }],
  'sales-order': [{ text: 'What is still to ship?' }, { text: 'Is there enough stock for it?', needs: 'product:read', module: 'products' }],
  'supplier-bill': [{ text: 'When is this due?' }, { text: 'What else do we owe them?', needs: 'supplier:read', module: 'suppliers' }],
  customer: [{ text: 'What do they owe?', module: 'invoices' }, { text: 'Which of their bills are late?', module: 'invoices' }],
  supplier: [{ text: 'What do we owe them?', needs: 'shop:read', module: 'supplier-bills' }],
  product: [{ text: 'How much is in each shop?' }, { text: 'When did it last move?', needs: 'report:view' }],
};

/** What is offered to be asked about a record, for somebody with these rights in a company with these modules. */
export const suggestionsFor = (kind: RecordKind, can: (permission: string) => boolean, isOn: (module: string) => boolean): string[] =>
  (SUGGESTIONS[kind] ?? []).filter(({ needs, module }) => (needs === undefined || can(needs)) && (module === undefined || isOn(module))).map(({ text }) => text);
