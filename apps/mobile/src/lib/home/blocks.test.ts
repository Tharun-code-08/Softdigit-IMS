import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_APPS } from '@/lib/apps/manifest';
import { linkVisible, type AppsConfig } from '@/lib/apps/resolve';
import { read } from '@/lib/kit/source-files';
import { allOf, billsText, homePlan, isOf, outOfStockText, outText, stockRows, stockWaits, summaryQuery, todayRows, toPeriod, waitingOf, type HomePlan, type StockCounts } from './blocks';

/** The rights that a role comes with, read from the server, with the narrow ones that go along with the wider. */
const SEED = readFileSync(path.resolve(__dirname, '../../../../api/prisma/seed.ts'), 'utf8');
function listOf(name: string): string[] {
  const list = new RegExp(`const ${name}(?:: string\\[\\])? = \\[([^\\]]*)\\]`).exec(SEED)?.[1];
  const word = new RegExp(`const ${name} = '([^']+)'`).exec(SEED)?.[1];
  if (word) return [word];
  if (list === undefined) throw new Error(`seed.ts has no ${name}`);
  return [...list.replace(/\/\/.*/g, '').matchAll(/'([^']+)'|([A-Z][A-Z_]+)/g)].flatMap(([, right, other]) => (right ? [right] : listOf(other)));
}
function rightsOf(name: string): Set<string> {
  const rights = new Set(listOf(name));
  if (rights.has('shop:read')) rights.add('store:read').add('material_request:read');
  if (rights.has('shop:read') && rights.has('report:view')) rights.add('stock:read');
  return rights;
}

const NEWEST = ['orders-to-receive', 'till-sales'];
type Person = { has: (right: string) => boolean; modules?: NonNullable<AppsConfig>['modules']; serverCan?: string[]; businessTemplate?: string; phoneOff?: string[] };
function planOf({ has, modules, serverCan = NEWEST, businessTemplate, phoneOff }: Person): HomePlan {
  const config: AppsConfig = { modules, serverCan, businessTemplate };
  const sees = (id: string) => PHONE_APPS.some(({ sections }) => sections.some(({ links }) => links.some((link) => link.id === id && linkVisible(link, { config, can: has, phoneOff }))));
  return homePlan({ can: has, sees, serverCan: (name) => serverCan.includes(name), modules });
}
const role = (name: string, more: Partial<Person> = {}) => {
  const rights = rightsOf(name);
  // For a role that is neither owner nor admin the settings call the website’s page of these figures closed.
  return planOf({ has: (right) => rights.has(right), modules: { dashboard: { usable: false, blockedBy: 'role' }, reports: rights.has('report:view') ? { usable: true } : { usable: false, blockedBy: 'permission' } }, ...more });
};
/** How often the server is asked for the figures at the start. */
const asked = (plan: HomePlan) => [plan.summary, plan.lowStock === 'own', plan.toReceive === 'own', plan.till].filter(Boolean).length;

const ALL: HomePlan = { summary: true, sales: true, purchases: true, lowStock: 'summary', toReceive: 'summary', drafts: 'summary', openOrders: 'summary', till: true };
const NOTHING: HomePlan = { summary: false, sales: false, purchases: false, lowStock: null, toReceive: null, drafts: null, openOrders: null, till: false };

