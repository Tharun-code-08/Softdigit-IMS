/**
 * The SoftDigit web app's address (VITE_WEB_URL), for links such as "activate support access there". Only an http or
 * https address is used; anything else counts as not set.
 */
export function webAppUrl(path = '', raw: string | undefined = import.meta.env.VITE_WEB_URL as string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return new URL(path, url).toString();
  } catch {
    return null;
  }
}
