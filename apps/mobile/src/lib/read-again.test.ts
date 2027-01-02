import { QueryClient, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ client: null as unknown }));
// The hooks are called here without a page: what they need of React is their client.
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useCallback: (made: unknown) => made }));
vi.mock('@tanstack/react-query', async (original) => ({ ...(await original<typeof import('@tanstack/react-query')>()), useQueryClient: () => h.client }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('@/api/client', () => ({ api: {} }));

import { cashBookKeys } from '@/hooks/use-cash-book';
import { expenseKeys, useRefreshExpenses } from '@/hooks/use-cash-expenses';
import { useRefreshCreditNotes } from '@/hooks/use-credit-notes';
import { useRefreshCustomerReturns } from '@/hooks/use-customer-returns';
import { useRefreshDeliveryNotes } from '@/hooks/use-delivery-notes';
import { ageingKeys } from '@/hooks/use-finance-reports';
import { useRefreshInvoices } from '@/hooks/use-invoice-create';
import { useRefreshAfterSale } from '@/hooks/use-pos';
import { useRefreshMoney } from '@/hooks/use-record-payment';
import { useRefreshSalesOrders } from '@/hooks/use-sales-orders';
import { useRefreshClosing } from '@/hooks/use-store-closing';
import { useRefreshSupplierBills } from '@/hooks/use-supplier-bills';
import { useRefreshSupplierReturns } from '@/hooks/use-supplier-returns';
import { read } from '@/lib/kit/source-files';
import { closingKeys, MONEY_FIGURES, posKeys, reportKeys, searchKeys } from '@/lib/query-keys';

const client = new QueryClient();
h.client = client;

/** What has everything read again that a change touches, by what was changed. */
const AFTER = {
  payment: useRefreshMoney,
  bill: useRefreshInvoices,
  'credit note': useRefreshCreditNotes,
  'supplier bill': useRefreshSupplierBills,
  'till sale': useRefreshAfterSale,
  'store day': useRefreshClosing,
  'customer return': useRefreshCustomerReturns,
  'supplier return': useRefreshSupplierReturns,
  delivery: useRefreshDeliveryNotes,
  'sales order': useRefreshSalesOrders,
  'cash expense': useRefreshExpenses,
};
type Change = keyof typeof AFTER;

const MONEY: Record<string, QueryKey> = {
  'the money of the Accounting home': ['finance-overview', 'u1', 'A', 'town'],
  'what somebody owes': ['party-finance', 'CUSTOMER', 'c1'],
  'their statement': ['statement', 'CUSTOMER', 'c1', '2026-04-01', '2026-04-30', undefined],
  'the ageing of the books': ageingKeys.books('RECEIVABLE'),
  'the ageing by unpaid bills': [...ageingKeys.bills('town'), 'pages'],
  'profit and loss': ['profit-and-loss', '2026-04-01', '2026-04-30'],
  'the balance sheet': ['balance-sheet', '2026-04-01', '2026-04-30'],
  'the cash and bank accounts': cashBookKeys.accounts('2026-04-30'),
  'the entries of one of them': cashBookKeys.lines('cash', { from: '2026-04-30', to: '2026-04-30' }),
};
const TILL: Record<string, QueryKey> = { 'the sales of the till': [...posKeys.sales({ shopId: 'town' }), 'pages'], 'the store days': closingKeys.list('town'), 'the bills of a day': closingKeys.summary('town', '2026-04-30') };
const STOCK: Record<string, QueryKey> = { 'dead stock': [...reportKeys.deadStock({ shopId: 'town' }), 'pages'], 'what sells': reportKeys.fastMoving({ shopId: 'town' }) };
const SEARCH: Record<string, QueryKey> = { 'the search': searchKeys.of('bills', { search: 'sri', shopId: '' }) };

/** What still passes for new after the change, out of `answers`. */
function missed(change: Change, answers: Record<string, QueryKey>): string[] {
  client.clear();
  for (const queryKey of Object.values(answers)) client.setQueryData(queryKey, 'before');
  const refresh = AFTER[change]();
  refresh();
  return Object.entries(answers).filter(([, queryKey]) => !client.getQueryState(queryKey)?.isInvalidated).map(([name]) => `${change}: ${name}`);
}
const missedBy = (changes: readonly Change[], answers: Record<string, QueryKey>) => changes.flatMap((change) => missed(change, answers));

afterEach(() => client.clear());

describe('what is read again after a change', () => {
  it('is all the money, with the ageing and the reports from the books, when somebody owes more or less or goods were sold', () => {
    // Every one of them: also an order and a delivery, as shipping them puts the cost of the goods into the books.
    expect(missedBy(Object.keys(AFTER) as Change[], MONEY)).toEqual([]);
  });

  it('is the till and the store day, which count the bills, the money and the credit of the shop', () => {
    expect(missedBy(['payment', 'bill', 'credit note', 'till sale', 'store day', 'customer return'], TILL)).toEqual([]);
  });

  it('is the store day and the list, when something was paid in cash', () => {
    expect(missed('cash expense', { 'the store days': closingKeys.list('town'), 'the cash expenses': [...expenseKeys.list({ shop_id: 'town' }), 'pages'] })).toEqual([]);
  });

  it('is the stock reports, when goods have left or come back', () => {
    expect(missedBy(['till sale', 'delivery', 'sales order', 'customer return', 'supplier return'], STOCK)).toEqual([]);
  });

  it('is the search, also where a bill is made or money is handed back without a form of the kit', () => {
    expect(missedBy(['till sale', 'bill', 'customer return'], SEARCH)).toEqual([]);
    for (const file of ['use-step', 'use-edit-form', 'use-create-form']) expect([file, read(`src/hooks/${file}.ts`).includes('queryKey: searchKeys.all')]).toEqual([file, true]);
  });

  it('is no more than that: a payment leaves the stock reports alone', () => {
    expect(missed('payment', STOCK)).toHaveLength(Object.keys(STOCK).length);
  });

  it('leaves out no figure of money that the app reads', () => {
    const sources = ['use-finance-overview', 'use-finance-reports', 'use-party-money', 'use-cash-book'].map((name) => read(`src/hooks/${name}.ts`)).join('');
    const kinds = [...sources.matchAll(/(?:const queryKey = |\ball: )\['([^']+)'/g)].map(([, kind]) => kind);
    expect(kinds.sort()).toEqual(MONEY_FIGURES.map(([kind]) => kind as string).sort());
  });
});

describe('what a page reads', () => {
  it('rests while another page lies over it', () => {
    /** So many without their key: the search, which is called off behind, and what asks again every few seconds or minutes. Any other one could miss a save on the page that lies over it. */
    const withoutKey = { 'use-assistant': 2, 'use-cash-book': 0, 'use-cash-expenses': 0, 'use-finance-overview': 0, 'use-finance-reports': 0, 'use-global-search': 1, 'use-party-money': 0, 'use-pos': 0, 'use-reports': 0, 'use-store-closing': 0 };
    for (const [file, most] of Object.entries(withoutKey)) {
      const source = read(`src/hooks/${file}.ts`);
      const count = (pattern: RegExp) => [...source.matchAll(pattern)].length;
      // What never becomes old is not read again in any case, and when the financial year begins must not be forgotten.
      const reads = count(/\buse(?:Query|Queries)\(\{/g) - count(/\bstaleTime: Infinity\b/g) - count(/\['accounting-status'\]/g);
      expect([file, reads > 0, count(/\bsubscribed: useInFront\(/g), count(/\bsubscribed: useInFront\(\)/g)]).toEqual([file, true, reads, most]);
    }
  });
});
