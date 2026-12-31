/**
 * What a failed save means for a money document sent with an idempotency key (mobile 2.4). New and converted
 * screens use `hooks/use-save-once`, which also asks the server about a save it does not know the end of.
 *
 * - refused: the server answered no (4xx). Nothing was saved; the person fixes the form and saves again.
 * - unknown: no answer, or the server failed (5xx). It may have been saved. The form is held as it was and saving
 *   again sends the same request with the same key, so the server returns the document it made, if it made one.
 */
export type SaveOutcome = 'refused' | 'unknown';

export function saveOutcome(error: unknown): SaveOutcome {
  const response = (error as { response?: { status?: number; data?: { error?: { code?: string } } } } | null)?.response;
  const status = response?.status;
  // Still being worked on, or the key already holds a save: the key must be kept, never replaced.
  const code = response?.data?.error?.code;
  if (code === 'SAVE_IN_PROGRESS' || code === 'IDEMPOTENCY_KEY_REUSED' || status === 408) return 'unknown';
  return typeof status === 'number' && status >= 400 && status < 500 ? 'refused' : 'unknown';
}

/** A key for one document being created; a new one only once a save has been answered. */
export function newDocumentKey(prefix: string, random: () => number = Math.random, now: () => number = Date.now): string {
  const part = () => random().toString(36).slice(2, 10).padEnd(8, '0');
  return `m-${prefix}-${now().toString(36)}-${part()}${part()}`;
}
