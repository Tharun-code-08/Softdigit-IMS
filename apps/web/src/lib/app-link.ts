/**
 * Links from the website into the SoftdigitIMS phone app (mobile roadmap P8). Android only for
 * now: an `intent://` link names this app's package, so no other app that claims the same
 * `retailims://` scheme can receive what it carries (an invitation token). Without the app
 * installed, the browser stays on the fallback page.
 */
export const ANDROID_APP_PACKAGE = 'com.softdigit.retailims';
const APP_SCHEME = 'retailims';

export function isAndroidPhone(userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return /Android/i.test(userAgent);
}

/** `intent://invite?token=…#Intent;scheme=retailims;package=…;S.browser_fallback_url=…;end` */
export function androidAppLink(path: string, params: Record<string, string>, fallbackUrl: string): string {
  const query = new URLSearchParams(params).toString();
  return `intent://${path}${query ? `?${query}` : ''}#Intent;scheme=${APP_SCHEME};package=${ANDROID_APP_PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`;
}
