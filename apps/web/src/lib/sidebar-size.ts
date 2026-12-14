/**
 * Sizes of the desktop sidebar. The mini sidebar is a fixed icon rail; the full one can be
 * dragged from its right edge to any width between the two limits, and that width is kept
 * on this device.
 */
export const SIDEBAR_MINI_WIDTH = 72;
export const SIDEBAR_DEFAULT_WIDTH = 240;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 360;
/** Dragging the edge left of this point folds the sidebar to mini; right of it opens it again. */
export const SIDEBAR_SNAP_TO_MINI = Math.round((SIDEBAR_MINI_WIDTH + SIDEBAR_MIN_WIDTH) / 2);
/** One arrow-key press on the resize handle. */
export const SIDEBAR_KEY_STEP = 16;

const SIDEBAR_WIDTH_KEY = 'softdigit:sidebar:width';

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

export function readSidebarWidth(): number {
  try {
    const stored = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    return stored === null ? SIDEBAR_DEFAULT_WIDTH : clampSidebarWidth(Number(stored));
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

export function saveSidebarWidth(width: number) {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clampSidebarWidth(width)));
  } catch {
    // Storage blocked: the width lasts until the page reloads.
  }
}
