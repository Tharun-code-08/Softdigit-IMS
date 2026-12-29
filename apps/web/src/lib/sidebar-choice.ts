/** Below this width the sidebar starts collapsed to icons, so tablets keep room for content. */
export const COMPACT_SIDEBAR_QUERY = '(max-width: 1023px)';
export function prefersCompactSidebar() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(COMPACT_SIDEBAR_QUERY).matches
    : false;
}

/**
 * The user's last menu-button choice (true = mini sidebar), kept on this device like
 * YouTube does. With no choice yet, tablets start mini and wider screens full.
 */
const SIDEBAR_MINI_KEY = 'softdigit:sidebar:mini';
export function readSidebarChoice(): boolean | null {
  try {
    const stored = localStorage.getItem(SIDEBAR_MINI_KEY);
    return stored === '1' ? true : stored === '0' ? false : null;
  } catch {
    return null;
  }
}
export function saveSidebarChoice(mini: boolean) {
  try {
    localStorage.setItem(SIDEBAR_MINI_KEY, mini ? '1' : '0');
  } catch {
    // Storage blocked: the choice lasts until the page reloads.
  }
}
