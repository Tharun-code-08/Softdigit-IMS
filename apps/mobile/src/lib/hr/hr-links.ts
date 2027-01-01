import { DAY, ID, MONTH, PERSON_AND_DAY } from '@/lib/hr/address';
import { HR_APPROVAL_KINDS } from '@/lib/hr/approval-counts';
import { GROUP_NAMES } from '@/lib/hr/attendance-day';
import { DUE_KINDS } from '@/lib/hr/due-text';
import { HR_HISTORY_KINDS } from '@/lib/hr/history-types';
import { OPEN_KINDS } from '@/lib/hr/month-types';
import { NOTICE_STATES } from '@/lib/hr/notice-types';
import type { PayReport } from '@/lib/hr/pay-types';
import { RUN_PARTS } from '@/lib/hr/payroll-format';
import type { ReportName } from '@/lib/hr/report-text';
import { SELFIE_SHOWS } from '@/lib/hr/selfie-check';

/**
 * The HR pages of this app, by their address on the website. The cards of HR home, the setup list, the notices and every
 * other link ask here, so a new page of this app is one more line. An HR page that is not here opens on the website.
 */
type Page = {
  address: RegExp;
  /** The page of this app. Null: this address is about a part that this app does not have. `id`: the record in the address. */
  route: (ask: Ask, id: string) => string | null;
};
/** What the address says under a name, when it is one of the values this app knows, so that a link can never say anything else to a page. */
type Ask = (name: string, known: RegExp | readonly string[]) => string | undefined;

/** A leave year. */
const YEAR = /^20\d\d$/;
/** What somebody has typed into a search. It can be anything, so it is the one value that has to be written out for an address. */
const TYPED = /^[^\ud800-\udfff]{1,100}$/u;
const typedIn = (ask: Ask, name: string) => {
  const typed = ask(name, TYPED);
  return typed && encodeURIComponent(typed);
};
/** What the company owes for a month, a half-year or a year, such as PF-2027-01. */
const DUE = /^[A-Z]{2,20}-20\d\d-(0[1-9]|1[0-2])$/;
/** The salary register and the cost by shop are one page here. Their period is in months. */
const payReportRoute = (report: PayReport) => (ask: Ask) =>
  withQuery('/hr/pay-report', { report, from: ask('from', MONTH), to: ask('to', MONTH), shop: ask('shop', ID), search: typedIn(ask, 'search') });
/** The reports are one page here, which begins with the first one the company has. A day that is open over one is a page of its own. */
const reportRoute = (report?: ReportName) => (ask: Ask) => {
  const [person, date] = (ask('open', PERSON_AND_DAY) ?? '').split(':');
  return only('/hr/day', { person, date }) ?? withQuery('/hr/reports', { report, from: ask('from', DAY), to: ask('to', DAY), shop: ask('shop', ID), search: typedIn(ask, 'search') });
};

