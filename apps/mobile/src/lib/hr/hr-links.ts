import { DAY, ID, MONTH, PERSON_AND_DAY } from '@/lib/hr/address';
import { HR_APPROVAL_KINDS } from '@/lib/hr/approval-counts';
import { HR_HISTORY_KINDS } from '@/lib/hr/history-types';
import { OPEN_KINDS } from '@/lib/hr/month-types';
import { NOTICE_STATES } from '@/lib/hr/notice-types';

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
  // Of the record of a person this app has what was changed.
  { address: /^\/hr\/employees\/([A-Za-z0-9-]{1,64})$/, route: (ask, id) => (ask('tab', ['history']) ? withQuery('/hr/history', { person: id }) : null) },
  { address: /^\/hr\/history$/, route: (ask) => withQuery('/hr/history', { kind: ask('kind', HR_HISTORY_KINDS), from: ask('from', DAY), to: ask('to', DAY) }) },
  { address: /^\/hr\/setup$/, route: (ask) => withQuery('/hr/setup', { show: ask('show', ['Still open']) && 'open' }) },
];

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
