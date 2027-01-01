import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { moveDraft } from '@/lib/moved-draft';

/**
 * Brings a draft of an earlier version of the app to where its form looks for it now (lib/moved-draft). The form is drawn once this
 * answers true, as it looks for its draft when it opens.
 */
export function useMovedDraft(from: string, to: string | null): boolean {
  /** Where it was brought last. */
  const [movedTo, setMovedTo] = useState<string | null>(null);
  useEffect(() => {
    if (to === null) return;
    let isOver = false;
    void moveDraft(AsyncStorage, from, to).then(() => {
      if (!isOver) setMovedTo(to);
    });
    return () => {
      isOver = true;
    };
  }, [from, to]);
  return movedTo === to;
}
