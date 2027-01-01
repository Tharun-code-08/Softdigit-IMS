import { useState } from 'react';
import type { HrWork } from '@/hooks/use-hr-window';
import { refusalDetails } from '@/lib/errors';

/**
 * For a window that asks why only when a day is over. Around midnight the server can already have the next day, and then asks for
 * a reason that the window did not: `asked` stays true from then on. `watch`: around what is sent.
 */
export function useHrReasonAsked() {
  const [asked, setAsked] = useState(false);
  const watch = (work: HrWork): HrWork => async () => {
    try {
      return await work();
    } catch (error) {
      if (refusalDetails(error).field === 'reason') setAsked(true);
      throw error;
    }
  };
  return { asked, watch };
}
