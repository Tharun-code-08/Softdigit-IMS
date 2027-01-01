/**
 * The HR pages of this app that a notification can open, by their address on the website, each with what a link may say
 * about it (its query) and the values this app knows. An HR page that is not here opens on the website.
 */
const HR_PAGES: Record<string, Record<string, readonly string[]>> = {
  '/hr': {},
  '/hr/approvals': { for: ['owner'] },
};

/** Whether an address of the website belongs to HR. */
export function isHrLink(link: unknown): boolean {
  return typeof link === 'string' && /^\/hr(?:[/?#]|$)/.test(link.trim());
}

/** The page of this app for an HR address of the website, or null when it has none yet. */
export function hrRouteFor(link: string): string | null {
  const [address, query = ''] = link.trim().split('#')[0].split('?');
  const path = address.replace(/\/+$/, '');
  if (!Object.prototype.hasOwnProperty.call(HR_PAGES, path)) return null;
  const known = HR_PAGES[path];
  // Only what is known goes on, so that a link can never say anything else to a page.
  const kept = query
    .split('&')
    .map((part) => part.split('='))
    .filter(([name, value]) => Object.prototype.hasOwnProperty.call(known, name) && known[name].includes(value))
    .map(([name, value]) => `${name}=${value}`);
  return kept.length ? `${path}?${kept.join('&')}` : path;
}
