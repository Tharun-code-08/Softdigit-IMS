/**
 * What becomes of a link that Android hands to the app, before the router sees it (app/+native-intent). Pure, tested in system-path.test.ts.
 *
 * Every link goes on as it came, apart from two kinds. Something shared with the app comes as a link that no page has: components/ArrivalGuard looks at
 * what was shared. And a shortcut of the app's icon, tapped while the app is open, waits for the app lock and lies over the page that is open.
 */
/** The addresses of the shortcuts, as plugins/with-app-shortcuts gives them to Android. */
export const SHORTCUT_PAGES = ['/pos', '/search?app=inventory&scan=1', '/assistant'] as const;
export type ShortcutPage = (typeof SHORTCUT_PAGES)[number];

/** `path`: where the router goes, null for nowhere. */
export type LinkStep = { path: string | null; isShare?: true; page?: ShortcutPage };

type Pages = { index?: number; routes: readonly { name: string; state?: Pages }[] };
/** Whether a page is open in the app, in front or below others. `pages`: all that are open, as the router has them. */
export function isPageOpen(pages: Pages | undefined, name: string): boolean {
  let now: Pages | undefined = pages;
  while (now) {
    if (now.routes.some((route) => route.name === name)) return true;
    now = now.routes[now.index ?? now.routes.length - 1]?.state;
  }
  return false;
}

/** expo-sharing makes this address of a share: the scheme of the app, and its own name. */
const SHARE = /^(?:retailims:)?\/*expo-sharing\/?(?:[?#].*)?$/i;

/** `isFirst`: the app was opened by it. It then starts as always, so that an invitation or a step of the set-up comes first. */
export function linkStep(path: string, isFirst: boolean): LinkStep {
  if (SHARE.test(path)) return { path: isFirst ? '/' : null, isShare: true };
  if (isFirst) return { path };
  const page = SHORTCUT_PAGES.find((one) => path.replace(/^retailims:\/*/i, '/') === one);
  return page ? { path: null, page } : { path };
}
