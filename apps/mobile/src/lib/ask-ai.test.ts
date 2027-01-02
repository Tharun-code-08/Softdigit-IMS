import { describe, expect, it } from 'vitest';
import { askAiPlace, askedAbout, isOverTabs, questionPage, recordName, suggestionsFor, type AskedAbout } from './ask-ai';
import { RECORD_KINDS, type RecordKind } from './kit/record-kind';
import { importsOf, pageOf, pages, read, withoutComments } from './kit/source-files';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const about = (kind: RecordKind, title = 'INV-0042'): AskedAbout => ({ kind, id: ID, title, what: 'this invoice' });
const all = () => true;

/** The route of a page as the router names it: '(app)/invoices/[id]'. */
const routeOf = (file: string) => `(app)/${pageOf(file).replace(/\.tsx$/, '').replace(/(?:^|\/)index$/, '')}`;
const drawn = pages().filter((file) => file.endsWith('.tsx') && !file.endsWith('_layout.tsx'));
const at = (place: string) => drawn.filter((file) => askAiPlace(routeOf(file)) === place);

/** The code of each file, as many pages draw the same pieces. Empty for a folder or a file of rules, which draws nothing. */
const codes = new Map<string, string>();
function codeOf(file: string): string {
  const known = codes.get(file);
  if (known !== undefined) return known;
  let code = '';
  try {
    code = withoutComments(read(file));
  } catch {
    // Not a file that draws.
  }
  codes.set(file, code);
  return code;
}
/** A page together with the pieces that it draws itself. */
const sourcesOf = (file: string) => [file, ...importsOf(file).filter((name) => name.startsWith('components/')).map((name) => `src/${name}.tsx`)].map(codeOf).join('\n');

