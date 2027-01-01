import type { UseQueryResult } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { getApiErrorCode } from '@/lib/api-error';

/**
 * Whether a request got no answer from the server, so that nobody knows whether it was done. A step that was given up in front of
 * the HR pages, for example without a code, was never done: its error has a sentence of its own.
 */
export function isUnanswered(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  // The last two come from what stands before the server.
  return status === undefined ? isAxiosError(error) : status === 502 || status === 504;
}

/**
 * Whether the list on the page is the newest one. No window that adds something each time opens without it: after a lost answer that can be in the
 * list already, and a window that is opened anew sends another key.
 */
export const isNewest = ({ status, fetchStatus }: Pick<UseQueryResult, 'status' | 'fetchStatus'>): boolean => status === 'success' && fetchStatus === 'idle';

/** Answers with which the server has looked at the request and refused it. Every other one says nothing about an earlier try. */
const REFUSED = [400, 404, 409, 422];
/** The database failed, or somebody else was at it: these come with a 400 and a 409, and are no refusal. */
const NOT_DECIDED = ['DATABASE_ERROR', 'TRANSACTION_CONFLICT'];
function isRefused(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status !== undefined && REFUSED.includes(status) && !NOT_DECIDED.includes(getApiErrorCode(error) ?? '');
}

/** The requests that may be stored although no answer came. One stays until the server refuses this same one: another failure decides nothing. */
export function lostAfter(lost: readonly string[], payload: string, error: unknown): readonly string[] {
  if (isUnanswered(error)) return lost.includes(payload) ? lost : [...lost, payload];
  return isRefused(error) ? lost.filter((one) => one !== payload) : lost;
}
