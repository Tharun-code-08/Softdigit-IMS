import { useCallback, useEffect, useRef } from 'react';
import { Keyboard } from 'react-native';
import { hideToast, showToastAction } from '@/components/Toast';

/**
 * Something is taken out of a form at once, and the message about it offers it back for some seconds:
 *
 *   const offerUndo = useUndo(editable);
 *   onChange(withoutLine(lines, line.key));
 *   offerUndo('Item removed', () => …);
 *
 * The offer goes once the form can no longer be changed, and with the form itself: there is nothing to put it back into then.
 */
export function useUndo(isOffered = true): (words: string, undo: () => void) => void {
  const message = useRef<number | null>(null);
  useEffect(() => {
    if (!isOffered) return;
    return () => {
      if (message.current !== null) hideToast(message.current);
    };
  }, [isOffered]);
  return useCallback((words: string, undo: () => void) => {
    // It would lie over the message.
    Keyboard.dismiss();
    message.current = showToastAction(words, { label: 'Undo', onPress: undo });
  }, []);
}