describe('where the button of Ask AI stands', () => {
  it('is decided for every page', () => {
    expect(drawn.length).toBeGreaterThan(150);
    expect(drawn.filter((file) => askAiPlace(routeOf(file)) === null)).toEqual([]);
    expect(askAiPlace('(app)/something-new')).toBeNull();
    expect(askAiPlace('(app)/toString')).toBeNull();
  });

  it.each([
    ['(app)/(tabs)', 'round'],
    ['(app)/(tabs)/products', 'round'],
    ['(app)/(tabs)/products/[id]', 'top'],
    ['(app)/(tabs)/products/edit', 'none'],
    ['(app)/accounting/bills', 'round'],
    ['(app)/(tabs)/documents', 'round'],
    ['(app)/(tabs)/create', 'round'],
    ['(app)/accounting/create', 'round'],
    ['(app)/low-stock', 'round'],
    ['(app)/cash-bank/[id]', 'round'],
    ['(app)/cash-expenses', 'round'],
    ['(app)/cash-expenses/new', 'none'],
    ['(app)/stock-movements', 'round'],
    ['(app)/invoices', 'round'],
    ['(app)/invoices/index', 'round'],
    ['(app)/invoices/[id]', 'top'],
    ['(app)/invoices/new', 'none'],
    ['(app)/supplier-bills/from-receipt', 'none'],
    ['(app)/reports/reorder', 'round'],
    ['(app)/stock-count/[sessionId]/review', 'top'],
    ['(app)/stock-count/new', 'none'],
    ['(app)/serial-numbers', 'round'],
    ['(app)/serial-numbers/[id]', 'none'],
    ['(app)/pos', 'none'],
    ['(app)/record-payment', 'none'],
    ['(app)/pick-bill', 'none'],
    ['(app)/assistant', 'none'],
    ['(app)/approvals/[id]', 'none'],
    ['(app)/hr/more', 'none'],
    ['(app)/crm', 'none'],
  ])('%s: %s', (route, place) => expect(askAiPlace(route)).toBe(place));

  it('leaves no page with the button on top without the bar that draws it', () => {
    expect(at('top').length).toBeGreaterThan(18);
    expect(at('top').filter((file) => !/<Record(?:Page|Top)\b/.test(sourcesOf(file)))).toEqual([]);
  });

  it('has room below the last row wherever it lies over the page, and nothing at the bottom that it would cover', () => {
    expect(at('round').length).toBeGreaterThan(30);
    expect(at('round').filter((file) => !/\buseAskAiRoom\(\)|<ListPage\b|<HeadedList\b/.test(sourcesOf(file)))).toEqual([]);
    // The bar below a list leaves room for it by itself.
    expect(at('round').filter((file) => /\bfooter=\{/.test(codeOf(file)) || (/\bbar=\{/.test(codeOf(file)) && !/<ListBar\b/.test(codeOf(file))))).toEqual([]);
    expect(codeOf('src/components/kit/ListPage.tsx')).toMatch(/function ListBar[\s\S]*useAskAiRoom\(\)[\s\S]*paddingRight/);
  });

  it('knows which pages have tabs below them', () => {
    expect(['(app)/(tabs)', '(app)/(tabs)/more', '(app)/accounting/parties'].map(isOverTabs)).toEqual([true, true, true]);
    expect(['(app)/invoices', '(app)/notifications'].map(isOverTabs)).toEqual([false, false]);
  });
});

describe('what a question is about', () => {
  it('names the page of the record as the website does', () => {
    expect(questionPage(about('invoice'), null)).toBe(`/invoices/${ID}`);
    expect(questionPage(about('stock-count'), '/')).toBe(`/stocktakes/${ID}`);
  });

  it('names the page it was opened from, where that is no record', () => {
    expect(questionPage(null, '/purchase-orders')).toBe('/purchase-orders');
    expect(questionPage(null, null)).toBeUndefined();
  });

  it('names nothing for a record that Ask AI cannot open', () => {
    expect(questionPage(about('credit-note'), '/credit-notes')).toBeUndefined();
  });

  it('is said only where the server opens the record', () => {
    const invoice = about('invoice');
    expect(askedAbout(invoice, true)).toBe(invoice);
    expect(askedAbout(invoice, false)).toBeNull();
    expect(askedAbout(about('payment'), true)).toBeNull();
    expect(askedAbout(null, true)).toBeNull();
  });

  it('calls a document by its kind and number, and a customer, a supplier or a product by the name alone', () => {
    expect(recordName({ kind: 'purchase-order', number: 'PO-0012' })).toBe('Purchase order PO-0012');
    expect(['customer', 'supplier', 'product'].map((kind) => recordName({ kind, number: 'Kumar Stores' }))).toEqual(Array(3).fill('Kumar Stores'));
    expect(recordName({ kind: 'customer', number: null })).toBe('Customer');
  });
});

describe('what is offered to be asked', () => {
  it('is left out without the right that its answer needs', () => {
    expect(suggestionsFor('purchase-order', all, all)).toEqual(['What is still to come?', 'Which receipts belong to it?']);
    expect(suggestionsFor('purchase-order', (permission) => permission !== 'goods_receipt:read', all)).toEqual(['What is still to come?']);
    expect(suggestionsFor('supplier', () => false, all)).toEqual([]);
    expect(suggestionsFor('product', () => false, all)).toEqual(['How much is in each shop?']);
  });

  it('is left out where the module is off that its answer comes from, also for the owner', () => {
    const without = (off: string) => (module: string) => module !== off;
    expect(suggestionsFor('customer', all, without('invoices'))).toEqual([]);
    expect(suggestionsFor('supplier', all, without('supplier-bills'))).toEqual([]);
    expect(suggestionsFor('purchase-order', all, without('goods-receipts'))).toEqual(['What is still to come?']);
    expect(suggestionsFor('customer', all, all)).toHaveLength(2);
  });

  it('is only about records that Ask AI can open', () => {
    const kinds = (Object.keys(RECORD_KINDS) as RecordKind[]).filter((kind) => suggestionsFor(kind, all, all).length > 0);
    expect(kinds.length).toBeGreaterThan(5);
    expect(kinds.filter((kind) => !RECORD_KINDS[kind].isAsked)).toEqual([]);
  });
});
