import { useState } from 'react';
import type { PayrollRun } from '@/hooks/use-payroll';
import { getApiErrorCode } from '@/lib/api-error';
import { Banner } from '../../ui/basics';
import { Checkbox } from '../../ui/fields';

/** For a window with the yes to a run in review. `run`: as the page has it now, because something can change while the window is open. */
export function useOutOfDate(run: Pick<PayrollRun, 'outOfDate' | 'asksOutOfDate'>) {
  const [knowsIt, setKnowsIt] = useState(false);
  /** The server knows of a change that the page did not have yet. */
  const [isRefused, setRefused] = useState(false);
  const isOutOfDate = run.outOfDate === true || isRefused;
  return {
    /** Nothing has changed, or the person has said that they know it. */
    isReady: !isOutOfDate || knowsIt,
    /** What goes with the yes. A server that does not ask for it refuses the field. */
    sent: isOutOfDate && knowsIt && (run.asksOutOfDate === true || isRefused) ? { knowsOutOfDate: true as const } : {},
    /** Whether a refusal asks for the tick. Then the window stays open. */
    isAskedBy: (error: unknown): boolean => {
      if (getApiErrorCode(error) !== 'CHANGED_SINCE_REVIEW') return false;
      setRefused(true);
      setKnowsIt(false);
      return true;
    },
    question: isOutOfDate && (
      <>
        <Banner tone="warning" title="Something changed since the review, and it is not in these numbers." message={`${isRefused ? 'The run was not approved. ' : ''}To take it in, send the run back to draft first.`} />
        <Checkbox showLabel label="I know that" checked={knowsIt} onChange={setKnowsIt} />
      </>
    ),
  };
}
