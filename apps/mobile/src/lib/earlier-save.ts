/**
 * A form an earlier version of the app kept after a save got no answer (its draft is marked
 * `unconfirmed`). The server is asked about that draft's key; the key is never sent again, as the
 * form may have changed since. Tested in earlier-save.test.ts.
 */
import { describeError } from '@/lib/errors';
import { usableKey, type SaveCheck, type SaveKind } from '@/lib/save-once';

export type EarlierAnswer = { saved: true; kind: SaveKind; id: string } | { saved: false; note: string };

export const EARLIER_NOT_FOUND = 'The server has no record of it. Look in the list before saving it again.';
export const EARLIER_NO_KEY = 'The phone cannot ask about it. Look in the list before saving it again.';

export async function askEarlier(key: unknown, check: (key: string) => Promise<SaveCheck>): Promise<EarlierAnswer> {
  if (!usableKey(key)) return { saved: false, note: EARLIER_NO_KEY };
  try {
    const found = await check(key);
    return found.saved ? { saved: true, kind: found.kind, id: found.id } : { saved: false, note: EARLIER_NOT_FOUND };
  } catch (error) {
    return { saved: false, note: `Couldn’t check. ${describeError(error).message}` };
  }
}
