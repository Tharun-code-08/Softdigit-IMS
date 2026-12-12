import { create } from 'zustand';

/**
 * The first-run walkthrough: three short steps (the menu, the other apps, the assistant),
 * not a page-by-page tour, so a new person is back to work in a few seconds. A step whose
 * element is off screen (the closed mobile menu) shows as a centred card.
 */
export type WalkthroughStep = {
  id: string;
  title: string;
  body: string;
  /** CSS selector of the element to highlight. */
  target: string;
};

export const WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to SoftdigitIMS',
    body: 'Your products, stock, buying, selling and people are all in this menu.',
    target: 'aside.simple-sidebar',
  },
  {
    id: 'apps',
    title: 'Accounting and reports',
    body: 'Switch to Accounting, Reports or Compliance from here.',
    target: '.erp-launcher-trigger',
  },
  {
    id: 'ai',
    title: 'Ask AI',
    body: 'Ask in plain words, like “what is low on stock?”, and get an answer from your own data.',
    target: '[data-tour="ai-assistant"]',
  },
];

/** The steps to show on this page: the first always, the others only if what they point at is there. */
export function stepsOnPage(): WalkthroughStep[] {
  return WALKTHROUGH_STEPS.filter((step, i) => i === 0 || document.querySelector(step.target) !== null);
}

const SEEN_KEY = 'softdigit:walkthrough:v1';

/** Whether this user finished or skipped the tour on this device. */
export function walkthroughSeen(userId: string | null | undefined): boolean {
  if (!userId) return true;
  try {
    return localStorage.getItem(`${SEEN_KEY}:${userId}`) === 'done';
  } catch {
    // Storage blocked: don't keep opening the tour on every page.
    return true;
  }
}

export function markWalkthroughSeen(userId: string | null | undefined): void {
  if (!userId) return;
  try {
    localStorage.setItem(`${SEEN_KEY}:${userId}`, 'done');
  } catch {
    // Storage blocked: the tour simply may show again next time.
  }
}

/**
 * Open state and position of the tour. A store, not component state, so the tour keeps
 * its place when a page change remounts the layout.
 */
export const useWalkthroughStore = create<{
  open: boolean;
  index: number;
  start: () => void;
  setIndex: (index: number) => void;
  close: () => void;
}>((set) => ({
  open: false,
  index: 0,
  start: () => set({ open: true, index: 0 }),
  setIndex: (index) => set({ index }),
  close: () => set({ open: false, index: 0 }),
}));
