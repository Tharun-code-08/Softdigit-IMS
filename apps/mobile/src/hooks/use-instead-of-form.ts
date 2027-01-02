import { useEffect, useRef } from 'react';
import { insteadOfForm, type WhyNoForm } from '@/lib/kit/kept-form';
import type { SavePhase } from '@/lib/save-once';

/**
 * For a form that makes something of a record (hooks/use-create-form): what the page says in its place, or null while the form stays. A save
 * without an answer keeps the form there, whatever has become of the record. When it is too late for the form its draft goes.
 *
 *   const instead = useInsteadOfForm(form, { over: deliveryIsOver(order), isOffered, notHere: 'Delivery notes can’t be made here.' });
 *   if (instead) return <Screen><EmptyState message={instead} /></Screen>;
 */
export function useInsteadOfForm(form: { save: { phase: SavePhase }; isReady: boolean; startOver: () => Promise<void> }, why: WhyNoForm): string | null {
  const instead = insteadOfForm(form.save.phase, why);
  // Not before the draft has been looked for, or it would come back after that.
  const isGone = instead?.isOver === true && form.isReady;
  const startOver = useRef(form.startOver);
  startOver.current = form.startOver;
  useEffect(() => {
    if (isGone) void startOver.current();
  }, [isGone]);
  return instead?.text ?? null;
}