const PAGES: readonly Page[] = [
  { address: /^\/hr$/, route: () => '/hr' },
  {
    address: /^\/hr\/approvals$/,
    route: (ask) => withQuery('/hr/approvals', {
      tab: ask('tab', ['managers', 'decided']), kind: ask('kind', HR_APPROVAL_KINDS), shop: ask('shop', ID), for: ask('for', ['owner']),
      open: ask('open', PERSON_AND_DAY), leave: ask('leave', ID), permission: ask('permission', ID),
    }),
  },
  // Attendance. A day that is open there is a page of its own here.
  {
    address: /^\/hr\/attendance$/,
    route: (ask) => only('/hr/day', { person: ask('open', ID) }, { date: ask('date', DAY) }) ?? withQuery('/hr/attendance', { date: ask('date', DAY), shop: ask('shop', ID), show: ask('show', GROUP_NAMES), q: typedIn(ask, 'q') }),
  },
  {
    address: /^\/hr\/attendance\/month$/,
    route: (ask) => only('/hr/day', { person: ask('open', ID), date: ask('day', DAY) }) ?? withQuery('/hr/attendance-month', { month: ask('month', MONTH), shop: ask('shop', ID) }),
  },
  { address: /^\/hr\/attendance\/selfies$/, route: (ask) => withQuery('/hr/attendance-selfies', { date: ask('date', DAY), show: ask('show', SELFIE_SHOWS) }) },
  // The roster, and the reports about attendance and the job histories.
  { address: /^\/hr\/roster$/, route: (ask) => withQuery('/hr/roster', { week: ask('week', DAY), shop: ask('shop', ID), assign: ask('assign', ['yes']) }) },
  { address: /^\/hr\/roster\/shifts$/, route: (ask) => withQuery('/hr/roster-shifts', { edit: ask('edit', ID), archived: ask('archived', ['yes']) }) },
  { address: /^\/hr\/roster\/holidays$/, route: (ask) => withQuery('/hr/roster-holidays', { year: ask('year', /^20\d\d$/), edit: ask('edit', ID) }) },
  { address: /^\/hr\/roster\/shops$/, route: (ask) => withQuery('/hr/roster-shops', { edit: ask('edit', ID) }) },
  { address: /^\/hr\/reports$/, route: reportRoute() },
  { address: /^\/hr\/reports\/late$/, route: reportRoute('late') },
  { address: /^\/hr\/reports\/absent$/, route: reportRoute('absent') },
  { address: /^\/hr\/reports\/joiners-and-leavers$/, route: reportRoute('joiners-and-leavers') },
  // Leave. `open` names one leave, or one person in the balances.
  {
    address: /^\/hr\/leave(?:\/requests)?$/,
    route: (ask) => only('/hr/leave-request', { id: ask('open', ID) })
      ?? withQuery('/hr/leave-requests', { status: ask('status', ['WAITING', 'APPROVED', 'REJECTED', 'CANCELLED']), type: ask('type', ID), shop: ask('shop', ID) }),
  },
  { address: /^\/hr\/leave\/calendar$/, route: (ask) => only('/hr/leave-request', { id: ask('open', ID) }) ?? withQuery('/hr/leave-calendar', { month: ask('month', MONTH), shop: ask('shop', ID) }) },
  { address: /^\/hr\/leave\/away$/, route: (ask) => withQuery('/hr/leave-away', { date: ask('date', DAY), shop: ask('shop', ID) }) },
  { address: /^\/hr\/leave\/balances$/, route: (ask) => only('/hr/leave-person', { person: ask('open', ID) }, { year: ask('year', YEAR) }) ?? withQuery('/hr/leave-balances', { shop: ask('shop', ID) }) },
  { address: /^\/hr\/leave\/permission$/, route: (ask) => only('/hr/permission-request', { id: ask('open', ID) }) ?? withQuery('/hr/permission', { month: ask('month', MONTH), shop: ask('shop', ID) }) },
  { address: /^\/hr\/leave\/balances\/import$/, route: () => '/hr/leave-import' },
  { address: /^\/hr\/leave\/types$/, route: (ask) => withQuery('/hr/leave-types', { archived: ask('archived', ['yes']) }) },
  { address: /^\/hr\/leave\/year-end$/, route: (ask) => withQuery('/hr/leave-year-end', { year: ask('year', YEAR), type: ask('type', ID) }) },
  { address: /^\/hr\/settings\/leave$/, route: () => '/hr/leave-settings' },
  // Month close and the privacy notice.
  { address: /^\/hr\/month-close$/, route: (ask) => withQuery('/hr/month-close', { month: ask('month', MONTH), kind: ask('kind', OPEN_KINDS), shop: ask('shop', ID) }) },
  { address: /^\/hr\/settings\/privacy-notice$/, route: (ask) => withQuery('/hr/privacy-notice', { view: ask('view', ['Who has read it']) && 'people', show: ask('show', NOTICE_STATES) }) },
  { address: /^\/hr\/history$/, route: (ask) => withQuery('/hr/history', { kind: ask('kind', HR_HISTORY_KINDS), from: ask('from', DAY), to: ask('to', DAY) }) },
  { address: /^\/hr\/setup$/, route: (ask) => withQuery('/hr/setup', { show: ask('show', ['Still open']) && 'open' }) },

  // Staff records. The form and the import come before the record: their addresses look like one.
  { address: /^\/hr\/employees$/, route: (ask) => withQuery('/hr/employees', { status: ask('status', ['ACTIVE', 'ON_NOTICE', 'EXITED']), department: ask('department', ID), rows: ask('rows', ['inactive', 'all']) }) },
  { address: /^\/hr\/employees\/new$/, route: () => '/hr/employee-form' },
  { address: /^\/hr\/employees\/import$/, route: () => '/hr/employee-import' },
  { address: /^\/hr\/employees\/([A-Za-z0-9-]{1,64})\/edit$/, route: (_ask, id) => withQuery('/hr/employee-form', { id }) },
  { address: /^\/hr\/employees\/([A-Za-z0-9-]{1,64})$/, route: (ask, id) => employeeRoute(ask, id) },

  // Payroll: the runs. `open` names a person, or a payslip where somebody has more than one in the run.
  {
    address: /^\/hr\/payroll$/,
    route: (ask) => (ask('leaver', ['choose']) ? '/hr/payroll-leaver' : only('/hr/payroll-leaver', { person: ask('leaver', ID) })) ?? '/hr/payroll',
  },
  {
    address: /^\/hr\/payroll\/runs\/([A-Za-z0-9-]{1,64})$/,
    route: (ask, id) => only('/hr/payslip', { run: ask('part', ['Payslips']) && id, person: ask('open', ID) })
      ?? withQuery('/hr/payroll-run', { id, part: ask('part', RUN_PARTS), person: ask('open', ID), of: ask('of', MONTH) }),
  },
  { address: /^\/hr\/payroll\/trial$/, route: (ask) => withQuery('/hr/payroll-trial', { month: ask('month', MONTH) }) },
  // Payroll: the pay of people. In a company without the new payroll the pay lines of a person are the page Salary too.
  { address: /^\/hr\/payroll\/structures$/, route: (ask) => only('/hr/employee-salary', { id: ask('employee', ID) }, { month: ask('month', MONTH) }) ?? '/hr/pay-structures' },
  { address: /^\/hr\/payroll\/covers$/, route: (ask) => withQuery('/hr/pay-covers', { month: ask('month', MONTH), show: ask('show', ['open']) }) },
  { address: /^\/hr\/payroll\/changes$/, route: () => '/hr/pay-changes' },
  { address: /^\/hr\/advances$/, route: (ask) => only('/hr/pay-advance', { id: ask('open', ID) }) ?? withQuery('/hr/pay-advances', { show: ask('show', ['all']) }) },
  // Payroll: the setup, the dues and the reports.
  { address: /^\/hr\/statutory$/, route: (ask) => only('/hr/pay-due', { id: ask('open', DUE) }) ?? withQuery('/hr/pay-dues', { kind: ask('kind', Object.keys(DUE_KINDS)) }) },
  { address: /^\/hr\/reports\/salary-register$/, route: payReportRoute('salary-register') },
  { address: /^\/hr\/reports\/cost-by-shop$/, route: payReportRoute('cost-by-shop') },
  { address: /^\/hr\/payroll\/components$/, route: () => '/hr/pay-parts' },
  { address: /^\/hr\/payroll\/setup$/, route: (ask) => withQuery('/hr/pay-setup', { month: ask('month', MONTH) }) },
  { address: /^\/hr\/payroll\/opening$/, route: (ask) => withQuery('/hr/pay-opening', { month: ask('month', MONTH), show: ask('show', ['missing']) }) },
  { address: /^\/hr\/payroll\/opening\/import$/, route: (ask) => withQuery('/hr/pay-opening-import', { month: ask('month', MONTH) }) },

  // The settings of HR. Those of leave and the privacy notice stand with their parts.
  { address: /^\/hr\/settings(?:\/company)?$/, route: () => '/hr/company-settings' },
  { address: /^\/hr\/settings\/departments$/, route: (ask) => withQuery('/hr/departments', { archived: ask('archived', ['yes']) }) },
  { address: /^\/hr\/settings\/roles$/, route: () => '/hr/roles' },
];

