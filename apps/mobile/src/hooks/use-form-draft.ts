import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearDraft, loadDraft, saveDraft } from '@/lib/form-draft';

/**
 * Keeps a form's state in device storage while it is being filled in.
 *
 * - On mount, a saved draft is handed to `restore` once.
 * - While `value` is not empty it is saved (debounced); an empty form removes
 *   the draft.
 * - Call `clear()` after a successful submit, or `discard()` to throw the
 *   restored draft away.
 *
 * Pass `key = null` to turn it off (signed out, or a mode that should not be
 * drafted).
 */
export function useFormDraft<T>(options: {
  key: string | null;
  value: T;
  isEmpty: (value: T) => boolean;
  restore: (value: T) => void;
}): { ready: boolean; restored: boolean; clear: () => Promise<void>; discard: () => Promise<void> } {
  const { key, value, isEmpty, restore } = options;
  const [ready, setReady] = useState(key === null);
  const [restored, setRestored] = useState(false);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const isEmptyRef = useRef(isEmpty);
  isEmptyRef.current = isEmpty;
  // After clear()/discard(), ignore state changes until the form is edited again.
  const suspended = useRef(false);

  useEffect(() => {
    let cancelled = false;
    if (!key) {
      setReady(true);
      return;
    }
    setReady(false);
    void loadDraft<T>(AsyncStorage, key).then((draft) => {
      if (cancelled) return;
      if (draft !== null && !isEmptyRef.current(draft)) {
        restoreRef.current(draft);
        setRestored(true);
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const serialized = JSON.stringify(value);
  useEffect(() => {
    if (!key || !ready) return;
    if (suspended.current) {
      suspended.current = false;
      return;
    }
    const timer = setTimeout(() => {
      const current = JSON.parse(serialized) as T;
      if (isEmptyRef.current(current)) void clearDraft(AsyncStorage, key);
      else void saveDraft(AsyncStorage, key, current);
    }, 400);
    return () => clearTimeout(timer);
  }, [key, ready, serialized]);

  const clear = useCallback(async () => {
    suspended.current = true;
    setRestored(false);
    if (key) await clearDraft(AsyncStorage, key);
  }, [key]);

  return { ready, restored, clear, discard: clear };
}
