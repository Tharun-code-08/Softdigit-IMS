import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useAuthStore } from '@/store/authStore';

/** The points that were looked at, by their hash. `known`: what the list held when the server refused it; every other point is new. */
export type Ticks = { ticked: ReadonlySet<string>; known: ReadonlySet<string> | null };
export const NO_TICKS: Ticks = { ticked: new Set(), known: null };

function read(key: string): Ticks {
  try {
    const kept: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(kept) ? { ticked: new Set(kept.filter((hash) => typeof hash === 'string')), known: null } : NO_TICKS;
  } catch {
    // The storage is blocked, or holds something else.
    return NO_TICKS;
  }
}

function keep(key: string, { ticked }: Ticks) {
  try {
    if (ticked.size > 0) window.sessionStorage.setItem(key, JSON.stringify([...ticked]));
    else window.sessionStorage.removeItem(key);
  } catch {
    // Then they last as long as the page is open.
  }
}

/**
 * The ticks of one person for one run. They stay in this browser tab, so that a look at another page does not lose them. Only the
 * hashes are kept: a point that has changed has another one, so it is open again by itself. They go once the run is no draft.
 */
export function useTicks({ id, status }: { id: string; status: string }): [Ticks, Dispatch<SetStateAction<Ticks>>] {
  const userId = useAuthStore((s) => s.user?.id);
  const key = `hr-run-ticks:${userId ?? ''}:${id}`;
  const isDraft = status === 'DRAFT';
  const [ticks, setTicks] = useState(() => (isDraft ? read(key) : NO_TICKS));
  if (!isDraft && ticks !== NO_TICKS) setTicks(NO_TICKS);
  useEffect(() => keep(key, ticks), [key, ticks]);
  return [ticks, setTicks];
}
