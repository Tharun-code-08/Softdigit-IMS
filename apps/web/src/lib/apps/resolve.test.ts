import { describe, expect, it } from 'vitest';
import type { MeConfig } from '@/api/me-config';
import type { AuthUser } from '@/store/authStore';
import { MODULE_ALSO_IN, MODULE_APP, MODULE_BY_SEGMENT_VALUES } from '@/lib/module-routes';
import { documentPath } from './document-links';
import { APP_MANIFEST, SHARED_PATHS } from './manifest';
import { appForPath, homeAppFor, linkState, resolveActiveApp, visibleApps } from './resolve';

const user = (role: string, permissions: string[] = []) => ({ id: 'u', role, permissions }) as unknown as AuthUser;
const owner = user('OWNER');

/** A /me/config where only the modules given are usable; the rest are off by config unless `plan` lists them. */
function config(usable: string[], plan: string[] = [], apps?: MeConfig['apps']): MeConfig {
  const keys = new Set([...Object.keys(MODULE_APP), ...MODULE_BY_SEGMENT_VALUES, ...usable, ...plan]);
  const modules: MeConfig['modules'] = {};
  for (const key of keys) {
    modules[key] = {
      usable: usable.includes(key),
      blockedBy: usable.includes(key) ? null : plan.includes(key) ? 'plan' : 'config',
      label: key,
      config: { mandatoryFields: [], hiddenFields: [] },
    };
  }
  return { version: 1, modules, sidebar: [], preferences: {}, ...(apps ? { apps } : {}) };
}

const allLinks = APP_MANIFEST.flatMap((app) => app.sections.flatMap((section) => section.links.map((link) => ({ app: app.id, section: section.id, link }))));
const paths = (apps: ReturnType<typeof visibleApps>, id: string) => apps.find((a) => a.id === id)?.sections.flatMap((s) => s.links.map((l) => l.path)) ?? [];

/** Pages deliberately gated by a module of another app (the module their API requires). */
const CROSS_APP_PAGES = new Set(['/pos', '/statements', '/landed-costs']);

describe('app manifest', () => {
  it('has unique link ids and only known modules', () => {
    const ids = allLinks.map((l) => l.link.id);
    expect(new Set(ids).size).toBe(ids.length);
    const known = new Set([...MODULE_BY_SEGMENT_VALUES, ...Object.keys(MODULE_APP)]);
    for (const { link } of allLinks) if (link.module) expect({ id: link.id, known: known.has(link.module) }).toEqual({ id: link.id, known: true });
  });

  it("puts each page in its module's app, or one the module also shows in", () => {
    for (const { app, link } of allLinks) {
      if (!link.module || CROSS_APP_PAGES.has(link.path)) continue;
      const home = MODULE_APP[link.module] ?? 'inventory';
      const allowed = [home, ...(MODULE_ALSO_IN[link.module] ?? [])];
      expect({ id: link.id, ok: allowed.includes(app) }).toEqual({ id: link.id, ok: true });
    }
  });

  it('resolves every page to its own app, and shared pages to none', () => {
    // One app per page: no address is listed twice, and no listed page is a shared one.
    const listed = allLinks.map((l) => l.link.path);
    expect(new Set(listed).size).toBe(listed.length);
    for (const { app, link } of allLinks) expect({ path: link.path, ...appForPath(link.path) }).toEqual({ path: link.path, app, link, shared: false });
    for (const path of SHARED_PATHS) expect(appForPath(`${path}/abc`)).toEqual({ app: null, link: null, shared: true });
    // Detail and "new" routes follow their list page; the longest prefix wins.
    expect(appForPath('/accounting/journals/abc').app).toBe('accounting');
    expect(appForPath('/compliance/gst/registers').link?.id).toBe('gst-registers');
    expect(appForPath('/compliance/gst/gstr-2b').link?.id).toBe('gstr2b');
    expect(appForPath('/compliance/gst/bills-of-entry').link?.id).toBe('bills-of-entry');
    expect(appForPath('/compliance/gst/parties').link?.id).toBe('party-gstins');
    expect(appForPath('/compliance/gst/portal-usage').link?.id).toBe('gst-portal-usage');
    expect(appForPath('/compliance/gst').app).toBe('compliance');
    expect(appForPath('/sales/123').app).toBe('inventory');
    expect(appForPath('/settings/usage').link?.id).toBe('usage');
    expect(appForPath('/invoices/new').app).toBe('accounting');
    expect(appForPath('/somewhere-else')).toEqual({ app: null, link: null, shared: false });
  });

  it('keeps billing documents and store closing out of Inventory (they live in Accounting)', () => {
    const inventory = allLinks.filter((l) => l.app === 'inventory').map((l) => l.link.path);
    for (const path of ['/invoices', '/credit-notes', '/payments', '/supplier-bills', '/supplier-payments', '/store-closing']) {
      expect(inventory).not.toContain(path);
      expect(appForPath(path).app).toBe('accounting');
    }
    expect(appForPath('/store-closing').link?.id).toBe('store-closing');
  });

  it('keeps customers, suppliers and goods issues in Inventory only', () => {
    for (const path of ['/customers', '/customers/new', '/suppliers', '/goods-issues/new']) expect(appForPath(path)).toMatchObject({ app: 'inventory', shared: false });
    const section = (id: string) => allLinks.find((l) => l.link.id === id)?.section;
    expect(section('goods-issues')).toBe('stock');
    expect(allLinks.filter((l) => l.app !== 'inventory' && ['/customers', '/suppliers'].includes(l.link.path))).toEqual([]);
  });
});

