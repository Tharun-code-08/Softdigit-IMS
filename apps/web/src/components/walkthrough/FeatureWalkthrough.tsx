import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useMeConfig } from '@/hooks/use-me-config';
import { sidebarItems } from '@/lib/simple-navigation';
import { markWalkthroughSeen, stepsFor, useWalkthroughStore, walkthroughSeen, type WalkthroughStep } from '@/lib/walkthrough';
import { useAuthStore } from '@/store/authStore';

const CARD_WIDTH = 340;
const GAP = 14;
const MARGIN = 12;

type Box = { top: number; left: number; width: number; height: number };

/** The on-screen box of a step's element, or null when it is missing, hidden or off screen. */
function targetBox(step: WalkthroughStep | undefined): Box | null {
  if (!step) return null;
  const selector = step.navId ? `[data-nav-id="${step.navId}"]` : step.target;
  if (!selector) return null;
  const element = document.querySelector(selector);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const offScreen = rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight;
  if (rect.width === 0 || rect.height === 0 || offScreen) return null;
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

/** Where the card goes: beside the element (right, else left), kept inside the window. */
function cardPosition(box: Box, cardHeight: number): { top: number; left: number } {
  const roomRight = window.innerWidth - (box.left + box.width) - GAP - MARGIN;
  const left = roomRight >= CARD_WIDTH ? box.left + box.width + GAP : Math.max(MARGIN, box.left - GAP - CARD_WIDTH);
  const centred = box.top + box.height / 2 - cardHeight / 2;
  const top = Math.min(Math.max(MARGIN, centred), Math.max(MARGIN, window.innerHeight - cardHeight - MARGIN));
  return { top, left };
}

/**
 * The guided walkthrough. It opens by itself the first time a user reaches the app,
 * and again whenever they choose "Take the tour". Each step highlights one area and
 * offers Skip and Next; finishing or skipping remembers the tour as seen.
 */
export function FeatureWalkthrough() {
  const user = useAuthStore((s) => s.user);
  const meConfig = useMeConfig();
  const { open, index, start, setIndex, close } = useWalkthroughStore();
  const steps = useMemo(() => stepsFor(sidebarItems(user, meConfig).map((item) => item.id)), [user, meConfig]);
  const step = steps[Math.min(index, steps.length - 1)];
  const last = index >= steps.length - 1;
  const [box, setBox] = useState<Box | null>(null);
  const [cardHeight, setCardHeight] = useState(220);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  // First visit: open once, a moment after the page has drawn its sidebar.
  useEffect(() => {
    if (!user?.id || open || walkthroughSeen(user.id)) return;
    const timer = window.setTimeout(() => start(), 600);
    return () => window.clearTimeout(timer);
  }, [user?.id, open, start]);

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
    close();
  }, [user?.id, close]);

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

  const pad = 6;
  const spot = box && { top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2 };
  const position = box ? cardPosition(box, cardHeight) : null;

  return (
    <div className="no-print fixed inset-0 z-[70]" data-testid="feature-walkthrough">
      {spot ? (
        // The highlighted element shows through; everything else is dimmed and not clickable.
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-xl ring-2 ring-primary transition-all duration-200"
          style={{ ...spot, boxShadow: '0 0 0 9999px rgb(15 23 42 / 0.55)' }}
          data-testid="walkthrough-spotlight"
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-slate-900/55" />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="fixed max-w-[calc(100vw-24px)] rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-2xl"
        style={position ? { width: CARD_WIDTH, top: position.top, left: position.left } : { width: CARD_WIDTH, top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }}
      >
        <p className="text-xs font-medium text-muted-foreground">Step {index + 1} of {steps.length}</p>
        <h2 id={titleId} className="mt-1 text-lg font-semibold text-foreground">{step.title}</h2>
        <p id={bodyId} className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
        <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
          {steps.map((s, i) => <span key={s.id} className={`h-1.5 rounded-full transition-all ${i === index ? 'w-5 bg-primary' : 'w-1.5 bg-border'}`} />)}
        </div>
        <div className="mt-5 flex items-center justify-between gap-3">
          <Button type="button" variant="ghost" onClick={finish}>Skip</Button>
          <Button ref={nextRef} type="button" onClick={next}>{last ? 'Finish' : 'Next'}</Button>
        </div>
      </div>
    </div>
  );
}
