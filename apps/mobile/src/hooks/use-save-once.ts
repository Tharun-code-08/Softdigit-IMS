import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '@/api/client';
import { showToast } from '@/components/Toast';
import { saveCheck } from '@/contracts/start';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { answerOf } from '@/lib/answer-check';
import { haptics } from '@/lib/haptics';
import { isOnline } from '@/lib/network';
import { newSaveKey } from '@/lib/save-key';
import { readCheck, SaveOnce, saveRecordKey, type SaveCheck, type Saved, type SaveEnd, type SaveState } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

/** A short question: on a dead link it must not keep the form waiting as long as a save may. */
const CHECK_TIMEOUT_MS = 10_000;

/** Asks the server what became of a key. Only the current company and the person's own saves. */
export async function checkSave(key: string): Promise<SaveCheck> {
  const res = await api.get(`/saves/${encodeURIComponent(key)}`, { timeout: CHECK_TIMEOUT_MS });
  return readCheck(answerOf(saveCheck, res.data));
}

export type SaveOnceHandle<B, R> = SaveState<B> & {
  /** False until an unfinished save has been looked for: keep the save button off till then. */
  ready: boolean;
  /** A request is out. */
  busy: boolean;
  /** The form must not be edited: still loading, being sent, not known yet, or saved. */
  locked: boolean;
  submit: (body: B) => Promise<SaveEnd<R>>;
  resend: () => Promise<SaveEnd<R>>;
  check: () => Promise<SaveEnd<R>>;
  startNew: () => Promise<void>;
  again: () => void;
  adoptKey: (key: unknown) => void;
  clearRefusal: () => void;
};

/**
 * Saving once, for every create or money screen (rules in lib/save-once):
 *
 *   const save = useSaveOnce({ form: `payment:${docId}`, send: (body, key) => api.post(path, body, { headers: idempotencyHeaders(key) }), onSaved });
 *   save.submit(body);                 // saved, refused (save.refusal) or not known yet (save.unknown)
 *   <UnknownSavePanel save={save} />   // Check, Save again, Start a new one
 *
 * `form` names the form and the record it is about; with null nothing is kept on the phone.
 * Put query invalidations in `send` or `onSaved`: `onSaved` also runs when "Check" finds the save.
 */
export function useSaveOnce<B, R>(options: {
  form: string | null;
  send: (body: B, key: string) => Promise<R>;
  /**
   * `screenOpen` is false once the person is no longer on the screen that asked (left, or behind another screen or tab):
   * a save can be found after that, and must not move them then. Ask it right before navigating; everything else is
   * still done, as the save record is gone. A screen that stays mounted then stays locked; one that has emptied its
   * form may call `again()` to take the next entry.
   */
  onSaved?: (saved: Saved<R>, screenOpen: () => boolean) => void | Promise<void>;
  /** The screen shows a refusal itself, so no message pops up. */
  quiet?: boolean;
  /** A refusal keeps the save on the phone instead of dropping it (a sale set aside). */
  keepRefused?: boolean;
}): SaveOnceHandle<B, R> {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  const recordKey = saveRecordKey(companyId, userId, options.form);
  const latest = useRef(options);
  latest.current = options;
  const screenOpen = useScreenOpen();

  const engine = useMemo(
    () =>
      new SaveOnce<B, R>({
        storage: AsyncStorage,
        recordKey,
        send: (body, key) => latest.current.send(body, key),
        check: checkSave,
        makeKey: newSaveKey,
        isOnline,
        onSaved: (saved) => latest.current.onSaved?.(saved, screenOpen),
        keepRefused: latest.current.keepRefused,
      }),
    // `screenOpen` never changes: a new engine would lose a save on its way.
    [recordKey, screenOpen],
  );
  const state = useSyncExternalStore(engine.subscribe, engine.getState);
  useEffect(() => {
    void engine.load();
  }, [engine]);

  const actions = useMemo(() => {
    const told = async (end: Promise<SaveEnd<R>>) => {
      const result = await end;
      if (result.end === 'refused' && !latest.current.quiet) showToast(result.refusal.message, 'error', 4000);
      else if (result.end === 'unknown') haptics.warning();
      return result;
    };
    return {
      submit: (body: B) => told(engine.submit(body)),
      resend: () => told(engine.resend()),
      check: () => told(engine.check()),
      startNew: () => engine.startNew(),
      again: () => engine.again(),
      adoptKey: (key: unknown) => engine.adoptKey(key),
      clearRefusal: () => engine.clearRefusal(),
    };
  }, [engine]);

  return {
    ...state,
    ...actions,
    ready: state.phase !== 'loading',
    busy: state.phase === 'sending' || state.phase === 'checking',
    locked: state.phase !== 'ready',
  };
}
