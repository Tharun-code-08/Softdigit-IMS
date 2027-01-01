import { describe, expect, it } from 'vitest';
import { PHONE_APPS, section, type PhoneLink } from './manifest';
import { linkVisible, otherApps, redirectFrom, startApp, usableApps } from './resolve';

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
    expect(section('inventory', 'transactions')?.links.length).toBeGreaterThan(0);
  });

  it('gives every link a unique id within its app', () => {
    for (const app of PHONE_APPS) {
      const ids = app.sections.filter((s) => s.id !== 'workspace').flatMap((s) => s.links.map((l) => l.id));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});