describe('visibleApps', () => {
  it('HR opens on Employees, with pay and history only for those with the right, and leaves Inventory', () => {
    const cfg = config(['products', 'employees']);
    expect(paths(visibleApps(owner, cfg), 'hr')).toEqual(['/hr/employees', '/hr/history', '/hr/payroll']);
    expect(paths(visibleApps(user('INVENTORY_MANAGER', ['employee:read']), cfg), 'hr')).toEqual(['/hr/employees']);
    expect(paths(visibleApps(user('ACCOUNTANT', ['employee:read', 'payroll:read']), cfg), 'hr')).toEqual(['/hr/employees', '/hr/payroll']);
    expect(paths(visibleApps(owner, cfg), 'inventory').filter((path) => /employees|payroll/.test(path))).toEqual([]);
    // The addresses before HR was its own app belong to it too.
    for (const old of ['/employees', '/payroll']) expect(appForPath(old).app).toBe('hr');
  });

  it('shows the CRM app only once the company switched it on, with settings for who may change them', () => {
    const sales = user('SALES', ['crm_lead:read', 'crm_lead:write']);
    const on = config(['products', 'crm']);
    expect(paths(visibleApps(owner, on), 'crm')).toEqual(['/crm/my-day', '/crm/inbox', '/crm/templates', '/crm/forms', '/crm/leads', '/crm/deals', '/crm/calendar', '/crm/people', '/crm/organisations', '/crm/dashboard', '/crm/reports', '/crm/settings']);
    expect(paths(visibleApps(sales, on), 'crm')).not.toContain('/crm/settings');
    expect(visibleApps(user('VIEWER', ['product:read']), on).map((a) => a.id)).not.toContain('crm');
    // Off, not known yet, and an API from before the module: no CRM.
    const older = config(['products']);
    delete older.modules.crm;
    for (const cfg of [config(['products']), older, null]) expect(visibleApps(owner, cfg).map((a) => a.id)).not.toContain('crm');
    // Between Inventory and Accounting, as the API lists the apps.
    expect(APP_MANIFEST.map((app) => app.id).slice(0, 3)).toEqual(['inventory', 'crm', 'accounting']);
  });

  it('keeps the import and a lead on the Leads page of the CRM, and customer groups in Inventory', () => {
    for (const path of ['/crm/import', '/crm/leads/abc', '/crm/leads/new']) expect(appForPath(path)).toMatchObject({ app: 'crm', link: { id: 'crm-leads' } });
    expect(appForPath('/customer-groups')).toMatchObject({ app: 'inventory', link: { module: 'crm-groups' } });
  });

  it('without the books or GST & TDS: Accounting shows billing only, Compliance only e-way bills', () => {
    const apps = visibleApps(owner, config(['products', 'customers', 'invoices', 'payments', 'supplier-bills', 'eway-bills', 'settings', 'reports']), 'NOT_SET_UP');
    expect(apps.map((a) => a.id)).toEqual(['inventory', 'accounting', 'compliance', 'reports', 'admin']);
    expect(paths(apps, 'accounting')).toEqual(['/accounting', '/invoices', '/credit-notes', '/payments', '/store-closing', '/statements', '/supplier-bills']);
    expect(paths(apps, 'inventory')).not.toContain('/store-closing');
    expect(paths(apps, 'reports')).toEqual(['/reports', '/reports/enterprise']);
    expect(paths(apps, 'inventory')).not.toContain('/reports');
    expect(paths(apps, 'compliance')).toEqual(['/compliance', '/eway-bills']);
    expect(paths(apps, 'inventory')).toContain('/pos');
  });

  it('with the books active: book sections, and GST and TDS in Compliance', () => {
    const apps = visibleApps(owner, config(['invoices', 'accounting', 'compliance', 'eway-bills']), 'ACTIVE');
    const accounting = apps.find((a) => a.id === 'accounting')!;
    expect(accounting.sections.map((s) => s.id)).toEqual(['overview', 'receivables', 'payables', 'cash-bank', 'ledger', 'assets-equity', 'planning', 'acc-reports', 'setup']);
    expect(paths(apps, 'compliance')).toEqual(['/compliance', '/compliance/gst', '/compliance/gst/einvoicing', '/compliance/gst/registers', '/compliance/gst/gstr-2b', '/compliance/gst/products', '/compliance/gst/party-tax', '/compliance/gst/parties', '/compliance/gst/portal-usage', '/compliance/gst/bills-of-entry', '/compliance/tds', '/compliance/tds/report', '/compliance/tds/challans', '/compliance/tds/26q', '/eway-bills']);
  });

  it('GST & TDS without Accounting: the GST pages show, TDS waits for the books', () => {
    const apps = visibleApps(owner, config(['invoices', 'compliance', 'eway-bills']), 'NOT_SET_UP');
    expect(paths(apps, 'compliance')).toEqual(['/compliance', '/compliance/gst', '/compliance/gst/einvoicing', '/compliance/gst/registers', '/compliance/gst/gstr-2b', '/compliance/gst/products', '/compliance/gst/party-tax', '/compliance/gst/parties', '/compliance/gst/portal-usage', '/compliance/gst/bills-of-entry', '/eway-bills']);
    // The books alone do not bring GST or TDS back once GST & TDS is switched off.
    expect(paths(visibleApps(owner, config(['accounting', 'eway-bills']), 'ACTIVE'), 'compliance')).toEqual(['/compliance', '/eway-bills']);
  });

  it("a page that also needs another module follows that module's switch and plan, not the user's permission on it", () => {
    const tds = allLinks.find((l) => l.link.id === 'tds')!.link;
    expect(tds).toMatchObject({ module: 'compliance', alsoNeeds: ['accounting'] });
    expect(linkState(tds, owner, config(['compliance', 'accounting']))).toBe('show');
    expect(linkState(tds, owner, config(['compliance']))).toBe('hide');
    expect(linkState(tds, owner, config(['compliance'], ['accounting']))).toBe('locked');
    expect(linkState(tds, owner, config(['accounting']))).toBe('hide');
    // Off wins over locked, whichever of the two modules it is.
    expect(linkState(tds, owner, config([], ['compliance']))).toBe('hide');
    // A tax consultant holds compliance:* only: Accounting is on for the company but not usable by them.
    const consultant = config(['compliance']);
    consultant.modules.accounting = { ...consultant.modules.accounting, blockedBy: 'permission' };
    expect(linkState(tds, user('VIEWER', ['compliance:read']), consultant)).toBe('show');
    // Before the config arrives: GST & TDS and Accounting are both on by default.
    expect(linkState(tds, owner, null)).toBe('show');
    expect(linkState(allLinks.find((l) => l.link.id === 'gst-setup')!.link, owner, null)).toBe('show');
  });

  it('hides book-only sections until the books are set up', () => {
    const apps = visibleApps(owner, config(['accounting']), 'NOT_SET_UP');
    expect(apps.find((a) => a.id === 'accounting')!.sections.map((s) => s.id)).toEqual(['overview', 'receivables', 'payables', 'setup']);
  });

  it('lists the book pages locked when the plan leaves accounting out, though the books cannot be set up', () => {
    const accounting = visibleApps(owner, config(['products'], ['accounting']), 'NOT_SET_UP').find((a) => a.id === 'accounting')!;
    const ledger = accounting.sections.find((s) => s.id === 'ledger')!;
    expect(ledger.links.length).toBeGreaterThan(0);
    expect(ledger.links.every((l) => l.locked)).toBe(true);
  });

  it('shows plan-blocked pages locked and drops pages switched off', () => {
    const apps = visibleApps(owner, config(['products'], ['accounting']), 'ACTIVE');
    const ledger = apps.find((a) => a.id === 'accounting')!.sections.find((s) => s.id === 'ledger')!;
    expect(ledger.links.every((l) => l.locked)).toBe(true);
    expect(paths(apps, 'inventory')).toEqual(['/products']);
  });

  it('keeps Admin for org admins, and follows the server when it says an app is not usable', () => {
    const cfg = config(['products', 'settings']);
    expect(visibleApps(user('SALES', ['product:read']), cfg).map((a) => a.id)).toEqual(['inventory']);
    expect(visibleApps(owner, config(['products', 'settings'], [], [{ id: 'admin', title: 'Admin', usable: false }])).map((a) => a.id)).toEqual(['inventory']);
  });

  it('opens Admin for a role given one narrow Admin permission, with only its pages (S8b)', () => {
    const cfg = config(['products', 'settings', 'companies']);
    const security = visibleApps(user('VIEWER', ['product:read', 'company:read', 'security:manage']), cfg);
    expect(security.map((a) => a.id)).toEqual(['inventory', 'admin']);
    expect(paths(security, 'admin')).toEqual(['/companies', '/settings?tab=backups', '/settings/security', '/settings/support-access']);
    // An accountant's audit_log:read alone does not open Admin.
    expect(visibleApps(user('ACCOUNTANT', ['audit_log:read', 'company:read']), cfg).map((a) => a.id)).not.toContain('admin');
  });

  it('falls back to permissions without a /me/config', () => {
    const apps = visibleApps(user('WAREHOUSE_STAFF', ['product:read', 'goods_issue:read']), null);
    expect(paths(apps, 'inventory')).toContain('/products');
    expect(paths(apps, 'inventory')).not.toContain('/purchase-orders');
    expect(paths(apps, 'inventory')).not.toContain('/dashboard');
    expect(apps.find((a) => a.id === 'admin')).toBeUndefined();
  });
});

