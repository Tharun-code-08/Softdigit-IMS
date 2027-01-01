import { hrRouteFor } from '@/lib/hr/hr-links';
import { coversPath } from '@/lib/hr/hr-pages';
import type { HrRight } from '@/lib/hr/hr-rights';

/** The pages of payroll: the row of tabs, whom each page is for, and what it says when it cannot be shown. The website's features/hr/payroll/PayrollTabs and its pages. */

/** By their address on the website, without what a page is asked for. */
export type PayrollTab =
  | '/hr/payroll' | '/hr/payroll/structures' | '/hr/payroll/components' | '/hr/advances' | '/hr/payroll/changes' | '/hr/payroll/covers' | '/hr/statutory' | '/hr/reports/salary-register' | '/hr/payroll/setup';

export type PayrollTabsFor = {
  /** The company has the new payroll, started or not. */
  hasNew: boolean;
  isOwner: boolean;
  /** Changes of pay and accounts wait for the Owner in this company, and so many wait now. */
  changesWait: boolean;
  waiting: number;
  /** So many people wait for a decision about PF, ESI or professional tax. Only the Owner and HR are told. */
  openCovers: number;
  /** The month that the page is about before the start (`askedMonth`, lib/hr/pay-setup-text), or ''. */
  month: string;
};
/** `to`: the address on the website, with what the page is asked for. */
export type PayrollTabLine = { tab: PayrollTab; label: string; to: string };

const line = (tab: PayrollTab, label: string, to: string = tab): PayrollTabLine => ({ tab, label, to });
const counted = (label: string, count: number) => (count > 0 ? `${label} (${count})` : label);

/** In the order of the website. */
export function payrollTabs({ hasNew, isOwner, changesWait, waiting, openCovers, month }: PayrollTabsFor): PayrollTabLine[] {
  const runs = line('/hr/payroll', 'Runs');
  if (!hasNew) return [runs, line('/hr/payroll/structures', 'Pay structures'), line('/hr/payroll/components', 'Components')];
  return [
    runs,
    line('/hr/advances', 'Advances'),
    ...(isOwner && (changesWait || waiting > 0) ? [line('/hr/payroll/changes', counted('Waiting for you', waiting))] : []),
    line('/hr/payroll/covers', counted('PF, ESI and tax', openCovers), coversPath({ month, onlyOpen: openCovers > 0 })),
    line('/hr/statutory', 'Registers and dues'),
    line('/hr/reports/salary-register', 'Reports'),
    line('/hr/payroll/components', 'Pay parts'),
    line('/hr/payroll/setup', 'Pay setup'),
  ];
}
/** A page that this app does not have yet says so. */
export const tabChips = (tabs: readonly PayrollTabLine[]) => tabs.map(({ tab, label, to }) => ({ value: tab, label: hrRouteFor(to) ? label : `${label}, on the website` }));
/** The reports have tabs of their own in place of these, on the website too. So going back from them leads to payroll. */
export const keepsTabs = (tab: PayrollTab) => tab !== '/hr/reports/salary-register';

type Said = { title: string; body: string };
type PageRule = {
  needs?: HrRight;
  ownerOnly?: true;
  /** It stands in the row of tabs. */
  tab?: PayrollTab;
  /** Only for the new payroll: what is said while the company does not have it. Left out: the payroll of before has the page too. */
  off?: Said;
};
const offTitle = 'The new payroll is not switched on';
const notOn = (body: string): Said => ({ title: offTitle, body });

/** Every page of payroll and the windows of the website that are pages here. */
export const PAY_PAGES = {
  // Of both payrolls.
  runs: { tab: '/hr/payroll' },
  run: {},
  parts: { tab: '/hr/payroll/components' },
  structures: { tab: '/hr/payroll/structures' },
  // Of the new payroll. Somebody who starts a leaver or an extra run, or gives an advance, needs its first month too.
  otherRun: { needs: 'payroll:manage', off: notOn('Once it is switched on for your company, you start leaver and extra runs here.') },
  trial: { needs: 'payroll:manage', off: notOn('Once it is switched on for your company, you can try a month here before it starts.') },
  advances: { tab: '/hr/advances', off: notOn('Once it is switched on for your company, advances and what else is owed stand here.') },
  giveAdvance: { needs: 'payroll:manage', off: notOn('Once it is switched on for your company, advances and what else is owed stand here.') },
  changes: { tab: '/hr/payroll/changes', ownerOnly: true, off: notOn('Changes that wait for you stand here once it is switched on for your company.') },
  covers: { tab: '/hr/payroll/covers', off: notOn('Once it is switched on for your company, you see here who is in PF and in ESI.') },
  dues: { tab: '/hr/statutory', off: notOn('Once it is switched on for your company, you see here what has to be paid for PF, ESI and taxes.') },
  reports: { off: { title: 'This report is not switched on', body: 'It comes with the new payroll.' } },
  setup: { tab: '/hr/payroll/setup', off: notOn('Once it is switched on for your company, you enter here what it needs before it can start.') },
  // Behind Pay setup. On the website the row of tabs stands over this one too, with none of them open.
  opening: { off: notOn('Once it is switched on for your company, you enter here what each person was paid before it.') },
  openingImport: { needs: 'payroll:manage', off: notOn('Once it is switched on for your company, you bring in here what each person was paid before it.') },
} as const satisfies Record<string, PageRule>;
export type PayPage = keyof typeof PAY_PAGES;
/** Those that only the new payroll has. */
export type NewPayPage = { [Page in PayPage]: (typeof PAY_PAGES)[Page] extends { off: Said } ? Page : never }[PayPage];

/** Said in place of a page to whoever may not see it. Null: they may. */
export function whyNotPayPage(page: PayPage, { holds, isOwner }: { holds: (right: HrRight) => boolean; isOwner: boolean }): Said | null {
  const { needs, ownerOnly }: PageRule = PAY_PAGES[page];
  if (!holds('payroll:read')) return { title: 'Payroll is for the people who see salaries', body: 'The Owner says who sees them.' };
  if (ownerOnly && !isOwner) return { title: 'This page is for the Owner', body: 'Only the Owner decides about changes of pay and accounts.' };
  return needs && !holds(needs) ? { title: 'You can look at payroll, but not change it', body: 'The Owner or HR does this.' } : null;
}
export const offText = (page: NewPayPage): Said => PAY_PAGES[page].off;
/** Undefined: no tabs stand over it. */
export const tabOf = (page: PayPage): PayrollTab | undefined => (PAY_PAGES[page] as PageRule).tab;
/** Before the start there is no run and no month to cut an advance from. */
export const NOT_STARTED: Said = { title: 'The new payroll has not been started.', body: 'The Owner starts it on Pay setup, once nothing is missing there.' };
