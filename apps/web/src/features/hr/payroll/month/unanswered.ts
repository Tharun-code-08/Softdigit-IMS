import { isAxiosError } from 'axios';

/**
 * Whether a request got no answer from the server, so that nobody knows whether it was done. A step that was given up in front of
 * the HR pages, for example without a code, was never done: its error has a sentence of its own.
 */
export function isUnanswered(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  // The last two come from what stands before the server.
  return status === undefined ? isAxiosError(error) : status === 502 || status === 504;
}
