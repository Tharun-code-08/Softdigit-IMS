import { useRef, useState } from 'react';
import { NO_PROBLEM, saveProblem } from '@/lib/hr/save-problem';

/** What is sent when the button of a window is pressed. Answers the sentence of a refusal, or nothing. */
type Work = () => Promise<string | null | undefined | void>;

/**
 * What every window of HR does when its button is pressed: it says what is missing, sends once, and shows what the server
 * says against it, at the field it names when that is one of `fields`.
 */
export function useHrWindow(fields: readonly string[] = []) {
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [sending, setSending] = useState(false);
  // A second quick tap comes before `sending` is drawn. It must not unlock the window while the first one is under way.
  const isSending = useRef(false);

  /** `missing`: what is wrong before anything is sent, by field. `changes` false: nothing is saved by it. */
  async function submit(missing: Record<string, string>, work: Work, { changes = true }: { changes?: boolean } = {}): Promise<void> {
    if (isSending.current) return;
    setProblem({ fields: missing, window: '' });
    if (Object.keys(missing).length > 0) return;
    isSending.current = true;
    setSending(true);
    try {
      const refused = await work();
      if (refused) setProblem({ fields: {}, window: refused });
    } catch (error) {
      setProblem(saveProblem(error, fields, changes));
    } finally {
      isSending.current = false;
      setSending(false);
    }
  }

  return { problem, sending, submit };
}