describe('resolveActiveApp (shared pages, plan decision D5)', () => {
  const visible = ['inventory', 'accounting', 'compliance', 'admin'] as const;
  const resolve = (pathname: string, extra: Partial<Parameters<typeof resolveActiveApp>[0]> = {}) =>
    resolveActiveApp({ pathname, visible: [...visible], role: 'OWNER', ...extra });

  it("a page in one app shows that app's sidebar", () => {
    expect(resolve('/invoices')).toBe('accounting');
    expect(resolve('/eway-bills')).toBe('compliance');
    expect(resolve('/products', { lastApp: 'accounting' })).toBe('inventory');
  });

  it('a shared page: link parameter, then the last app in this tab, then the home app', () => {
    // From a notification email.
    expect(resolve('/approvals/abc', { search: '?app=accounting', lastApp: 'inventory' })).toBe('accounting');
    // Refresh: the tab still remembers the last app.
    expect(resolve('/approvals', { lastApp: 'compliance' })).toBe('compliance');
    // Opened directly in a new session: the user's home app.
    expect(resolve('/approvals')).toBe('inventory');
    expect(resolve('/approvals', { role: 'ACCOUNTANT' })).toBe('accounting');
  });

  it('customers and suppliers are Inventory pages, whatever the link or the tab says', () => {
    expect(resolve('/customers', { search: '?app=accounting', lastApp: 'accounting', role: 'ACCOUNTANT' })).toBe('inventory');
    expect(resolve('/suppliers', { lastApp: 'accounting' })).toBe('inventory');
  });

  it('never picks an app the user cannot open', () => {
    expect(resolve('/approvals', { search: '?app=compliance', lastApp: 'compliance', visible: ['inventory', 'accounting'] })).toBe('inventory');
    expect(resolve('/approvals', { role: 'ACCOUNTANT', visible: ['inventory'] })).toBe('inventory');
    expect(resolve('/invoices', { visible: ['inventory'] })).toBe('inventory');
    expect(resolve('/approvals', { visible: [] })).toBeNull();
  });

  it('sends accountants to Accounting and everyone else to Inventory, never Admin', () => {
    expect(homeAppFor('ACCOUNTANT')).toBe('accounting');
    expect(homeAppFor('OWNER')).toBe('inventory');
    expect(homeAppFor(undefined)).toBe('inventory');
  });
});

