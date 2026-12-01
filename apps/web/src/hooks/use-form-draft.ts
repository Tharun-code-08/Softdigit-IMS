import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthStore } from '@/store/authStore';

/** How long after the last change the draft is written. */
const SAVE_DELAY_MS = 500;

type StoredDraft<T> = { value: T; savedAt: string };

function storageKey(formKey: string, userId?: string, companyId?: string | null) {
  return `softdigit:draft:${companyId ?? ''}:${userId ?? ''}:${formKey}`;
}

function read<T>(key: string): StoredDraft<T> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraft<T>;
    return parsed && typeof parsed === 'object' && 'value' in parsed ? parsed : null;
  } catch {
    return null;
  }
}

function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was saved either.
  }
}

export type FormDraft = {
  /** A saved draft was put back into the form when it opened. */
  restored: boolean;
  /** When the draft was last written, or null when nothing is saved. */
  savedAt: Date | null;
  /** Forget the draft, e.g. once the document is created or the form is cancelled. */
  clear: () => void;
  /** Forget the draft and put the form back to how it started. */
  discard: () => void;
  /**
   * Spread on the form's wrapper: drafts start once the person types or clicks in the form,
   * so defaults a form fills in by itself (today's date, the only plant) are not a draft.
   */
  bind: { onKeyDownCapture: () => void; onPointerDownCapture: () => void };
};

/**
 * Keeps a create form's contents as a draft on this device while it is being filled, so
 * leaving for another section (or reloading) and coming back brings the entries back.
 *
 * - `formKey` names the form (e.g. 'purchase-order'); pass null to switch drafts off, as in
 *   edit mode. Drafts are kept per person and organisation.
 * - `value` is everything the form holds; it must be plain JSON (no files).
 * - `onRestore` puts a saved draft back into the form; it runs once, when the form opens.
 *
 * Nothing is saved while the form still holds what it started with.
 */
export function useFormDraft<T>(formKey: string | null, value: T, onRestore: (draft: T) => void): FormDraft {
  const user = useAuthStore((s) => s.user);
  const key = formKey ? storageKey(formKey, user?.id, user?.companyId) : null;
  const [restored, setRestored] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const initial = useRef<string | null>(null);
  const checked = useRef<string | null>(null);
  // What the form held when the draft was last cleared: not saved again until it changes.
  const clearedSnapshot = useRef<string | null>(null);
  const touched = useRef(false);
  const [touchTick, setTouchTick] = useState(0);
  const restoreRef = useRef(onRestore);
  restoreRef.current = onRestore;

  // Once per form: remember what it started with, and put back a saved draft.
  useEffect(() => {
    if (!key || checked.current === key) return;
    checked.current = key;
    initial.current = JSON.stringify(value);
    clearedSnapshot.current = null;
    touched.current = false;
    const draft = read<T>(key);
    if (draft) {
      touched.current = true;
      restoreRef.current(draft.value);
      setRestored(true);
      setSavedAt(new Date(draft.savedAt));
    }
    // Look again if the effect re-runs (React's dev double run, or a new key): the page's own
    // mount reset runs again too, and the draft must be put back after it.
    return () => {
      checked.current = null;
    };
    // Only the key decides when to look again; value is read once on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const serialised = JSON.stringify(value);
  useEffect(() => {
    if (!key || checked.current !== key || !touched.current || serialised === clearedSnapshot.current) return;
    const timer = window.setTimeout(() => {
      if (serialised === initial.current) {
        remove(key);
        setSavedAt(null);
        return;
      }
      const at = new Date();
      try {
        localStorage.setItem(key, JSON.stringify({ value: JSON.parse(serialised), savedAt: at.toISOString() }));
        setSavedAt(at);
      } catch {
        // Storage full or blocked: the form still works, the draft just isn't kept.
      }
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [key, serialised, touchTick]);

  const clear = useCallback(() => {
    if (!key) return;
    clearedSnapshot.current = serialised;
    remove(key);
    setSavedAt(null);
    setRestored(false);
  }, [key, serialised]);

  const discard = useCallback(() => {
    if (!key) return;
    // Defaults the form fills in again by itself are not a draft: wait for the next edit.
    touched.current = false;
    remove(key);
    setSavedAt(null);
    setRestored(false);
    if (initial.current !== null) restoreRef.current(JSON.parse(initial.current) as T);
  }, [key]);

  const touch = useCallback(() => {
    if (touched.current) return;
    touched.current = true;
    setTouchTick((n) => n + 1);
  }, []);
  const bind = useMemo(() => ({ onKeyDownCapture: touch, onPointerDownCapture: touch }), [touch]);

  return { restored, savedAt, clear, discard, bind };
}
