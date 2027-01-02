import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { showToast } from '@/components/Toast';
import { fetchShops, shopKeys, type Shop } from '@/hooks/use-shops';
import { clearDraft, draftKey, readDraft, saveDraft, takesEarlierDraft } from '@/lib/form-draft';
import { isOnline } from '@/lib/network';
import { queryClient } from '@/lib/query-client';
import { leftOffKeys } from '@/lib/query-keys';
import { workStorage } from '@/lib/room';
import { useAuthStore } from '@/store/authStore';

const TOLD_AGAIN_AFTER_MS = 60_000;
let toldAt = 0;
/** What is typed is written at each pause, so this is not said each time. */
function tellNotKept(): void {
  if (Date.now() - toldAt < TOLD_AGAIN_AFTER_MS) return;
  toldAt = Date.now();
  showToast('This phone has no room left, so what you type is lost when you leave. Free some space.', 'error', 5000);
}

/** A Home says what was left half typed, and can be in front again before the last words are written. */
const tellHomes = () => void queryClient.invalidateQueries({ queryKey: leftOffKeys.all });

/** The open company's shops, from the saved copy or else the server; null when neither has them. */
async function openShopIds(): Promise<string[] | null> {
  try {
    const shops = queryClient.getQueryData<Shop[]>(shopKeys.lists()) ?? (isOnline() ? await fetchShops(10_000) : null);
    return shops ? shops.map((shop) => shop.id) : null;
  } catch {
    return null;
  }
}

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
 *
 * What is still waiting to be written is written when the screen closes, when
 * the form moves to another key and when the app is put away, so going back
 * straight after typing loses nothing.
 */
export function useFormDraft<T>(options: {
  key: string | null;
  value: T;
  isEmpty: (value: T) => boolean;
  restore: (value: T) => void;
}): {
  ready: boolean;
  restored: boolean;
  /** When the draft that was brought back had been written last. */
  savedAt: number | null;
  clear: () => Promise<void>;
  discard: () => Promise<void>;
} {
  const { key, value, isEmpty, restore } = options;
  // The key whose draft has been read: until then nothing is written over it.
  const [loaded, setLoaded] = useState<string | null>(null);
  const ready = key === null || loaded === key;
  const [restored, setRestored] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const valueRef = useRef(value);
  valueRef.current = value;
  const isEmptyRef = useRef(isEmpty);
  isEmptyRef.current = isEmpty;
  // After clear()/discard(), ignore state changes until the form is edited again.
  const suspended = useRef(false);
  const pending = useRef<{ key: string; serialized: string; isEmpty: (value: T) => boolean } | null>(null);

  const write = useCallback(() => {
    const waiting = pending.current;
    if (!waiting) return;
    pending.current = null;
    const current = JSON.parse(waiting.serialized) as T;
    if (waiting.isEmpty(current)) void clearDraft(workStorage, waiting.key).then(tellHomes);
    else void saveDraft(workStorage, waiting.key, current).then(tellHomes, tellNotKept);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRestored(false);
    setLoaded(null);
    if (!key) return;
    // A session an earlier version kept may not list the companies: not known is not one.
    const takes = (data: unknown) =>
      takesEarlierDraft(key, data, {
        workspaces: useAuthStore.getState().user?.workspaces?.length ?? Number.POSITIVE_INFINITY,
        shopIds: openShopIds,
        filled: () => !isEmptyRef.current(valueRef.current),
      });
    void readDraft<T>(workStorage, key, Date.now(), takes).then((draft) => {
      if (cancelled) return;
      if (draft !== null && !isEmptyRef.current(draft.data)) {
        restoreRef.current(draft.data);
        setRestored(true);
        setSavedAt(draft.savedAt);
      }
      setLoaded(key);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const serialized = JSON.stringify(value);
  useEffect(() => {
    if (!key || !ready || suspended.current) {
      if (key && ready) suspended.current = false;
      pending.current = null;
      return;
    }
    pending.current = { key, serialized, isEmpty: isEmptyRef.current };
    const timer = setTimeout(write, 400);
    return () => clearTimeout(timer);
  }, [key, ready, serialized, write]);

  // Leaving the screen or changing key writes what is still waiting.
  useEffect(() => write, [key, write]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') write();
    });
    return () => subscription.remove();
  }, [write]);

  const clear = useCallback(async () => {
    suspended.current = true;
    pending.current = null;
    setRestored(false);
    if (!key) return;
    await clearDraft(workStorage, key);
    tellHomes();
  }, [key]);

  return { ready, restored, savedAt: restored ? savedAt : null, clear, discard: clear };
}

/** Takes the kept draft of a form away once it can no longer be used, such as that of a change when its record cannot be changed any more. */
export function useDropDraft(form: string, isOver: boolean): void {
  const user = useAuthStore((s) => s.user);
  const key = draftKey(form, user);
  useEffect(() => {
    if (isOver && key) void clearDraft(workStorage, key).then(tellHomes);
  }, [isOver, key]);
}