describe('documentPath', () => {
  it('opens each document type on its page', () => {
    expect(documentPath('JOURNAL_ENTRY', 'j1')).toBe('/accounting/journals/j1');
    expect(documentPath('payment_entry', 'p1')).toBe('/accounting/payment-entries/p1');
    expect(documentPath('SALES_ORDER', 's1')).toBe('/sales/s1');
    expect(documentPath('GOODS_RECEIPT', 'g 1')).toBe('/goods-receipts?record=g%201');
    // Apps plan S11a: invoices, debit notes and credit notes have their own pages.
    expect(documentPath('INVOICE', 'i1')).toBe('/invoices/i1');
    expect(documentPath('DEBIT_NOTE', 'd1')).toBe('/invoices/d1');
    expect(documentPath('CREDIT_NOTE', 'c1')).toBe('/credit-notes/c1');
    // S11b: supplier bills and both kinds of payment too.
    expect(documentPath('SUPPLIER_BILL', 'b1')).toBe('/supplier-bills/b1');
    expect(documentPath('PAYMENT_RECEIPT', 'r1')).toBe('/payments/r1');
    expect(documentPath('SUPPLIER_PAYMENT', 's1')).toBe('/supplier-payments/s1');
    // S12: aging lists bills as BILL.
    expect(documentPath('BILL', 'b2')).toBe('/supplier-bills/b2');
    expect(documentPath('PERIOD_CLOSING', 'x')).toBeNull();
    expect(documentPath(null, 'x')).toBeNull();
  });
});

