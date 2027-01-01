/**
 * The CRM pages of this app, by their address on the website: the links of notices and pushes. crm-links.test.ts holds the
 * routes to the files in app/(app)/crm. An address that is not here opens on the website.
 */
const ID = '([A-Za-z0-9-]{1,64})';
const PAGES: readonly { address: RegExp; route: (id: string, asked: string) => string }[] = [
  { address: /^\/crm\/my-day$/, route: (_id, asked) => (/(^|&)view=tasks(&|$)/.test(asked) ? '/crm/tasks' : '/crm') },
  { address: /^\/crm\/leads$/, route: (_id, asked) => (/(^|&)view=mine(&|$)/.test(asked) ? '/crm/leads?view=mine' : '/crm/leads') },
  { address: /^\/crm\/leads\/new$/, route: () => '/crm/lead-new' },
  { address: new RegExp(`^/crm/leads/${ID}$`), route: (id) => leadPage(id) },
  { address: /^\/crm\/deals$/, route: () => '/crm/deals' },
  { address: new RegExp(`^/crm/deals/${ID}$`), route: (id) => dealPage(id) },
  { address: /^\/crm\/inbox$/, route: () => '/crm/inbox' },
  { address: new RegExp(`^/crm/inbox/${ID}$`), route: (id) => chatPage(id) },
];

export const leadPage = (id: string) => `/crm/lead?id=${encodeURIComponent(id)}`;
/** Opens the question how a call went, for when the person comes back from the dialler. */
export const leadCallPage = (id: string) => `${leadPage(id)}&call=1`;
export const dealPage = (id: string) => `/crm/deal?id=${encodeURIComponent(id)}`;
export const chatPage = (id: string) => `/crm/chat?id=${encodeURIComponent(id)}`;

export const isCrmLink = (link: unknown): link is string => typeof link === 'string' && /^\/crm(?:[/?#]|$)/.test(link);

export function crmRouteFor(link: string): string | null {
  const [address, asked = ''] = link.trim().split('#')[0].split('?');
  const path = address.length > 1 ? address.replace(/\/$/, '') : address;
  for (const { address: pattern, route } of PAGES) {
    const found = pattern.exec(path);
    if (found) return route(found[1] ?? '', asked);
  }
  return null;
}
