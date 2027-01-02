import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { filesIn, pages, read } from '@/lib/kit/source-files';
import { ROUTE_RULES } from '@/lib/route-gates';
import { isOpenAlready, JOB_LINKS, jobsFor, jobsInFront, MAIN_JOBS, type Job, type JobApp } from './jobs';
import { linkOf, section, type PhoneLink } from './manifest';
import { mayCreate, type AppsConfig } from './resolve';

const APPS: readonly JobApp[] = ['inventory', 'accounting'];
type Person = { can?: (permission: string) => boolean; config?: AppsConfig; phoneOff?: string[]; listsUnpaid?: boolean };
/** A server of today, and everything switched on. */
const NEWEST: AppsConfig = { serverCan: ['cash-expense'] };
const jobsOf = (app: JobApp, { can = () => true, config = NEWEST, phoneOff = [], listsUnpaid = true }: Person = {}): Job[] =>
  jobsFor(app, { mayMake: (link: PhoneLink) => mayCreate(link, { config, can, phoneOff }), listsUnpaid });
const labels = (jobs: readonly Job[]): string[] => jobs.map(({ label }) => label);
const routeOf = (jobs: readonly Job[], id: string): string | undefined => {
  const job = jobs.find((one) => one.id === id);
  return job && String(job.route);
};

const EVERY_JOB: Record<JobApp, string[]> = {
  inventory: [
    'New sale', 'Receive goods', 'Issue goods', 'Move stock', 'Stock count', 'Add product', 'Purchase order', 'Sales order', 'Price quote', 'Material request', 'Report damage', 'Customer return',
    'Return to supplier', 'New customer', 'New supplier',
  ],
  accounting: ['New bill', 'Receive payment', 'Supplier bill', 'Pay a supplier', 'Cash expense', 'New customer', 'New supplier'],
};

const PAGES = path.resolve(__dirname, '../../../app/(app)');
const hasPage = (route: string): boolean => {
  const name = route.split('?')[0].slice(1);
  return ['', '(tabs)/'].some((folder) => existsSync(path.join(PAGES, folder, `${name}.tsx`)) || existsSync(path.join(PAGES, folder, name, 'index.tsx')));
};

