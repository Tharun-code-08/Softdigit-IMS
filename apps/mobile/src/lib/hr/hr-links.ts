import { DAY, ID, PERSON_AND_DAY } from '@/lib/hr/address';
import { HR_APPROVAL_KINDS } from '@/lib/hr/approval-counts';
import { HR_HISTORY_KINDS } from '@/lib/hr/history-types';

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

const PAGES: readonly Page[] = [
  { address: /^\/hr$/, route: () => '/hr' },
  {
    address: /^\/hr\/approvals$/,
    route: (ask) => withQuery('/hr/approvals', {
      tab: ask('tab', ['managers', 'decided']), kind: ask('kind', HR_APPROVAL_KINDS), shop: ask('shop', ID), for: ask('for', ['owner']),
      open: ask('open', PERSON_AND_DAY), leave: ask('leave', ID), permission: ask('permission', ID),
    }),
  },
  { address: /^\/hr\/attendance$/, route: (ask) => only('/hr/day', { person: ask('open', ID) }, { date: ask('date', DAY) }) },
  { address: /^\/hr\/leave\/requests$/, route: (ask) => only('/hr/leave-request', { id: ask('open', ID) }) },
  { address: /^\/hr\/leave\/permission$/, route: (ask) => only('/hr/permission-request', { id: ask('open', ID) }) },
  { address: /^\/hr\/history$/, route: (ask) => withQuery('/hr/history', { kind: ask('kind', HR_HISTORY_KINDS), from: ask('from', DAY), to: ask('to', DAY) }) },
  { address: /^\/hr\/setup$/, route: (ask) => withQuery('/hr/setup', { show: ask('show', ['Still open']) && 'open' }) },

  // Staff records. The form and the import come before the record: their addresses look like one.
  { address: /^\/hr\/employees$/, route: (ask) => withQuery('/hr/employees', { status: ask('status', ['ACTIVE', 'ON_NOTICE', 'EXITED']), department: ask('department', ID), rows: ask('rows', ['inactive', 'all']) }) },
  { address: /^\/hr\/employees\/new$/, route: () => '/hr/employee-form' },
  { address: /^\/hr\/employees\/import$/, route: () => '/hr/employee-import' },
  { address: /^\/hr\/employees\/([A-Za-z0-9-]{1,64})\/edit$/, route: (_ask, id) => withQuery('/hr/employee-form', { id }) },
  { address: /^\/hr\/employees\/([A-Za-z0-9-]{1,64})$/, route: (ask, id) => employeeRoute(ask('tab', /^[a-z]+$/), id) },

  // The settings of HR. Those of leave and the privacy notice belong to other parts.
  { address: /^\/hr\/settings(?:\/company)?$/, route: () => '/hr/company-settings' },
  { address: /^\/hr\/settings\/departments$/, route: (ask) => withQuery('/hr/departments', { archived: ask('archived', ['yes']) }) },
  { address: /^\/hr\/settings\/roles$/, route: () => '/hr/roles' },
];

/** The tabs of a record are pages of their own here. Pay has none yet. Any other tab is the record itself, as on the website. */
function employeeRoute(tab: string | undefined, id: string): string | null {
  switch (tab) {
    case 'job': case 'leave': case 'login': case 'documents': return withQuery(`/hr/employee-${tab}`, { id });
    case 'history': return withQuery('/hr/history', { person: id });
    case 'salary': case 'payslips': case 'bank': return null;
    default: return withQuery('/hr/employee', { id });
  }
}

type Asked = Record<string, string | undefined>;
/** Every value is one of those above, so none has a sign with a meaning of its own in an address. */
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
