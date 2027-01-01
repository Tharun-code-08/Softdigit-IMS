import { describeError } from '@/lib/errors';

/**
 * Why somebody gets no figures on Home, in the server's words, or null when it did not say no. Their role can be a smaller one in the shop
 * that they work in, which the phone does not know before it asks. The same question gets the same answer, so there is nothing to try again.
 */
export function figuresRefused(error: unknown): string | null {
  const { status, message } = describeError(error);
  return status === 403 ? message : null;
}
