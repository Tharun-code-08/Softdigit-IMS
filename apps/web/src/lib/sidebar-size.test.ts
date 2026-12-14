import { beforeEach, describe, expect, it } from 'vitest';
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_SNAP_TO_MINI, clampSidebarWidth, readSidebarWidth, saveSidebarWidth } from './sidebar-size';

describe('sidebar size', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the width between 200 and 360 pixels', () => {
    expect(clampSidebarWidth(120)).toBe(200);
    expect(clampSidebarWidth(287.6)).toBe(288);
    expect(clampSidebarWidth(1200)).toBe(360);
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH);
  });

  it('remembers the width on this device and ignores junk', () => {
    expect(readSidebarWidth()).toBe(240);
    saveSidebarWidth(300);
    expect(readSidebarWidth()).toBe(300);
    localStorage.setItem('softdigit:sidebar:width', 'wide');
    expect(readSidebarWidth()).toBe(240);
    localStorage.setItem('softdigit:sidebar:width', '9000');
    expect(readSidebarWidth()).toBe(360);
  });

  it('folds to mini halfway between the rail and the narrowest full sidebar', () => {
    expect(SIDEBAR_SNAP_TO_MINI).toBe(136);
  });
});
