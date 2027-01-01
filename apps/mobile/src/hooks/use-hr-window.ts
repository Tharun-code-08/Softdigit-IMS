import { useRef, useState } from 'react';
import { changedMeanwhile, mayBeSaved, NO_ANSWER, NO_PROBLEM, saveEnd, saveProblem, type SaveProblem } from '@/lib/hr/save-problem';

/** What is sent when the button of a window is pressed. Answers the sentence of a refusal, or with one for a field too, or nothing. */
export type HrWork = () => Promise<string | SaveProblem | null | undefined | void>;
export type HrSubmitOptions = {
  /** False: nothing is saved by it, the server only says what would come of it. */
  changes?: boolean;
};

type Refused = {
  problem: SaveProblem;
  /** An answer got lost or the server failed, so something can have been saved that this window does not know of. It stays until something was saved. */
  unknown: boolean;
  /** Who has changed the record since it was opened, in words. */
  changed: string | null;
};
export const NOT_REFUSED: Refused = { problem: NO_PROBLEM, unknown: false, changed: null };

/**
 * What every window of HR does when its button is pressed: it says what is missing, sends once, and shows what the server
 * says against it, at the field it names when that is one of `fields`. A form with more in it than a reason uses
 * hooks/use-hr-form, which stands on this. `names`: the own names of fields that the server calls something else.
 * `noAnswer`: what is said after a lost answer.
 */
export function useHrWindow(fields: readonly string[] = [], { names, noAnswer = NO_ANSWER }: { names?: Record<string, string>; noAnswer?: string } = {}) {
  const [refused, setRefused] = useState(NOT_REFUSED);
  const [sending, setSending] = useState(false);
  // A second quick tap comes before `sending` is drawn. It must not unlock the window while the first one is under way.
  const isSending = useRef(false);

  /** `missing`: what is wrong before anything is sent, by field. Answers whether it went through. */
  async function submit(missing: Record<string, string>, work: HrWork, { changes = true }: HrSubmitOptions = {}): Promise<boolean> {
    if (isSending.current) return false;
    const refuse = (problem: SaveProblem, more: Partial<Refused> = {}) => setRefused(({ unknown }) => ({ ...NOT_REFUSED, unknown, ...more, problem }));
    refuse({ fields: missing, window: '' });
    if (Object.keys(missing).length > 0) return false;
    isSending.current = true;
    setSending(true);
    try {
      const words = await work();
      if (words) {
        const stopped: SaveProblem = typeof words === 'string' ? { fields: {}, window: words } : words;
        refuse(stopped, stopped.mayBeSaved ? { unknown: true } : {});
      } else if (changes) setRefused(NOT_REFUSED);
      return !words;
    } catch (error) {
      const isLost = changes && saveEnd(error) === 'UNKNOWN';
      refuse(isLost ? { fields: {}, window: noAnswer } : saveProblem(error, fields, changes, names), { changed: changedMeanwhile(error), ...(changes && mayBeSaved(error) ? { unknown: true } : {}) });
      return false;
    } finally {
      isSending.current = false;
      setSending(false);
    }
  }

  return { ...refused, sending, submit, setRefused };
}
