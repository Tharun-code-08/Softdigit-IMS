import { useEffect, useRef, useState } from 'react';
import { showToast } from '@/components/Toast';

/** How long the buttons that send at once rest after the rows have moved, or after a window over them has closed. */
const REST_MS = 500;
/** Long enough to read a refusal on another page. */
const REFUSAL_MS = 8_000;

/**
 * A finger that is already on its way would hit the button of something else: rows close up when one goes, and they lie right
 * under the buttons of a window that closes. `moved`: another value whenever the page is drawn anew.
 */
export function useRest(moved: unknown) {
  const movedAt = useRef(0);
  const rest = () => {
    movedAt.current = Date.now();
  };
  useEffect(() => {
    movedAt.current = Date.now();
  }, [moved]);
  return { rest, isResting: () => Date.now() - movedAt.current < REST_MS };
}

/** `about`: what was sent. `problem`: why it was refused. */
export type HrRefusal = { about: string; problem: string };

/**
 * What was sent without a window and was refused, to be shown one after the other (components/hr/HrRefusalSheet). Whoever has
 * left the page meanwhile is told too, or they would take it for done. `page`: its name, for them.
 */
export function useHrRefusals(page: string) {
  const [refusals, setRefusals] = useState<HrRefusal[]>([]);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  return {
    refusal: refusals[0] ?? null,
    refuse: (about: string, problem: string) => {
      if (isHere.current) setRefusals((now) => [...now, { about, problem }]);
      else showToast(`${page}: ${problem}`, 'error', REFUSAL_MS);
    },
    next: () => setRefusals((now) => now.slice(1)),
  };
}
