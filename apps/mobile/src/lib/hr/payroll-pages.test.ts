import { describe, expect, it } from 'vitest';
import { NOT_BUILT, agreedRouteFor } from './hr-links';
import type { HrRight } from './hr-rights';
import { keepsTabs, offText, payrollTabs, tabChips, tabOf, whyNotPayPage, PAY_PAGES, type PayPage, type PayrollTabsFor } from './payroll-pages';

const company = (more: Partial<PayrollTabsFor> = {}): PayrollTabsFor => ({ hasNew: true, isOwner: true, changesWait: false, waiting: 0, openCovers: 0, month: '', ...more });
const labels = (more: Partial<PayrollTabsFor> = {}) => payrollTabs(company(more)).map(({ label }) => label);

describe('the tabs of payroll', () => {
  it('are those of the payroll that the company has', () => {
    expect(labels()).toEqual(['Runs', 'Advances', 'PF, ESI and tax', 'Registers and dues', 'Reports', 'Pay parts', 'Pay setup']);
    expect(labels({ hasNew: false })).toEqual(['Runs', 'Pay structures', 'Components']);
  });

  it('have what waits for the Owner only for the Owner, and while something can wait or still waits', () => {
    expect(labels({ changesWait: true })[2]).toBe('Waiting for you');
    expect(labels({ waiting: 3 })[2]).toBe('Waiting for you (3)');
    expect(labels({ isOwner: false, changesWait: true, waiting: 3 })).toEqual(labels());
  });

  it('lead to whoever is open about PF, ESI and tax, for the month that the page is about', () => {
    const covers = (more: Partial<PayrollTabsFor>) => payrollTabs(company(more)).find(({ tab }) => tab === '/hr/payroll/covers');
    expect([covers({}), covers({ openCovers: 4, month: '2027-01' }), covers({ month: '2027-01' })].map((one) => [one?.label, one?.to])).toEqual([
      ['PF, ESI and tax', '/hr/payroll/covers'], ['PF, ESI and tax (4)', '/hr/payroll/covers?month=2027-01&show=open'], ['PF, ESI and tax', '/hr/payroll/covers?month=2027-01'],
    ]);
  });

  it('say which of them open on the website, and each has an agreed page here', () => {
    for (const hasNew of [true, false]) {
      const tabs = payrollTabs(company({ hasNew, changesWait: true }));
      for (const [at, { value, label }] of tabChips(tabs).entries()) {
        const route = agreedRouteFor(tabs[at].to) ?? '';
        expect(route, value).toMatch(/^\/hr\/pay/);
        expect(label, value).toBe(NOT_BUILT.has(route.split('?')[0]) ? `${tabs[at].label}, on the website` : tabs[at].label);
      }
    }
    expect(['/hr/payroll', '/hr/reports/salary-register'].map((tab) => keepsTabs(tab as '/hr/payroll'))).toEqual([true, false]);
  });
});

describe('a page of payroll', () => {
  const why = (page: PayPage, rights: readonly HrRight[], isOwner = false) => whyNotPayPage(page, { holds: (right) => rights.includes(right), isOwner })?.title ?? null;

  it('needs the right to see pay, and one that changes something also that one', () => {
    for (const page of Object.keys(PAY_PAGES) as PayPage[]) expect(why(page, ['employee:read', 'employee:write', 'payroll:manage'], true), page).toBe('Payroll is for the people who see salaries');
    expect([why('runs', ['payroll:read']), why('advances', ['payroll:read']), why('giveAdvance', ['payroll:read']), why('giveAdvance', ['payroll:read', 'payroll:manage']), why('trial', ['payroll:read'])]).toEqual([null, null, 'You can look at payroll, but not change it', null, 'You can look at payroll, but not change it']);
    expect([why('changes', ['payroll:read', 'payroll:manage']), why('changes', ['payroll:read'], true)]).toEqual(['This page is for the Owner', null]);
  });

  it('has its tab, or none where it stands behind another one', () => {
    expect([tabOf('runs'), tabOf('advances'), tabOf('run'), tabOf('opening'), tabOf('giveAdvance')]).toEqual(['/hr/payroll', '/hr/advances', undefined, undefined, undefined]);
    expect(offText('reports')).toEqual({ title: 'This report is not switched on', body: 'It comes with the new payroll.' });
  });
});
