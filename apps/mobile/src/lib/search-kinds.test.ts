import { describe, expect, it } from 'vitest';
import type { PhoneLink } from '@/lib/apps/manifest';
import { ROUTE_RULES } from '@/lib/route-gates';
import { isExactNumber, kindsFor, mergeResults, openedId, openedPage, searchPage, searchParams, SEARCH_KINDS, SHOWN_OF_EACH, rulesOf, type SearchHit, type SearchKind, type SearchRules } from './search-kinds';

const all = () => true;
const kindsOf = (rules: readonly SearchRules[]) => rules.map(({ kind }) => kind);
const hit = (kind: SearchKind, number: string): SearchHit => ({ kind, id: `id-${number}`, number, title: number, about: '' });
const of = (kind: SearchKind): SearchRules => {
  const rules = rulesOf(kind);
  if (!rules) throw new Error(kind);
  return rules;
};

describe('what can be searched', () => {
  it('is what the person may open', () => {
    const noMoney = (link: PhoneLink) => !['invoices', 'supplier-bills', 'credit-notes'].includes(link.id);
    expect(kindsOf(kindsFor({ app: 'inventory', isVisible: noMoney, isNewServer: true }))).toEqual(['products', 'customers', 'suppliers', 'sales-orders', 'quotes', 'purchase-orders', 'deliveries']);
    expect(kindsFor({ app: 'inventory', isVisible: () => false, isNewServer: true })).toEqual([]);
  });

  it('is less on an older server, which cannot search every list', () => {
    expect(kindsOf(kindsFor({ app: 'inventory', isVisible: all, isNewServer: false }))).toEqual(['products', 'customers', 'suppliers', 'bills', 'supplier-bills', 'purchase-orders']);
  });

  it('begins with money in Accounting, and leaves nothing out', () => {
    const kinds = kindsOf(kindsFor({ app: 'accounting', isVisible: all, isNewServer: true }));
    expect(kinds.slice(0, 5)).toEqual(['bills', 'supplier-bills', 'customers', 'suppliers', 'products']);
    expect([...kinds].sort()).toEqual(kindsOf(SEARCH_KINDS).sort());
  });

  it('asks for a module where the page of it does', () => {
    for (const { link, page } of SEARCH_KINDS) expect([link.id, link.module]).toEqual([link.id, ROUTE_RULES[page('x').split('/')[1]]?.module]);
  });
});

describe('what is sent', () => {
  it('is the text, one row more than is shown, and the shop', () => {
    expect(searchParams(of('bills'), 'asha', 'town')).toEqual({ search: 'asha', take: SHOWN_OF_EACH + 1, shop_id: 'town' });
    expect(searchParams(of('products'), 'pen', '')).toEqual({ search: 'pen', limit: SHOWN_OF_EACH + 1, is_active: true });
    // The list of suppliers is that of the company, and refuses a shop.
    expect(searchParams(of('suppliers'), 'bosch', 'town')).toEqual({ search: 'bosch', take: SHOWN_OF_EACH + 1 });
  });
});

describe('what is shown of a row', () => {
  it('is its number, who it is for, its day and its amount', () => {
    const bill = of('bills').toHit({ id: '1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-31', status: 'PAID', totalValue: '1500', currency: 'INR', customer: { customerName: 'Asha Stores' }, shopId: 'town', shop: { shopName: 'Town shop' } }, '');
    expect(bill).toMatchObject({ kind: 'bills', id: '1', number: 'INV-1', title: 'INV-1 · Asha Stores', status: { label: 'Paid' }, shopId: 'town', shopName: 'Town shop' });
    expect(bill.about).toContain('1,500');
    expect(of('bills').toHit({ id: '2', invoiceNumber: 'INV-2', walkInName: 'Ravi', customer: { customerName: 'Walk-in' } }, '').title).toBe('INV-2 · Ravi');
    expect(of('purchase-orders').toHit({ id: '3', poNumber: 'PO-3', supplier: 'Bosch', lifecycleStatus: 'PARTIALLY_RECEIVED', status: 'CONFIRMED' }, '')).toMatchObject({ title: 'PO-3 · Bosch', status: { label: 'Partially received' } });
  });

  it('is the stock of the shop that is searched', () => {
    const pen = { id: 'p', productCode: 'PEN-1', description: 'Blue pen', uom: 'PCS', sellingPrice: 10, stockByShop: { main: 4, town: 2 }, totalStock: 6 };
    expect([of('products').toHit(pen, 'town').about, of('products').toHit(pen, '').about].map((about) => about.split(' · ').pop())).toEqual(['2 PCS in stock', '6 PCS in stock']);
  });

  it('says that a customer or a supplier is not in use, as their lists do', () => {
    const statusOf = (kind: SearchKind, isActive?: boolean) => of(kind).toHit({ id: '1', isActive }, '').status?.label;
    expect([statusOf('customers', false), statusOf('suppliers', false), statusOf('customers', true), statusOf('suppliers')]).toEqual(['Inactive', 'Inactive', undefined, undefined]);
  });

  it('is nothing of the bank details of a supplier', () => {
    const supplier = of('suppliers').toHit({ id: 's', supplierCode: 'S-1', supplierName: 'Bosch', phone: '98', bankAccountNumber: '000111222' }, '');
    expect(JSON.stringify(supplier)).not.toContain('000111222');
  });
});

describe('the results', () => {
  const kinds = [of('customers'), of('bills')];

  it('have what has exactly this number on top, and once', () => {
    const { exact, groups } = mergeResults(kinds, [[hit('customers', 'C-1')], [hit('bills', 'INV-1'), hit('bills', 'INV-10')]], ' inv-1 ');
    expect(exact.map(({ number }) => number)).toEqual(['INV-1']);
    expect(groups.map(({ rules, hits }) => [rules.kind, hits.map(({ number }) => number)])).toEqual([['customers', ['C-1']], ['bills', ['INV-10']]]);
    expect(isExactNumber({ number: '' }, '')).toBe(false);
  });

  it('show five of a kind, and say that there are more', () => {
    const many = Array.from({ length: SHOWN_OF_EACH + 1 }, (_one, index) => hit('bills', `INV-${index}`));
    const [group] = mergeResults([of('bills')], [many], 'inv').groups;
    expect([group.hits.length, group.hasMore]).toEqual([SHOWN_OF_EACH, true]);
    expect(mergeResults([of('bills')], [many.slice(1)], 'inv').groups[0].hasMore).toBe(false);
  });

  it('leave out a kind without an answer or without a hit', () => {
    expect(mergeResults(kinds, [undefined, []], 'asha')).toEqual({ exact: [], groups: [] });
  });

  it('open the list of a kind with the same search', () => {
    expect([of('supplier-bills').list('a & b'), of('bills').list('asha')]).toEqual(['/accounting/bills?side=supplier&search=a%20%26%20b', '/invoices?search=asha']);
  });
});

describe('what was opened lately', () => {
  it('leads to its page, while its kind can still be searched', () => {
    const kept = openedId({ kind: 'supplier-bills', id: 'abc-1' });
    expect([openedPage(kept, SEARCH_KINDS), openedPage(kept, [of('bills')]), openedPage('bills:../x', SEARCH_KINDS), openedPage('old', SEARCH_KINDS)]).toEqual(['/supplier-bills/abc-1', null, null, null]);
  });
});

it('can be opened with the scanner', () => {
  expect([searchPage({ app: 'accounting' }), searchPage({ app: 'inventory', scans: true })]).toEqual(['/search?app=accounting', '/search?app=inventory&scan=1']);
});