describe('what can be made new', () => {
  it('stands in one order, for somebody who may do everything', () => {
    for (const app of APPS) {
      expect(labels(jobsOf(app))).toEqual(EVERY_JOB[app]);
      // A name that is not in the page list would be left out without a word.
      expect(jobsOf(app)).toHaveLength(JOB_LINKS[app].length);
    }
    // The assistant names these as buttons of Home.
    expect(labels(jobsOf('inventory')).slice(0, MAIN_JOBS)).toEqual(['New sale', 'Receive goods', 'Issue goods', 'Move stock', 'Stock count', 'Add product']);
  });

  it('opens a page that is there, behind the gate that hides the job too', () => {
    const problems: string[] = [];
    for (const app of APPS) {
      for (const { id, route } of [...jobsOf(app), ...jobsOf(app, { listsUnpaid: false })]) {
        if (!hasPage(String(route))) problems.push(`${id}: no page at ${String(route)}`);
        const name = String(route).split(/[/?]/)[1] ?? '';
        // Each of these pages has the two sides of money in it, and says itself which one is closed.
        if (name === 'pick-bill' || name === 'accounting') continue;
        const { module, phoneSwitch } = linkOf(id) ?? {};
        const rule = ROUTE_RULES[name];
        if (module !== rule?.module || phoneSwitch !== rule?.phoneSwitch) problems.push(`${id}: ${module}, ${phoneSwitch} on the link, ${rule?.module}, ${rule?.phoneSwitch} on the page`);
      }
    }
    expect(problems).toEqual([]);
    expect(read('app/(app)/pick-bill.tsx')).toContain('useCanMake(LINKS[side])');
    // Two taps on a bill open its payment once.
    expect(read('app/(app)/pick-bill.tsx')).toMatch(/router\.navigate\(`\/record-payment\?/);
  });

  it('has nothing of Accounting in Inventory', () => {
    const money = ['invoices', 'payments', 'supplier-bills', 'supplier-payments', 'accounting'];
    // The till sells from Inventory, as on the website, although it makes bills.
    expect(JOB_LINKS.inventory.filter((id) => id !== 'pos' && money.includes(linkOf(id)?.module ?? ''))).toEqual([]);
    expect(section('inventory', 'sales')?.links.map(({ id }) => id)).toContain('pos');
    expect(section('accounting', 'receivables')?.links.map(({ id }) => id)).toContain('store-closing');
  });

  it('goes with the module, the switch for phones and the till of a guest house', () => {
    const without = (...gone: string[]) => EVERY_JOB.inventory.filter((label) => !gone.includes(label));
    expect(labels(jobsOf('inventory', { config: { modules: { 'purchase-orders': { usable: false } } } }))).toEqual(without('Purchase order', 'Material request'));
    expect(labels(jobsOf('inventory', { phoneOff: ['pos', 'quotations', 'supplier-returns'] }))).toEqual(without('New sale', 'Price quote', 'Return to supplier'));
    expect(labels(jobsOf('inventory', { config: { businessTemplate: 'guest-house' } }))).toEqual(without('New sale'));
  });

  it('asks for the right to make it, and not for that to see the list', () => {
    const can = (permission: string) => ['stock:read', 'material_request:read', 'shop:read', 'goods_receipt:read'].includes(permission);
    expect(jobsOf('inventory', { can })).toEqual([]);
    expect(labels(jobsOf('inventory', { can: (permission) => permission === 'material_request:write' }))).toEqual(['Material request']);
  });

  it('has a cash expense on the Home of Accounting, also for somebody who may not read the books, and not with an older server', () => {
    expect(labels(jobsOf('accounting')).slice(0, MAIN_JOBS)).toContain('Cash expense');
    const unread = { ...NEWEST, modules: { accounting: { usable: false, blockedBy: 'permission' } } };
    expect(labels(jobsOf('accounting', { config: unread }))).toEqual(EVERY_JOB.accounting);
    expect(labels(jobsOf('accounting', { config: { modules: {} } }))).toEqual(EVERY_JOB.accounting.filter((label) => label !== 'Cash expense'));
  });

  it('opens the list of the bills where the server cannot list what is unpaid', () => {
    const newer = jobsOf('accounting');
    const older = jobsOf('accounting', { listsUnpaid: false });
    expect([routeOf(newer, 'payments'), routeOf(newer, 'supplier-payments')]).toEqual(['/pick-bill?side=customer', '/pick-bill?side=supplier']);
    expect([routeOf(older, 'payments'), routeOf(older, 'supplier-payments')]).toEqual(['/accounting/bills?side=customer', '/accounting/bills?side=supplier']);
    expect(labels(older)).toEqual(labels(newer));
  });
});

describe('the job of the page in front', () => {
  const first = (app: JobApp, page: string, side?: string, person?: Person) => jobsInFront(jobsOf(app, person), page, side)[0]?.label;

  it('stands first, and nothing else changes its place', () => {
    expect(first('inventory', '/products')).toBe('Add product');
    expect(labels(jobsInFront(jobsOf('inventory'), '/products/p1')).slice(1)).toEqual(EVERY_JOB.inventory.filter((label) => label !== 'Add product'));
    for (const page of ['/', '/documents', '/more', '/products-of-old']) expect(labels(jobsInFront(jobsOf('inventory'), page))).toEqual(EVERY_JOB.inventory);
  });

  it('is that of the side of the bills that is open', () => {
    expect([first('accounting', '/accounting/bills'), first('accounting', '/accounting/bills', 'customer'), first('accounting', '/accounting/bills', 'supplier')]).toEqual(['New bill', 'New bill', 'Supplier bill']);
    // Without customer bills the tab shows those of the suppliers.
    expect(first('accounting', '/accounting/bills', undefined, { config: { modules: { invoices: { usable: false } } } })).toBe('Supplier bill');
  });
});

describe('a job whose page is open already', () => {
  const route = (path: string) => path as Job['route'];
  it('is not opened a second time over what is typed there', () => {
    expect([isOpenAlready(route('/products/new'), '/products/new'), isOpenAlready(route('/products/new'), '/products')]).toEqual([true, false]);
  });

  it('is another one on the other side of the bills', () => {
    const pay = route('/accounting/bills?side=supplier');
    expect([isOpenAlready(pay, '/accounting/bills'), isOpenAlready(pay, '/accounting/bills', 'customer'), isOpenAlready(pay, '/accounting/bills', 'supplier')]).toEqual([false, false, true]);
  });
});

/** The rights that a role comes with, read from the server. */
const SEED = readFileSync(path.resolve(__dirname, '../../../../api/prisma/seed.ts'), 'utf8');
function rightsOf(name: string): string[] {
  const list = new RegExp(`const ${name}(?:: string\\[\\])? = \\[([^\\]]*)\\]`).exec(SEED)?.[1];
  const word = new RegExp(`const ${name} = '([^']+)'`).exec(SEED)?.[1];
  if (word) return [word];
  if (list === undefined) throw new Error(`seed.ts has no ${name}`);
  return [...list.replace(/\/\/.*/g, '').matchAll(/'([^']+)'|([A-Z][A-Z_]+)/g)].flatMap(([, right, other]) => (right ? [right] : rightsOf(other)));
}

describe('who gets what', () => {
  const ROLES: [string, Record<JobApp, string[]>][] = [
    ['PURCHASE_MANAGER_PERMISSIONS', { inventory: ['Purchase order', 'New supplier'], accounting: ['New supplier'] }],
    ['WAREHOUSE_STAFF_PERMISSIONS', { inventory: ['Receive goods', 'Issue goods', 'Move stock', 'Stock count', 'Material request', 'Report damage'], accounting: [] }],
    ['SUPERVISOR_PERMISSIONS', { inventory: ['Receive goods', 'Issue goods', 'Move stock', 'Stock count', 'Purchase order', 'Material request', 'Report damage'], accounting: [] }],
    ['SALES_PERMISSIONS', { inventory: ['Issue goods'], accounting: [] }],
    ['ACCOUNTANT_PERMISSIONS', { inventory: [], accounting: ['New bill', 'Receive payment', 'Supplier bill', 'Pay a supplier', 'Cash expense'] }],
    ['EMPLOYEE_PERMISSIONS', { inventory: [], accounting: [] }],
    ['VIEWER_PERMISSIONS', { inventory: [], accounting: [] }],
  ];

  it.each(ROLES)('%s: these jobs and no others', (name, expected) => {
    const rights = rightsOf(name);
    expect(rights).toContain('company:read');
    for (const app of APPS) expect([app, labels(jobsOf(app, { can: (permission) => rights.includes(permission) }))]).toEqual([app, expected[app]]);
  });

  it('an inventory manager, who has no right of the books, still makes everything', () => {
    for (const app of APPS) expect(labels(jobsOf(app, { can: (permission) => permission !== 'billing:write' }))).toEqual(EVERY_JOB[app]);
  });
});

describe('the pages', () => {
  it('ask for the "New" of a list where the "+" does', () => {
    const lists = [...pages().filter((file) => file.endsWith('/index.tsx') && !/\/(?:hr|crm|people)\//.test(file)), 'src/components/InvoiceList.tsx'];
    const withNew = lists.filter((file) => /\badd=\{(?!null\})/.test(read(file)));
    expect(withNew.length).toBeGreaterThan(10);
    expect(withNew.filter((file) => !/\buseCanMake\('/.test(read(file)))).toEqual([]);
  });

  it('take the look of their tabs from one place', () => {
    const layouts = filesIn('app').filter((file) => file.endsWith('_layout.tsx') && /<Tabs\b/.test(read(file)));
    expect(layouts).toHaveLength(3);
    for (const file of layouts) expect([file, read(file).includes('screenOptions={tabBarOptions}'), /tabBarStyle|tabBarButton/.test(read(file))]).toEqual([file, true, false]);
  });

  it('never give a tab both an address and a button of its own: the router refuses that, and the bar is gone', () => {
    const withButton = [...filesIn('app'), ...filesIn('src')].filter((file) => /\btabBarButton\b/.test(read(file)));
    expect(withButton).toEqual(['src/components/TabBar.tsx']);
    const options = /const plusOf = [\s\S]*?\n\}\);/.exec(read(withButton[0]))?.[0] ?? '';
    expect([options.includes('tabBarButton'), /\bhref\b/.test(options)]).toEqual([true, false]);
    const places = filesIn('app').flatMap((file) => read(file).split('\n')).filter((line) => line.includes('plusTab('));
    expect([places.length, places.filter((line) => /hiddenUnless|\.\.\.|href/.test(line))]).toEqual([2, []]);
  });
});
