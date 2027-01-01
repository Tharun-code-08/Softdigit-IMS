import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { askHrAccess } from '@/lib/hr/hr-access';
import { isDoorClosed, useHrDoor } from '@/lib/hr/hr-door';
import { hrAccessKeys } from '@/lib/hr/hr-keys';
import { hrRights, type HrRights } from '@/lib/hr/hr-rights';
import { hrIdentity } from '@/lib/hr/who';
import { useAuthStore } from '@/store/authStore';

/** How often the server is asked again while HR is open. */
const NOW_AND_THEN = 10 * 60_000;

/**
 * Keeps up with how HR stands for this sign-in, for components/hr/HrGate. What the server says is read from
 * lib/hr/hr-door, because a refusal of any HR request changes it too. Two-step or the password can change elsewhere, so a
 * closed door is asked about on every return to it.
 */
export function useHrAccess(enabled: boolean) {
  const identity = useAuthStore((s) => hrIdentity(s.user));
  return useQuery({
    queryKey: hrAccessKeys.of(identity),
    enabled,
    queryFn: askHrAccess,
    staleTime: () => (useHrDoor.getState().access === null || isDoorClosed() ? 0 : NOW_AND_THEN),
    refetchInterval: NOW_AND_THEN,
  });
}

/** What the signed-in person may do in HR. Every HR page asks this, never lib/permissions. */
export function useHrRights(): HrRights {
  const user = useAuthStore((s) => s.user);
  const access = useHrDoor((s) => s.access);
  return useMemo(() => hrRights(user, access), [user, access]);
}