describe('pages of one business template', () => {
  it('shows Price updates only to a guest house', () => {
    const on = config(['purchase-orders']);
    expect(paths(visibleApps(owner, { ...on, businessTemplate: 'guest-house' }), 'inventory')).toContain('/price-updates');
    expect(paths(visibleApps(owner, { ...on, businessTemplate: null }), 'inventory')).not.toContain('/price-updates');
    expect(paths(visibleApps(owner, on), 'inventory')).not.toContain('/price-updates');
    expect(paths(visibleApps(owner, null), 'inventory')).not.toContain('/price-updates');
  });
});

describe('a page that opens without its module', () => {
  const pos = APP_MANIFEST.flatMap((app) => app.sections.flatMap((section) => section.links)).find((link) => link.id === 'pos')!;
  const invoices = (blockedBy: string) => ({ modules: { invoices: { usable: false, blockedBy } } }) as never;
  const seller = { role: 'SUPERVISOR', permissions: ['pos:sell'] } as never;

  it('shows the till to somebody who may only sell, unless the company or the plan leaves it out', () => {
    expect(linkState(pos, seller, invoices('permission'))).toBe('show');
    expect(linkState(pos, { role: 'SUPERVISOR', permissions: [] } as never, invoices('permission'))).toBe('hide');
    expect(linkState(pos, seller, invoices('config'))).toBe('hide');
    expect(linkState(pos, seller, invoices('plan'))).toBe('locked');
  });
});