/**
 * Pages of payroll whose address is agreed and that are not built yet: a link to one opens on the website. Whoever builds a page takes its
 * line out, and every link to it opens here. hr-links.test.ts holds this list to the files in app/(app)/hr.
 */
export const NOT_BUILT: ReadonlySet<string> = new Set([
  // The runs.
  '/hr/payroll-run',
  '/hr/payslip',
  '/hr/payroll-leaver',
  '/hr/payroll-trial',
  // The pay of people.
  '/hr/employee-salary',
  '/hr/employee-payslips',
  '/hr/employee-bank',
  '/hr/pay-structures',
  '/hr/pay-covers',
  '/hr/pay-changes',
  '/hr/pay-advances',
  '/hr/pay-advance',
  // The setup, the dues and the reports.
  '/hr/pay-dues',
  '/hr/pay-due',
  '/hr/pay-report',
  '/hr/pay-parts',
  '/hr/pay-setup',
  '/hr/pay-opening',
  '/hr/pay-opening-import',
]);

/** The tabs of a record are pages of their own here. Any other tab is the record itself, as on the website. */
function employeeRoute(ask: Ask, id: string): string {
  const tab = ask('tab', /^[a-z]+$/);
  switch (tab) {
    case 'job': case 'leave': case 'login': case 'documents': case 'payslips': case 'bank': return withQuery(`/hr/employee-${tab}`, { id });
    // A run names the month for which the pay is missing.
    case 'salary': return withQuery('/hr/employee-salary', { id, month: ask('month', MONTH) });
    case 'history': return withQuery('/hr/history', { person: id });
    default: return withQuery('/hr/employee', { id });
  }
}

