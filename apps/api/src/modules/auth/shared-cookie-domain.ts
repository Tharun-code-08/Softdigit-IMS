/**
 * The registrable domain the app and the landing page share, for a cookie both must see:
 * the app's host without its first label (app.example.com → example.com), when the request
 * comes from that domain or one of its subdomains. Null for localhost, IP addresses, an app
 * host with fewer than three labels, or a request from anywhere else (the cookie stays host-only).
 */
export function sharedCookieDomain(appBaseUrl: string | undefined, requestHost: string | undefined): string | null {
  if (!appBaseUrl || !requestHost) return null;
  let appHost: string;
  try {
    appHost = new URL(appBaseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  const host = requestHost.toLowerCase();
  if (appHost === 'localhost' || /^[\d.]+$/.test(appHost) || appHost.includes(':')) return null;
  const labels = appHost.split('.');
  if (labels.length < 3) return null;
  const parent = labels.slice(1).join('.');
  return host === parent || host.endsWith(`.${parent}`) ? parent : null;
}
