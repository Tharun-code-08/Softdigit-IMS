/** When a reading that failed is tried once more by itself. Pure rules, tested in retry-rule.test.ts. */
import { NotSentError, waitSeconds } from '@/lib/errors';

/** A longer wait is not sat out: the page says how long it is. */
const LONGEST_WAIT_S = 60;

type Answer = { status?: number; headers?: Record<string, unknown> };
const answerTo = (error: unknown): Answer => (error as { response?: Answer } | null)?.response ?? {};

/** Once, when no answer came or the server failed. A clear "no" stays one, but for "too many requests", which is over after a while. */
export function mayTryAgain(failures: number, error: unknown): boolean {
  if (failures > 0 || error instanceof NotSentError) return false;
  const { status, headers } = answerTo(error);
  if (status === 429) return (waitSeconds(headers) ?? 1) <= LONGEST_WAIT_S;
  return status === undefined || status >= 500;
}

/** As long as the server says after "too many requests", else a second. */
export function waitBeforeTry(_failures: number, error: unknown): number {
  const { status, headers } = answerTo(error);
  return (status === 429 ? (waitSeconds(headers) ?? 1) : 1) * 1000;
}
