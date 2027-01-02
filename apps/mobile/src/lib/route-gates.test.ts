import { describe, expect, it } from 'vitest';
import { PHONE_APPS } from '@/lib/apps/manifest';
import { PHONE_SWITCHES } from '@/lib/phone-switches';
import { configRefused, gateFor, givesWay, ROUTE_RULES, type GateInput } from './route-gates';

const input = (over: Partial<GateInput> = {}): GateInput => ({ config: { modules: {} }, phoneOff: [], loading: false, refused: false, ...over });
const firstPart = (route: string) => route.split('?')[0].split('/').filter(Boolean)[0] ?? '';

describe('route rules', () => {
  it('give every listed page the module and the switch its link names', () => {
    const links = PHONE_APPS.flatMap((app) => app.sections.flatMap((s) => s.links));
    const problems: string[] = [];
    for (const link of links) {
      const key = firstPart(String(link.route));
      // Accounting's tabs hold both kinds of bill: the tab itself shows only what may be seen.
      if (key === 'accounting') continue;
      const rule = ROUTE_RULES[key];
      if (link.module && rule?.module !== link.module) problems.push(`${link.id}: module ${link.module} on the link, ${rule?.module} on the page`);
      if (link.phoneSwitch !== rule?.phoneSwitch) problems.push(`${link.id}: switch ${link.phoneSwitch} on the link, ${rule?.phoneSwitch} on the page`);
    }
    expect(problems).toEqual([]);
  });

  it('cover every switch that names a page', () => {
    const covered = Object.values(ROUTE_RULES).flatMap((rule) => (rule.phoneSwitch ? [rule.phoneSwitch] : []));
    // The others are parts of a page: money approvals, the chat's list and photo drafts and its microphone, sign-up.
    const parts = ['money-approvals', 'assistant-lists', 'assistant-photos', 'assistant-voice', 'sign-up'];
    expect([...covered].sort()).toEqual(PHONE_SWITCHES.filter((key) => !parts.includes(key)).sort());
  });
});

describe('gateFor', () => {
  it('leaves pages without a rule open', () => {
    for (const route of ['(tabs)', 'settings', 'notifications', 'toString', '']) expect(gateFor(route, input({ refused: true }))).toEqual({ kind: 'open' });
  });

  it('closes a switched-off page before anything else', () => {
    for (const route of ['pos', 'returns', 'quotations', 'supplier-returns', 'eway-bills', 'assistant']) {
      const key = ROUTE_RULES[route].phoneSwitch!;
      expect(gateFor(route, input({ phoneOff: [key], config: undefined, loading: true }))).toEqual({ kind: 'switched-off' });
    }
    // Customer returns and supplier returns share a module but not a switch.
    expect(gateFor('returns', input({ phoneOff: ['supplier-returns'] }))).toEqual({ kind: 'open' });
  });

  it('closes a page whose module is not usable, and says which', () => {
    const module = { usable: false, blockedBy: 'plan', label: 'Stock transfers' };
    expect(gateFor('stock-transfers', input({ config: { modules: { 'stock-transfers': module } } }))).toEqual({ kind: 'blocked', module });
    expect(gateFor('credit-notes', input({ config: { modules: { invoices: { usable: true } } } }))).toEqual({ kind: 'open' });
  });

  it('closes HR with its module and with its switch', () => {
    const module = { usable: false, blockedBy: 'permission', label: 'Employees' };
    expect(gateFor('hr', input({ config: { modules: { employees: module } } }))).toEqual({ kind: 'blocked', module });
    expect(gateFor('hr', input({ phoneOff: ['hr'] }))).toEqual({ kind: 'switched-off' });
    expect(gateFor('hr', input())).toEqual({ kind: 'open' });
  });

  it('closes the CRM with its module, for a link or a tapped notice too, and then leads to another app', () => {
    const module = { usable: false, blockedBy: 'config', label: 'Leads' };
    const closed = gateFor('crm', input({ config: { modules: { crm: module } } }));
    expect(closed).toEqual({ kind: 'blocked', module });
    expect(givesWay('crm', closed)).toBe(true);
    expect(gateFor('crm', input({ config: { modules: { crm: { usable: true } } } }))).toEqual({ kind: 'open' });
    expect(givesWay('crm', gateFor('crm', input({ refused: true })))).toBe(false);
  });

  it('leads from a closed HR to another app, but only while the settings say that it is closed', () => {
    const blocked = { config: { modules: { employees: { usable: false }, products: { usable: false } } } };
    expect(givesWay('hr', gateFor('hr', input(blocked)))).toBe(true);
    expect(givesWay('hr', gateFor('hr', input({ phoneOff: ['hr'] })))).toBe(true);
    for (const over of [{}, { refused: true }, { config: undefined }, { config: undefined, loading: true }]) expect(givesWay('hr', gateFor('hr', input(over)))).toBe(false);
    // A page of an app says why it is closed.
    expect(givesWay('products', gateFor('products', input(blocked)))).toBe(false);
  });

  it('waits for the first answer, and lets the page open when there is none to be had', () => {
    expect(gateFor('pos', input({ config: undefined, loading: true }))).toEqual({ kind: 'loading' });
    expect(gateFor('pos', input({ config: undefined }))).toEqual({ kind: 'open' });
    expect(gateFor('pos', input({ refused: true }))).toEqual({ kind: 'blocked' });
  });

  it('lets a report say for itself why it has no figures', () => {
    const config = { modules: { accounting: { usable: false, blockedBy: 'plan' } } };
    expect(gateFor('finance-reports', input({ config }))).toEqual({ kind: 'open' });
    expect(gateFor('journal-entries', input({ config }))).toMatchObject({ kind: 'blocked' });
  });

  it('opens cash expenses to somebody who may save one and not read the books, and the page itself says when accounting is off', () => {
    const config = { modules: { accounting: { usable: false, blockedBy: 'permission' } } };
    expect([gateFor('cash-expenses', input({ config })), gateFor('cash-bank', input({ config }))]).toEqual([{ kind: 'open' }, { kind: 'open' }]);
  });

  it('opens what is low to somebody who may see stock and no reports, and the movements only with the reports', () => {
    const config = { modules: { reports: { usable: false, blockedBy: 'permission' } } };
    expect(gateFor('low-stock', input({ config }))).toEqual({ kind: 'open' });
    expect(gateFor('stock-movements', input({ config }))).toMatchObject({ kind: 'blocked' });
  });

  it('closes the till of a guest house', () => {
    const config = { modules: {}, businessTemplate: 'guest-house' };
    expect(gateFor('pos', input({ config }))).toEqual({ kind: 'no-till' });
    expect(gateFor('quotations', input({ config }))).toEqual({ kind: 'open' });
  });

  it('keeps a page open on a 401 while a saved config is there', () => {
    const config = { modules: { invoices: { usable: true } } };
    expect(gateFor('pos', input({ config, refused: configRefused(401, true) }))).toEqual({ kind: 'open' });
    expect(gateFor('pos', input({ config, refused: configRefused(403, true) }))).toEqual({ kind: 'blocked' });
    expect(gateFor('pos', input({ config: undefined, refused: configRefused(401, false) }))).toEqual({ kind: 'blocked' });
    for (const status of [undefined, 404, 500]) expect(configRefused(status, false)).toBe(false);
  });

  it('leaves Accounting’s tabs to their own checks', () => {
    expect(gateFor('accounting', input({ config: { modules: { accounting: { usable: false } } } }))).toEqual({ kind: 'open' });
  });
});
