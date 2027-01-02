import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { ownerOf } from '@/lib/auth/session-rules';
import { describeError } from '@/lib/errors';
import { isOnline, onReconnect } from '@/lib/network';
import { isClearNo, isNetworkError } from '@/lib/saved-products';
import { onDocumentsSent } from '@/lib/warehouse-queue';
import { COPY_PARTS, type CopyPart } from '@/lib/work-copy';
import { partsOf, updateWorkCopy } from '@/lib/work-copy-read';
import { workCopy } from '@/lib/work-copy-store';
import { useAuthStore } from '@/store/authStore';

/** The work copy for a page that shows something of it: read from the phone if nobody has, and drawn anew when it changes. `version` is another one then. */
export function useWorkCopy() {
  const owner = useAuthStore((s) => ownerOf(s.user));
  useEffect(() => void workCopy.open(), [owner]);
  const version = useSyncExternalStore(workCopy.subscribe, () => workCopy.version);
  return { copy: workCopy, version };
}

type Reading = { data: unknown; error: unknown; failureReason: unknown };
/**
 * Whether the server has given no answer yet to a reading that has nothing to show: then the page goes on with what is on the phone, after the first try
 * already. It stays so while it is tried again, and when the server then fails, or a form would lose its ground each time. `of`: what is read, such as the
 * id of an order.
 */
export function useNoAnswer({ data, error, failureReason }: Reading, of: string): boolean {
  const [lost, setLost] = useState('');
  const isNow = data === undefined && isNetworkError(failureReason ?? error);
  useEffect(() => {
    if (isNow) setLost(of);
  }, [isNow, of]);
  if (data !== undefined || isClearNo(error)) return false;
  return isNow || (of !== '' && lost === of);
}

/** By then the first page is drawn: the copy is large to read. */
const DRAWN_MS = 1_000;
/** As somebody opens the app they want something, and the copy can wait for that. */
const SETTLED_MS = 15_000;

/** Keeps the work copy up to date: a while after the app has come to the front with a signal, whatever is old by then, and the orders after a receipt was sent. */
export function useKeepWorkCopy(): void {
  const user = useAuthStore((s) => s.user);
  const settings = useMobileConfig({ passive: true }).data;
  const latest = useRef({ user, settings });
  latest.current = { user, settings };
  const hasSettings = settings !== undefined;
  useEffect(() => {
    let waiting: ReturnType<typeof setTimeout> | undefined;
    let known: readonly CopyPart[] = [];
    const update = (parts?: readonly CopyPart[]) => {
      const { user: who, settings: rules } = latest.current;
      // Nobody has asked for it, so nobody is told when it fails.
      if (who && rules && isOnline()) void updateWorkCopy({ user: who, settings: rules, parts }).catch(() => undefined);
    };
    const stop = () => clearTimeout(waiting);
    const soon = () => {
      stop();
      waiting = setTimeout(() => update(), SETTLED_MS);
    };
    const opening = setTimeout(() => void workCopy.open(), DRAWN_MS);
    if (AppState.currentState === 'active') soon();
    const subscription = AppState.addEventListener('change', (state) => (state === 'active' ? soon() : stop()));
    const stopListening = [
      onReconnect(soon),
      onDocumentsSent(() => update(['orders'])),
      // Something has come in or was ordered on this phone. Nothing is told when a reading fails, so this ends.
      workCopy.subscribe(() => {
        if (workCopy.isMarkedOld('orders')) update(['orders']);
        // The rest can wait a little, and is asked for once: a part that cannot be read stays old.
        const old = COPY_PARTS.filter((part) => part !== 'orders' && workCopy.isMarkedOld(part));
        if (old.some((part) => !known.includes(part))) soon();
        known = old;
      }),
    ];
    return () => {
      clearTimeout(opening);
      stop();
      subscription.remove();
      stopListening.forEach((end) => end());
    };
    // Another person, or other rights: then it is looked at anew.
  }, [user, hasSettings]);
}

/** "Update now". `parts`: what this person can have on the phone, nothing while the settings are not there. */
export function useUpdateCopy(): { parts: CopyPart[]; isUpdating: boolean; problem: string | null; update: () => void } {
  const user = useAuthStore((s) => s.user);
  const settings = useMobileConfig({ passive: true }).data;
  const [isUpdating, setUpdating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const update = useCallback(() => {
    if (!user || !settings) return;
    setUpdating(true);
    setProblem(null);
    updateWorkCopy({ user, settings, isAsked: true })
      .catch((error: unknown) => setProblem(`Not all of it was updated. ${describeError(error).message}`))
      .finally(() => setUpdating(false));
  }, [user, settings]);
  return { parts: user && settings ? partsOf({ user, settings }) : [], isUpdating, problem, update };
}