describe('who sees what on the Home of Inventory', () => {
  it('the owner and an inventory manager: all of it, in one answer and the one about the till', () => {
    const owner = planOf({ has: () => true });
    expect([owner, asked(owner)]).toEqual([ALL, 2]);
  });

  it.each([
    ['PURCHASE_MANAGER_PERMISSIONS', { ...ALL, openOrders: 'summary', till: false }],
    ['WAREHOUSE_STAFF_PERMISSIONS', { ...ALL, till: false }],
    ['ACCOUNTANT_PERMISSIONS', { ...ALL, till: false }],
    ['VIEWER_PERMISSIONS', { ...ALL, till: false }],
    // May see neither orders nor receipts.
    ['SALES_PERMISSIONS', { ...ALL, purchases: false, toReceive: null, drafts: null, till: false }],
    ['EMPLOYEE_PERMISSIONS', NOTHING],
    // Sees stock and no money, and the till of a guest house is on the website.
    ['SUPERVISOR_PERMISSIONS', { ...NOTHING, lowStock: 'own', toReceive: 'own', drafts: 'none' }],
  ] as [string, HomePlan][])('%s', (name, expected) => {
    const plan = role(name);
    expect(plan).toEqual(expected);
    expect(asked(plan)).toBeLessThanOrEqual(2);
  });

  it('whoever sees neither reports nor stock gets no figure, and nothing is asked for', () => {
    expect([planOf({ has: () => false }), asked(planOf({ has: () => false }))]).toEqual([NOTHING, 0]);
  });

  it('a module that is off takes its rows away', () => {
    const off = (name: string, blockedBy = 'config') => planOf({ has: () => true, modules: { [name]: { usable: false, blockedBy } } });
    expect(off('invoices')).toMatchObject({ sales: false, till: false, purchases: true });
    expect(off('purchase-orders')).toMatchObject({ purchases: false, toReceive: null, sales: true });
    expect(off('goods-receipts').drafts).toBeNull();
    expect(off('sales').openOrders).toBeNull();
    // Closed only to this person: the server still sends the sales to whoever may see reports.
    expect(off('invoices', 'permission').sales).toBe(true);
  });

  it('asks for each number alone where the company has switched the one answer off', () => {
    expect(planOf({ has: () => true, modules: { dashboard: { usable: false, blockedBy: 'config' } } })).toMatchObject({ summary: false, sales: false, purchases: false, lowStock: 'own', toReceive: 'own', drafts: 'none' });
  });

  it('has no till for a guest house, and none where it is switched off for phones', () => {
    expect([planOf({ has: () => true, businessTemplate: 'guest-house' }).till, planOf({ has: () => true, phoneOff: ['pos'] }).till]).toEqual([false, false]);
  });

  it('asks an older server for nothing that it does not know', () => {
    expect(role('SUPERVISOR_PERMISSIONS', { serverCan: [] }).toReceive).toBeNull();
    expect(role('VIEWER_PERMISSIONS', { serverCan: [] }).toReceive).toBe('summary');
  });
});

const period = { from: '2027-01-02', to: '2027-01-02', sales: 48250, bills: 37, returned: 320, purchases: 12000.5, orders: 1 };

describe('today', () => {
  it('is asked for by the day of the company, as the server would take a day of its own', () => {
    expect([summaryQuery('s1', { from: '2027-01-01', to: '2027-01-02' }), summaryQuery('', period)]).toEqual([{ shop_id: 's1', date_from: '2027-01-01', date_to: '2027-01-02' }, { date_from: '2027-01-02', date_to: '2027-01-02' }]);
    const source = read('src/hooks/use-dashboard.ts');
    expect([source.includes('const day = companyToday()'), source.includes('summaryQuery(shopId, { from: day, to: day })')]).toEqual([true, true]);
  });

  it('is read from the answer, and is not there from an older server', () => {
    const answer = { from: '2027-01-02', to: '2027-01-02', salesTotal: '48250', salesCount: 37, salesReturns: 320, purchasesTotal: 12000.5, purchasesCount: 1 };
    expect(toPeriod(answer)).toEqual(period);
    expect([toPeriod(undefined), toPeriod({} as never)]).toEqual([null, null]);
  });

  it('is not yesterday, and no longer time either', () => {
    expect([isOf(period, '2027-01-02'), isOf(period, '2027-01-03'), isOf({ ...period, from: '2027-01-01' }, '2027-01-02'), isOf(null, '2027-01-02')]).toEqual([true, false, false, false]);
  });

  it('says what was sold and ordered, each to who may see it', () => {
    const rows = todayRows(ALL, period, { currency: 'INR', route: '/reports/sales' });
    expect(rows.map(({ title, figure, about, route }) => [title, figure, about, route])).toEqual([
      ['Sales', '₹48,250.00', '37 bills, ₹320.00 returned', '/reports/sales'],
      ['Purchases', '₹12,000.50', '1 purchase order', '/reports/sales'],
    ]);
    expect(todayRows({ sales: true, purchases: false }, period, { currency: 'USD', route: null }).map(({ figure, route }) => [figure, route])).toEqual([['USD 48,250.00', null]]);
    expect(billsText({ bills: 1, returned: 0 }, null)).toBe('1 bill');
  });
});

const counts: StockCounts = { lowStock: 7, lowStockAbout: '2 of them out of stock', toReceive: 3, drafts: 1, openOrders: 2 };
const shown = (plan: HomePlan, given: StockCounts, shopId = '') => stockRows(plan, given, { shopId, seesLowStock: true });