type Asked = Record<string, string | undefined>;
/** Every value is one of those above or written out for an address, so none has a sign with a meaning of its own there. */
function withQuery(path: string, asked: Asked): string {
  const query = Object.entries(asked).flatMap(([name, value]) => (value ? [`${name}=${value}`] : [])).join('&');
  return query ? `${path}?${query}` : path;
}
/** For a page that is about one record: without it there is nothing to open. */
const only = (path: string, record: Asked, rest: Asked = {}) => (Object.values(record).every(Boolean) ? withQuery(path, { ...record, ...rest }) : null);

function decoded(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return '';
  }
}

/** The address on the website of a staff record, or of one of its tabs. */
export const employeePath = (id: string, tab?: string) => `/hr/employees/${encodeURIComponent(id)}${tab ? `?tab=${tab}` : ''}`;

/** Whether an address of the website belongs to HR. */
export function isHrLink(link: unknown): boolean {
  return typeof link === 'string' && /^\/hr(?:[/?#]|$)/.test(link.trim());
}

/** The page of this app for an HR address of the website, or null when it has none yet. */
export function hrRouteFor(link: string): string | null {
  const route = agreedRouteFor(link);
  return route !== null && NOT_BUILT.has(route.split('?')[0]) ? null : route;
}

/** The same, also for a page that is agreed and not built yet. Only for the tests: nothing may open it. */
export function agreedRouteFor(link: string): string | null {
  const [address, query = ''] = link.trim().split('#')[0].split('?');
  const said = new Map(query.split('&').map((part) => {
    const [name, value = ''] = part.split('=');
    return [name, decoded(value)] as const;
  }));
  const ask: Ask = (name, known) => {
    const value = said.get(name);
    return value !== undefined && (known instanceof RegExp ? known.test(value) : known.includes(value)) ? value : undefined;
  };
  const path = address.replace(/\/+$/, '');
  for (const { address: pattern, route } of PAGES) {
    const match = pattern.exec(path);
    if (match) return route(ask, match[1] ?? '');
  }
  return null;
}
