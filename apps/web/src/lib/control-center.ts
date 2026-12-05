/**
 * The SoftDigit Control Center (apps/admin) address, from VITE_ADMIN_URL. Only an http(s) address is used, so a bad
 * value never becomes a link; without one, nothing points there.
 */
export function controlCenterUrl(raw: string | undefined = import.meta.env.VITE_ADMIN_URL): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin + url.pathname.replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}