describe('the stock', () => {
  it('has each number with the list that counts the same, in the shop that the number is of', () => {
    expect(shown(ALL, counts, 's1').map(({ title, figure, route }) => [title, figure, route])).toEqual([
      ['Low stock', '7', '/low-stock?shop=s1'],
      ['Orders to receive', '3', '/purchase-orders?status=TO_RECEIVE&shop=s1'],
      ['Draft receipts', '1', '/goods-receipts?status=DRAFT&shop=s1'],
      ['Open sales orders', '2', '/sales-orders?status=CONFIRMED&shop=s1'],
    ]);
    expect(shown(ALL, counts).map(({ route }) => route)).toEqual(['/low-stock', '/purchase-orders?status=TO_RECEIVE', '/goods-receipts?status=DRAFT', '/sales-orders?status=CONFIRMED']);
    // A list that reads no shop from its address would show those of every shop.
    for (const file of ['low-stock', 'purchase-orders/index', 'goods-receipts/index', 'sales-orders/index']) expect([file, read(`app/(app)/${file}.tsx`).includes('useListShop(true, asked.shop)')]).toEqual([file, true]);
    expect(read('src/components/InvoiceList.tsx')).toContain('useListShop(true, askedShop)');
  });

  it('opens the products without a number where there is no page for what is low: that list counts in another way', () => {
    const [low] = stockRows(ALL, counts, { shopId: 's1', seesLowStock: false });
    expect([low.title, low.figure, low.about, low.route]).toEqual(['Low stock', undefined, 'See which ones in Products', '/products?show=low_stock']);
    expect(stockRows(ALL, { ...counts, lowStock: 0 }, { shopId: 's1', seesLowStock: false }).map(({ title }) => title)).not.toContain('Low stock');
  });

  it('leaves out what is zero and what is on its way, and never shows a 0 for what could not be read', () => {
    expect(shown(ALL, { lowStock: 0, toReceive: undefined, drafts: null, openOrders: 0 })).toEqual([expect.objectContaining({ title: 'Draft receipts', about: 'How many could not be read' })]);
    expect(shown(ALL, { lowStock: null, toReceive: 0, drafts: 0, openOrders: 0 })[0]).not.toHaveProperty('figure');
  });

  it('shows the way to the draft receipts where nobody counts them', () => {
    const plan: HomePlan = { ...NOTHING, drafts: 'none' };
    expect(shown(plan, { lowStock: undefined, toReceive: undefined, drafts: undefined, openOrders: undefined }).map(({ title, figure }) => [title, figure])).toEqual([['Draft receipts', undefined]]);
    // And nobody says then that nothing waits.
    expect(stockWaits(plan, { lowStock: 0, toReceive: 0, drafts: 0, openOrders: 0 })).toBe('unknown');
  });

  it('says how many are out, and no more than it knows', () => {
    const of = (...stock: (number | string | undefined)[]) => stock.map((currentStock) => ({ currentStock }));
    expect([outOfStockText(7, of(-1, '0', 2, 3, 4, 5, 6)), outOfStockText(30, of(0, 0, 0)), outOfStockText(2, of(0, 0)), outOfStockText(2, of(1, 2)), outOfStockText(1, of(undefined))]).toEqual([
      '2 of them out of stock', 'At least 3 of them out of stock', '2 of them out of stock', undefined, undefined,
    ]);
    expect([outText(0), outText(4)]).toEqual([undefined, '4 of them out of stock']);
  });

  it('has nothing of what belongs to Accounting', () => {
    const rows = [...shown(ALL, counts), ...todayRows(ALL, period, { currency: null, route: '/reports/sales' })];
    expect(rows.filter(({ title, route }) => /owe|cash|profit|bank/i.test(title) || /accounting|finance|cash/.test(route ?? ''))).toEqual([]);
  });
});

describe('that nothing waits', () => {
  it('is said only when all of it is known', () => {
    expect([waitingOf(0), waitingOf(2), waitingOf(null), waitingOf(undefined)]).toEqual(['none', 'some', 'unknown', 'unknown']);
    expect([allOf([]), allOf(['none', 'none']), allOf(['none', 'unknown']), allOf(['unknown', 'some'])]).toEqual(['none', 'none', 'unknown', 'some']);
  });

  it('goes by what this person is asked about, and by nothing else', () => {
    const none: StockCounts = { lowStock: 0, toReceive: 0, drafts: 0, openOrders: 0 };
    expect([stockWaits(ALL, none), stockWaits(ALL, { ...none, drafts: undefined }), stockWaits(ALL, { ...none, drafts: 1 }), stockWaits(NOTHING, { ...none, drafts: 5 })]).toEqual(['none', 'unknown', 'some', 'none']);
  });
});
