import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from '@/components/ui/icons';
import { api } from '@/api/client';
import { fetchMeConfig } from '@/api/me-config';
import { Button } from '@/components/ui/button';
import { useMeConfig } from '@/hooks/use-me-config';
import { markWalkthroughSeen, stepsOnPage, useWalkthroughStore, walkthroughSeen, type WalkthroughStep } from '@/lib/walkthrough';
import { useAuthStore } from '@/store/authStore';

const CARD_WIDTH = 300;
const GAP = 14;
const MARGIN = 12;
/** How far down a tall target (the menu) the card points. */
const ANCHOR = 120;

type Box = { top: number; left: number; width: number; height: number };

/** The on-screen box of a step's element, or null when it is missing, hidden or off screen. */
function targetBox(step: WalkthroughStep | undefined): Box | null {
  if (!step) return null;
  const element = document.querySelector(step.target);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const offScreen = rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight;
  if (rect.width === 0 || rect.height === 0 || offScreen) return null;
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

type Position = { top: number; left: number; arrow: 'left' | 'right'; arrowTop: number };

/** Where the card goes: beside the element (right, else left), kept inside the window, with its arrow on the element. */
function cardPosition(box: Box, cardHeight: number): Position {
  const roomRight = window.innerWidth - (box.left + box.width) - GAP - MARGIN;
  const onRight = roomRight >= CARD_WIDTH;
  const left = onRight ? box.left + box.width + GAP : Math.max(MARGIN, box.left - GAP - CARD_WIDTH);
  const anchor = box.top + Math.min(box.height / 2, ANCHOR);
  const top = Math.min(Math.max(MARGIN, anchor - cardHeight / 2), Math.max(MARGIN, window.innerHeight - cardHeight - MARGIN));
  const arrowTop = Math.min(Math.max(18, anchor - top), Math.max(18, cardHeight - 18));
  return { top, left, arrow: onRight ? 'left' : 'right', arrowTop };
}

/** Users already saved in this page load, so one visit writes once. */
const savedToAccount = new Set<string>();

function saveSeenToAccount(userId: string | undefined, companyId: string | null | undefined): void {
  // Platform accounts have no company to keep preferences under; the browser remembers for them.
  if (!userId || !companyId || savedToAccount.has(userId)) return;
  savedToAccount.add(userId);
  api.put('/me/preferences/ui', { walkthroughSeen: true }).catch(() => savedToAccount.delete(userId));
}

/** What the account says now; null when it cannot be read, and then the tour stays closed. */
async function seenAccordingToAccount(userId: string): Promise<boolean | null> {
  try {
    const { data } = await fetchMeConfig(userId, null);
    return data.preferences?.ui?.walkthroughSeen === true;
  } catch {
    return null;
  }
}

/**
 * The guided walkthrough. It opens by itself once, the first time a user reaches the app,
 * and after that only when they choose "Take the tour". Each step is a small card pointing
 * at one area; End tour, the close button, Escape or a click outside closes it. It counts as seen as soon as it opens by itself, and that is saved
 * to the account, so a reload, another browser or another device does not show it again.
 */
export function FeatureWalkthrough() {
  const user = useAuthStore((s) => s.user);
  const meConfig = useMeConfig();
  const { open, index, start, setIndex, close } = useWalkthroughStore();
  const steps = useMemo(() => (open ? stepsOnPage() : []), [open]);
  const step = steps[Math.min(index, steps.length - 1)];
  const last = index >= steps.length - 1;
  const [box, setBox] = useState<Box | null>(null);
  const [cardHeight, setCardHeight] = useState(160);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  const configLoaded = meConfig !== null;
  const seenOnAccount = meConfig?.preferences?.ui?.walkthroughSeen === true;

  // First visit: open once, a moment after the page has drawn its sidebar.
  useEffect(() => {
    if (!user?.id) return;
    if (seenOnAccount) {
      markWalkthroughSeen(user.id);
      return;
    }
    if (walkthroughSeen(user.id)) {
      // Seen on this browser before the account remembered it.
      if (configLoaded) saveSeenToAccount(user.id, user.companyId);
      return;
    }
    if (open) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      // The /me/config kept from an earlier visit can be older than a tour seen elsewhere, so ask again.
      if (user.companyId) {
        const seen = await seenAccordingToAccount(user.id);
        if (seen) markWalkthroughSeen(user.id);
        if (seen !== false || cancelled) return;
      }
      markWalkthroughSeen(user.id);
      saveSeenToAccount(user.id, user.companyId);
      start();
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [user?.id, user?.companyId, configLoaded, seenOnAccount, open, start]);

  const measure = useCallback(() => {
    setBox(targetBox(step));
    if (cardRef.current) setCardHeight(cardRef.current.offsetHeight);
  }, [step]);

  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, measure]);

  useEffect(() => {
    if (open) nextRef.current?.focus();
  }, [open, index]);

  const finish = useCallback(() => {
    markWalkthroughSeen(user?.id);
    saveSeenToAccount(user?.id, user?.companyId);
    close();
  }, [user?.id, user?.companyId, close]);

  const next = useCallback(() => {
    if (last) finish();
    else setIndex(index + 1);
  }, [last, finish, setIndex, index]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, finish]);

  if (!open || !step) return null;

  // Kept inside the window: the menu already reaches its edges.
  const pad = 6;
  const spot = box && {
    top: Math.max(0, box.top - pad),
    left: Math.max(0, box.left - pad),
    width: Math.min(window.innerWidth, box.left + box.width + pad) - Math.max(0, box.left - pad),
    height: Math.min(window.innerHeight, box.top + box.height + pad) - Math.max(0, box.top - pad),
  };
  const position = box ? cardPosition(box, cardHeight) : null;

  return (
    <div className="no-print fixed inset-0 z-[70]" data-testid="feature-walkthrough" onClick={(event) => { if (event.target === event.currentTarget) finish(); }}>
      {spot ? (
        // The highlighted element shows through; everything else is lightly dimmed.
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-lg ring-2 ring-white/80 transition-all duration-200"
          style={{ ...spot, boxShadow: '0 0 0 9999px rgb(15 23 42 / 0.35)' }}
          data-testid="walkthrough-spotlight"
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-slate-900/35" onClick={finish} />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="fixed max-w-[calc(100vw-24px)] rounded-lg border border-border bg-card p-4 text-card-foreground shadow-xl"
        style={position ? { width: CARD_WIDTH, top: position.top, left: position.left } : { width: CARD_WIDTH, top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }}
      >
        {position && (
          <span
            aria-hidden="true"
            data-testid="walkthrough-arrow"
            data-side={position.arrow}
            className={`absolute h-3 w-3 -translate-y-1/2 rotate-45 border-border bg-card ${position.arrow === 'left' ? '-left-[7px] border-b border-l' : '-right-[7px] border-r border-t'}`}
            style={{ top: position.arrowTop }}
          />
        )}
        <button type="button" aria-label="Close tour" onClick={finish} className="absolute right-2 top-2 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X size={16} aria-hidden="true" />
        </button>
        <h2 id={titleId} className="pr-7 text-sm font-semibold text-foreground">{step.title}</h2>
        <p id={bodyId} className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
        <div className="mt-4 flex items-center justify-between gap-3">
          {last ? <span /> : <Button type="button" variant="outline" size="sm" onClick={finish}>End tour</Button>}
          <span className="text-xs text-muted-foreground">{steps.length > 1 && `${index + 1} of ${steps.length}`}</span>
          <Button ref={nextRef} type="button" size="sm" onClick={next}>{last ? 'Done' : 'Continue'}</Button>
        </div>
      </div>
    </div>
  );
}
