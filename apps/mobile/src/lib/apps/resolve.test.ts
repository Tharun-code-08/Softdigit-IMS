import { describe, expect, it } from 'vitest';
import { linkOf, PHONE_APPS, phoneApp, type PhoneLink } from './manifest';
import { isClosedToAll, linkVisible, mayCreate, mayOpen, otherApps, redirectFrom, startApp, usableApps, type LinkContext } from './resolve';

const link = (extra: Partial<PhoneLink> = {}): PhoneLink => ({ id: 'x', label: 'X', icon: 'cube-outline', route: '/x' as never, ...extra });
const ctx = (extra: Partial<Parameters<typeof linkVisible>[1]> = {}) => ({ config: null, can: () => true, ...extra });

describe('App switcher on the phone (mobile 2.1)', () => {
  it('hides a link whose module the server says is not usable', () => {
    const config = { modules: { invoices: { usable: false }, customers: { usable: true } } };
    expect(linkVisible(link({ module: 'invoices' }), ctx({ config }))).toBe(false);
    expect(linkVisible(link({ module: 'customers' }), ctx({ config }))).toBe(true);
    // Before the config has loaded (or a module the server doesn't list), the API still guards the page.
    expect(linkVisible(link({ module: 'invoices' }), ctx())).toBe(true);
  });

  it('follows permissions and the phone switches', () => {
    expect(linkVisible(link({ permission: 'supplier:read' }), ctx({ can: (p) => p !== 'supplier:read' }))).toBe(false);
    expect(linkVisible(link({ phoneSwitch: 'pos' }), ctx({ phoneOff: ['pos'] }))).toBe(false);
    expect(linkVisible(link({ phoneSwitch: 'pos' }), ctx({ phoneOff: ['quotations'] }))).toBe(true);
    expect(linkVisible(link({ phoneSwitch: 'pos' }), ctx())).toBe(true);
  });

  it('shows a link that has something else to show', () => {
    const ageing = link({ module: 'accounting', permission: 'accounting:report', fallback: { module: 'reports', permission: 'report:view' } });
    const trial = { modules: { accounting: { usable: false }, reports: { usable: true } } };
    expect(linkVisible(ageing, ctx({ config: trial }))).toBe(true);
    expect(linkVisible(ageing, ctx({ config: trial, can: (p) => p !== 'report:view' }))).toBe(false);
    expect(linkVisible(ageing, ctx({ config: { modules: { accounting: { usable: false }, reports: { usable: false } } } }))).toBe(false);
  });

  it('opens a page of a link with any one of its rights, and not where its module or its switch is off', () => {
    const count = link({ module: 'warehouse', permission: 'shop:read', phoneSwitch: 'pos' });
    const may = (can: string[], extra: Partial<LinkContext> = {}) => mayOpen(count, ['shop:write', 'stock_count:write'], ctx({ can: (p) => can.includes(p), ...extra }));
    expect([may(['stock_count:write']), may(['shop:read']), may(['shop:write'], { config: { modules: { warehouse: { usable: false } } } }), may(['shop:write'], { phoneOff: ['pos'] })]).toEqual([true, false, false, false]);
  });

  it('has no till for a guest house, which sells from its canteen menu', () => {
    const pos = link({ id: 'pos' });
    expect(linkVisible(pos, ctx({ config: { businessTemplate: 'guest-house' } }))).toBe(false);
    expect(linkVisible(pos, ctx({ config: { businessTemplate: null } }))).toBe(true);
    expect(linkVisible(link({ id: 'customers' }), ctx({ config: { businessTemplate: 'guest-house' } }))).toBe(true);
  });

  it('offers the phone apps the server allows, in order, never Compliance or Admin', () => {
    expect(usableApps({ apps: [{ id: 'admin', usable: true }, { id: 'accounting', usable: true }, { id: 'inventory', usable: true }, { id: 'compliance', usable: true }] })).toEqual(['inventory', 'accounting']);
    expect(usableApps({ apps: [{ id: 'inventory', usable: false }, { id: 'accounting', usable: true }] })).toEqual(['accounting']);
    expect(usableApps(null)).toEqual(['inventory']);
    expect(usableApps({ apps: [] })).toEqual(['inventory']);
  });

  it('offers HR to who finds a page of it here', () => {
    const config = { apps: [{ id: 'inventory', usable: true }, { id: 'hr', usable: true }], modules: { employees: { usable: true } } };
    const person = (can: string[], phoneOff: string[] = []) => ({ visible: (l: PhoneLink) => linkVisible(l, { config, can: (p) => can.includes(p), phoneOff }) });
    expect(usableApps(config, person(['employee:read', 'employee:write']))).toEqual(['inventory', 'hr']);
    // Somebody who only reads staff records has the list of them, and somebody with pay alone has payroll.
    expect(usableApps(config, person(['employee:read', 'payroll:read']))).toEqual(['inventory', 'hr']);
    expect(usableApps(config, person(['payroll:read']))).toEqual(['inventory', 'hr']);
    expect(usableApps(config, person(['employee:write'], ['hr']))).toEqual(['inventory']);
    expect(usableApps({ ...config, apps: [{ id: 'hr', usable: false }, { id: 'inventory', usable: true }] }, person(['employee:write']))).toEqual(['inventory']);
  });

  it('offers the CRM beside them, to who may see leads and only from a server that does a step once', () => {
    const config = { apps: [{ id: 'inventory', usable: true }, { id: 'accounting', usable: true }, { id: 'crm', usable: true }, { id: 'hr', usable: false }], modules: { crm: { usable: true } }, serverCan: ['crm'] };
    const person = (can: string[], of: typeof config = config) => ({ visible: (l: PhoneLink) => linkVisible(l, { config: of, can: (p) => can.includes(p) }) });
    expect(usableApps(config, person(['crm_lead:read']))).toEqual(['inventory', 'accounting', 'crm']);
    // Approvals and settings are in every app: they do not open the CRM.
    expect(usableApps(config, person([]))).toEqual(['inventory', 'accounting']);
    expect(usableApps({ ...config, serverCan: ['edit-drafts'] }, person(['crm_lead:read']))).toEqual(['inventory', 'accounting']);
    // Switched off for the workspace: the app goes, and whoever used it last comes to another one.
    const off = { ...config, apps: config.apps.map((app) => (app.id === 'crm' ? { ...app, usable: false } : app)), modules: { crm: { usable: false } } };
    expect(usableApps(off, person(['crm_lead:read'], off))).toEqual(['inventory', 'accounting']);
    expect(redirectFrom('crm', usableApps(off, person(['crm_lead:read'], off)))).toBe('inventory');
  });

  it('gives somebody who works only for HR that and nothing else, whatever the server counts as usable', () => {
    const config = { apps: [{ id: 'inventory', usable: true }, { id: 'hr', usable: true }] };
    for (const answer of [config, null, { apps: [] }]) expect(usableApps(answer, { hrAlone: true })).toEqual(['hr']);
    expect(redirectFrom('inventory', ['hr'])).toBe('hr');
    expect(otherApps('hr', ['hr'])).toEqual([]);
    expect(startApp('inventory', ['hr'])).toBe('hr');
  });

  it('opens the app last used on this phone, else Inventory, else the only one', () => {
    expect(startApp('accounting', ['inventory', 'accounting'])).toBe('accounting');
    expect(startApp(null, ['inventory', 'accounting'])).toBe('inventory');
    expect(startApp(null, ['accounting'])).toBe('accounting');
    // Remembered, but no longer allowed.
    expect(startApp('accounting', ['inventory'])).toBe('inventory');
    expect(startApp('admin', ['inventory', 'accounting'])).toBe('inventory');
  });

  it('moves someone out of an app they cannot use', () => {
    expect(redirectFrom('inventory', ['accounting'])).toBe('accounting');
    expect(redirectFrom('accounting', ['inventory'])).toBe('inventory');
    expect(redirectFrom('accounting', ['inventory', 'accounting'])).toBeNull();
  });

  it('shows the switcher only when there is another app', () => {
    expect(otherApps('inventory', ['inventory', 'accounting'])).toEqual(['accounting']);
    expect(otherApps('inventory', ['inventory'])).toEqual([]);
    // No settings yet, and none saved: nobody is left in HR or Accounting without a way out.
    expect(otherApps('hr', usableApps(null))).toEqual(['inventory']);
    expect(otherApps('inventory', usableApps(null))).toEqual([]);
  });

  it('keeps customer bills in Accounting only, as on the website', () => {
    // Customer bills and credit notes live in Accounting; the till (module invoices too) sells from Inventory, as on the website.
    const ids = (app: 'inventory' | 'accounting') => PHONE_APPS.find((a) => a.id === app)!.sections.flatMap((s) => s.links.map((l) => l.id));
    expect(ids('inventory')).not.toContain('invoices');
    expect(ids('inventory')).not.toContain('credit-notes');
    expect(ids('accounting')).toEqual(expect.arrayContaining(['invoices', 'credit-notes']));
    expect(ids('inventory')).toContain('pos');
  });

  it('has every list of documents on one tab, in the groups of the website', () => {
    const groups = phoneApp('inventory').sections.filter(({ tab }) => tab === 'documents').map(({ title, links }) => [title, links.map(({ id }) => id)]);
    expect(groups).toEqual([
      ['Selling', ['sales-orders', 'quotations', 'delivery-notes', 'returns', 'eway-bills']],
      ['Buying', ['purchase-orders', 'material-requests', 'supplier-quotes', 'supplier-returns']],
      ['Stock', ['goods-receipts', 'goods-issues', 'stock-transfers', 'stock-count', 'damaged-stock']],
    ]);
    // Nobody else has that tab, so there they would be on none.
    expect(PHONE_APPS.filter(({ id }) => id !== 'inventory').flatMap(({ sections }) => sections.filter(({ tab }) => tab !== undefined))).toEqual([]);
  });

  it('finds a link by its id, whatever app it is in', () => {
    expect([linkOf('invoices')?.label, linkOf('products')?.label, linkOf('nothing')]).toEqual(['Customer bills', 'Products', undefined]);
  });

  it('shows what is low to whoever may see stock, unless reports are off for the company or not in its plan', () => {
    const lowStock = linkOf('low-stock')!;
    const seen = (rights: string[], reports?: { usable: boolean; blockedBy?: string | null }) => linkVisible(lowStock, ctx({ config: { modules: reports ? { reports } : {} }, can: (p) => rights.includes(p) }));
    expect(seen(['report:view'], { usable: true })).toBe(true);
    // The settings call reports closed for somebody without the right to see them, and the server still shows them this list.
    expect(seen(['stock:read'], { usable: false, blockedBy: 'permission' })).toBe(true);
    expect([seen(['stock:read'], { usable: false, blockedBy: 'config' }), seen(['report:view', 'stock:read'], { usable: false, blockedBy: 'plan' })]).toEqual([false, false]);
    expect([seen(['stock:read']), seen(['product:read'])]).toEqual([true, false]);
    // No other link is opened in this way.
    expect(linkVisible(link({ module: 'reports', fallback: { module: 'reports', permission: 'stock:read' } }), ctx({ config: { modules: { reports: { usable: false, blockedBy: 'permission' } } } }))).toBe(false);
  });

  it('knows a module that is closed to everybody from one that is closed to this person', () => {
    const closed = ['config', 'plan', 'role', 'permission', null, undefined].map((blockedBy) => isClosedToAll({ usable: false, blockedBy }));
    expect([...closed, isClosedToAll({ usable: true, blockedBy: null })]).toEqual([true, true, false, false, true, true, false]);
  });

  it('lets somebody make what one of its rights allows, and nothing where there is nothing to make', () => {
    const bill = link({ module: 'invoices', permission: 'shop:read', create: { label: 'New bill', route: '/invoices/new' as never, rights: ['shop:write', 'billing:write'] } });
    const may = (...rights: string[]) => mayCreate(bill, ctx({ can: (p) => rights.includes(p) }));
    expect([may('shop:write'), may('billing:write'), may('shop:read'), may()]).toEqual([true, true, false, false]);
    expect(mayCreate(bill, ctx({ config: { modules: { invoices: { usable: false } } } }))).toBe(false);
    expect(mayCreate(link({ permission: 'shop:read' }), ctx())).toBe(false);
  });

  it('shows cash expenses to whoever may save one, and only with a server that knows them', () => {
    const expenses = linkOf('cash-expenses')!;
    const now = (rights: string[], accounting?: { usable: boolean; blockedBy?: string | null }, serverCan: string[] = ['cash-expense']) => ctx({ config: { modules: accounting ? { accounting } : {}, serverCan }, can: (p) => rights.includes(p) });
    const both = (context: LinkContext) => [linkVisible(expenses, context), mayCreate(expenses, context)];
    // The settings call accounting closed for somebody without the right to read the books.
    const unread = { usable: false, blockedBy: 'permission' };
    expect([both(now(['shop:write'], unread)), both(now(['billing:write'], unread)), both(now(['billing:write'], { usable: true }))]).toEqual([[true, true], [true, true], [true, true]]);
    expect(both(now(['shop:read', 'accounting:read'], { usable: true }))).toEqual([false, false]);
    for (const blockedBy of ['config', 'plan']) expect(both(now(['shop:write'], { usable: false, blockedBy }))).toEqual([false, false]);
    expect([both(now(['shop:write'], { usable: true }, [])), both(ctx({ config: null }))]).toEqual([[false, false], [false, false]]);
    // The accounts to choose from come with the supplier bills: without those the list stays, and nothing new can be made.
    const bills = (blockedBy: string) => both(ctx({ config: { modules: { 'supplier-bills': { usable: false, blockedBy } }, serverCan: ['cash-expense'] } }));
    expect([bills('config'), bills('permission')]).toEqual([[true, false], [true, true]]);
  });

  it('gives every link a unique id within its app', () => {
    for (const app of PHONE_APPS) {
      const ids = app.sections.filter((s) => s.id !== 'workspace').flatMap((s) => s.links.map((l) => l.id));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});
