import { describeError } from '@/lib/errors';
import { mayBeSaved } from '@/lib/hr/save-problem';
import type { RequestKey } from '@/lib/request-key';

/**
 * What was sent with a key and got no answer, for a window that records money: it may be stored already, and then the page shows other
 * amounts than before. The website's payroll/month/unanswered.
 */

export const LAST_TRY = 'Your last try got no answer, and may have been stored.';
/** Before something else is recorded while nobody knows what became of the last try. On the website the page behind the window shows it. */
export const ANOTHER_ONE = { title: 'Record this as well?', message: `${LAST_TRY} Then both count.`, confirmLabel: 'Record it as well', cancelLabel: 'Go back' };

/** Answers with which the server has looked at the request and refused it. Every other one says nothing about an earlier try. */
const REFUSED: ReadonlySet<number | undefined> = new Set([400, 404, 409, 422]);
/** The database failed, or somebody else was at it: these come with a 400 and a 409, and are no refusal. */
const NOT_DECIDED: ReadonlySet<string | undefined> = new Set(['DATABASE_ERROR', 'TRANSACTION_CONFLICT']);
function isRefused(error: unknown): boolean {
  const { status, code } = describeError(error);
  return REFUSED.has(status) && !NOT_DECIDED.has(code);
}

/** The requests that may be stored although no answer came. One stays until the server refuses this same one: another failure decides nothing. */
export function lostAfter(lost: readonly string[], payload: string, error: unknown): readonly string[] {
  if (mayBeSaved(error)) return lost.includes(payload) ? lost : [...lost, payload];
  return isRefused(error) ? lost.filter((one) => one !== payload) : lost;
}

/** The keys that go on counting once one request is known to be stored (`done`, its payload): the same thing once more is another one then, and needs a new key. */
export function withoutTry({ key, payload, earlier = [] }: RequestKey, done: string): RequestKey | null {
  const [last, ...before] = [{ key, payload }, ...earlier].filter((one) => one.payload !== done);
  return last ? { ...last, earlier: before } : null;
}
