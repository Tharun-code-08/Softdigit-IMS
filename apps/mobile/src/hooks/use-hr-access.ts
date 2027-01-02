import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { setHrAsker } from '@/api/client';
import { lockActive } from '@/lib/auth/app-lock-rules';
import { askHrAccess } from '@/lib/hr/hr-access';
import { giveUpHrCode } from '@/lib/hr/hr-code';
import { forgetHrData } from '@/lib/hr/hr-data';
import { isDoorClosed, useHrClosed, useHrDoor } from '@/lib/hr/hr-door';
import { hrAccessKeys } from '@/lib/hr/hr-keys';
import { hrRights, type HrRights } from '@/lib/hr/hr-rights';
import { hrIdentity } from '@/lib/hr/who';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

// Also at once when a refusal says that the person may do less by now (lib/hr/hr-refused).
setHrAsker(askHrAccess);

/** How often the server is asked again while HR is open. */
const NOW_AND_THEN = 10 * 60_000;

/** For a page outside of HR that only says how much waits there: no clock of its own, and nothing is asked for while `isAsked` is false, such as behind another page. */
export type FromOutside = { isAsked: boolean };
/** Coming back to that page asks for nothing that is newer. */
export const OUTSIDE_FRESH_MS = 60_000;

/**
 * Keeps up with how HR stands for this sign-in, for useHrOpen. What the server says is read from
 * lib/hr/hr-door, because a refusal of any HR request changes it too. Two-step or the password can change elsewhere, so a
 * closed door is asked about on every return to it.
 */
function useHrAccess(enabled: boolean, outside?: FromOutside) {
  const identity = useAuthStore((s) => hrIdentity(s.user));
  return useQuery({
    queryKey: hrAccessKeys.of(identity),
    enabled,
    queryFn: askHrAccess,
    subscribed: outside?.isAsked ?? true,
    staleTime: outside ? OUTSIDE_FRESH_MS : () => (useHrDoor.getState().access === null || isDoorClosed() ? 0 : NOW_AND_THEN),
    refetchInterval: outside ? false : NOW_AND_THEN,
  });
}

/**
 * Whether HR is open now: the lock of this app is on, and the server has said that HR is open for this sign-in. Until then
 * nothing of HR is asked for, and what was loaded leaves the memory when it closes.
 */
export function useHrOpen(outside?: FromOutside) {
  const lockOn = useLockStore((s) => lockActive(s.settings, s.canLock));
  const access = useHrAccess(lockOn, outside);
  const closed = useHrClosed();
  const answered = useHrDoor((s) => s.access !== null);
  const open = lockOn && answered && closed === null;

  // Whatever shows HR is gone by now, so nothing asks for it again, and no step waits for a code any more.
  useEffect(() => {
    if (open) return;
    giveUpHrCode();
    forgetHrData();
  }, [open]);
  return { open, lockOn, closed, access };
}

/** What the signed-in person may do in HR. Every HR page asks this, never lib/permissions. */
export function useHrRights(): HrRights {
  const user = useAuthStore((s) => s.user);
  const access = useHrDoor((s) => s.access);
  return useMemo(() => hrRights(user, access), [user, access]);
}
