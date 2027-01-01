import { describe, expect, it } from 'vitest';
import { filesIn, pageOf, pages, read } from './source-files';

/**
 * What the pages did by hand before there was a kit (components/kit). The numbers are those of today and may only become less:
 * whoever moves a page onto the kit lowers its line, and takes it out at 0. There is one line for each folder of pages, each
 * component and each hook, so that two changes do not meet in one.
 */
const OLD = {
  /** A list of its own, in place of ListPage or PagedList. */
  lists: /<FlatList\b/g,
  /** The system's dialog, in place of ConfirmSheet. */
  alerts: /\bAlert\.alert\(/g,
  /** Pages read by hand, in place of hooks/use-paged-list. */
  reads: /\buseInfiniteQuery\(/g,
  /** A state compared by hand in what is drawn, in place of a rule with a test. */
  states: /\bstatus === '/g,
  /** The header of a save typed by hand, in place of `idempotencyHeaders` (lib/save-once). */
  keys: /'x-idempotency-key'/gi,
  /** The shop of a person read by hand, in place of hooks/use-shop-scope. */
  shops: /\b(?:defaultShopId|isShopOnlyUser)\(|\buser\??\.shopId\b/g,
} as const;
type Kind = keyof typeof OLD;
const KINDS = Object.keys(OLD) as Kind[];
type Count = Partial<Record<Kind, number>>;

const MOST: Record<string, Count> = {
  'app/(tabs)/products': { lists: 1, shops: 4 },
  'app/alerts': { lists: 1, alerts: 1 },
  'app/approvals': { alerts: 2, states: 9 },
  'app/assistant': { lists: 2 },
  'app/assistant-chats': { lists: 1 },
  'app/assistant-review': { lists: 1 },
  'app/barcode-management': { alerts: 1 },
  'app/barcode-print': { shops: 1 },
  'app/credit-notes': { lists: 1, alerts: 1 },
  'app/customers': { lists: 1, alerts: 4, shops: 2 },
  'app/damaged-stock': { lists: 1, alerts: 2, states: 2, shops: 3 },
  'app/delivery-notes': { lists: 1, alerts: 5, states: 5 },
  'app/eway-bills': { lists: 1, alerts: 3, states: 4 },
  'app/finance-reports': { lists: 1 },
  'app/goods-issues': { lists: 1, alerts: 8, states: 4, shops: 3 },
  'app/goods-receipts': { alerts: 8, states: 4, shops: 3 },
  'app/invoices': { alerts: 1, shops: 4 },
  'app/material-requests': { lists: 1, alerts: 3, states: 5, shops: 2 },
  'app/notifications': { lists: 1 },
  'app/pos': { alerts: 9, shops: 3 },
  'app/purchase-orders': { alerts: 6, shops: 3 },
  'app/quotations': { lists: 1, alerts: 5, shops: 1 },
  'app/reports': { lists: 4, shops: 4 },
  'app/returns': { lists: 2, alerts: 10, states: 1, shops: 2 },
  'app/search': { lists: 1, shops: 1 },
  'app/settings': { alerts: 3 },
  'app/statement': { lists: 1, shops: 1 },
  'app/stock-count': { lists: 3, alerts: 13, states: 11 },
  'app/stock-transfers': { lists: 1, alerts: 2, states: 2, shops: 3 },
  'app/store-closing': { alerts: 3, states: 3, shops: 2 },
  'app/supplier-bills': { alerts: 2, shops: 2 },
  'app/supplier-returns': { lists: 1, alerts: 7, states: 5, shops: 1 },
  'app/suppliers': { lists: 1, alerts: 3 },
  'app/support': { lists: 2, states: 5 },
  'app/sync-status': { lists: 1, alerts: 1 },
  'app/warehouses': { lists: 2 },
  'components/BillAgeing': { lists: 1, reads: 1 },
  'components/BusinessDetailsForm': { shops: 1 },
  'components/EarlierSavePanel': { alerts: 1 },
  'components/InvoiceList': { lists: 1 },
  'components/PdfDownloadButton': { alerts: 1 },
  'components/PrintReceiptButton': { alerts: 1 },
  'components/SupplierBillList': { lists: 1 },
  'components/UnknownBarcodeSheet': { alerts: 2 },
  'components/WhatsAppSend': { states: 2 },
  'components/assistant/AllowanceRing': { alerts: 1 },
  'components/assistant/DraftCard': { states: 2 },
  'components/pos/ParkedSaleCard': { alerts: 1 },
  'hooks/use-assistant': { reads: 1 },
  'hooks/use-customers': { reads: 1 },
  'hooks/use-damaged-stock': { reads: 1 },
  'hooks/use-delivery-notes': { keys: 1 },
  'hooks/use-eway-bills': { keys: 1 },
  'hooks/use-goods-issues': { reads: 1 },
  'hooks/use-invoice-create': { keys: 1 },
  'hooks/use-invoices': { reads: 1 },
  'hooks/use-notifications': { reads: 1 },
  'hooks/use-products': { reads: 1 },
  'hooks/use-purchase-orders': { keys: 1 },
  'hooks/use-quotations': { keys: 1 },
  'hooks/use-stock-transfers': { reads: 1 },
  'hooks/use-supplier-bills': { reads: 1, keys: 2 },
  'hooks/use-supplier-returns': { keys: 1 },
  'hooks/use-suppliers': { reads: 1 },
};

/** The pieces that the others are to use. HR stands on the kit already. */
const NOT_COUNTED = /^src\/(components\/(hr\/|kit\/|PagedList\.|ConfirmSheet\.)|hooks\/(use-hr-|use-paged-list\.))/;

/** The line that a file counts for: the folder of a page, or the component or the hook itself. */
function lineOf(file: string): string {
  const name = file.replace(/\.tsx?$/, '');
  if (!file.startsWith('app/')) return name.slice('src/'.length);
  const [first, second] = pageOf(name).split('/');
  return `app/${first === '(tabs)' ? `${first}/${second}` : first}`;
}

const files = [...pages().filter((file) => !pageOf(file).startsWith('hr/')), ...filesIn('src/components'), ...filesIn('src/hooks')].filter((file) => !NOT_COUNTED.test(file));

const found = new Map<string, Required<Count>>();
for (const file of files) {
  const source = read(file);
  const line = found.get(lineOf(file)) ?? { lists: 0, alerts: 0, reads: 0, states: 0, keys: 0, shops: 0 };
  for (const kind of KINDS) {
    // A hook draws nothing.
    if (kind === 'states' && file.startsWith('src/hooks/')) continue;
    line[kind] += [...source.matchAll(OLD[kind])].length;
  }
  found.set(lineOf(file), line);
}

describe('what is still done by hand', () => {
  it('is found, or the numbers would say nothing', () => {
    expect(files.length).toBeGreaterThan(200);
    const sample = `<FlatList data={rows} /> Alert.alert('Saved') useInfiniteQuery({ }) order.status === 'DRAFT' { 'X-Idempotency-Key': key } defaultShopId(user)`;
    expect(KINDS.map((kind) => [...sample.matchAll(OLD[kind])].length)).toEqual(KINDS.map(() => 1));
  });

  it('only becomes less', () => {
    const most = (name: string, kind: Kind) => MOST[name]?.[kind] ?? 0;
    const more = [...found].flatMap(([name, line]) => KINDS.filter((kind) => line[kind] > most(name, kind)).map((kind) => `${name}: ${kind} ${line[kind]}, and there may be ${most(name, kind)}`));
    expect(more).toEqual([]);
  });

  it('has no line for what is gone', () => {
    expect(Object.keys(MOST).filter((name) => !found.has(name))).toEqual([]);
  });
});
