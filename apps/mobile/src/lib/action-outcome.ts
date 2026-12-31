/**
 * A post or an approval whose answer was lost may have happened all the same, so it is not reported
 * as refused: the record is read again and says which. Tested in action-outcome.test.ts.
 */
import { classifySaveError } from '@/lib/save-once';

export type ActionEnd = 'done' | 'refused' | 'unknown';

export const NOT_KNOWN_WORDS = 'No answer came back, so it may or may not have happened. This page has been loaded again: check it before doing anything else.';

/** `recheck` reads the record again and says whether it already stands as asked. */
export async function settleAction(error: unknown, recheck: () => Promise<boolean>): Promise<ActionEnd> {
  if (classifySaveError(error, false).end === 'refused') return 'refused';
  try {
    return (await recheck()) ? 'done' : 'unknown';
  } catch {
    return 'unknown';
  }
}
