import { useState } from 'react';
import { showToast } from '@/components/Toast';
import { handBack } from '@/hooks/use-customer-returns';
import { useSaveOnce } from '@/hooks/use-save-once';
import type { HandBackBody } from '@/lib/bill-return';

/**
 * Money handed back for a return, recorded once (hooks/use-save-once). The save belongs to the page of the return and not to its
 * window (components/HandBackSheet): without an answer the page says so and asks, also when nothing more can be handed back by then.
 *
 * `onRecorded`: the return, its credit and the till are read again.
 */
export function useHandBack(returnId: string, onRecorded: () => void) {
  const [isOpen, setOpen] = useState(false);
  const save = useSaveOnce<HandBackBody, { id: string }>({
    form: `customer-refund:${returnId}`,
    // The refusal stands over the button.
    quiet: true,
    send: (body, key) => handBack(returnId, body, key),
    onSaved: () => {
      setOpen(false);
      onRecorded();
      save.again();
      showToast('Recorded as handed back');
    },
  });
  return { save, isOpen, open: () => setOpen(true), close: () => setOpen(false) };
}
export type HandBack = ReturnType<typeof useHandBack>;
