import { getApiOrigin } from '@/api/client';
import { describeError } from '@/lib/errors';

/**
 * A failed request in words for a person (see lib/errors). Screens with fields use `describeError`
 * instead, for the message of each field.
 */
export function getApiErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const refusal = describeError(error, fallback);
  // In development, say where the app was trying to reach: the usual cause is a wrong address.
  if (__DEV__ && refusal.noAnswer) return `${refusal.message} (${getApiOrigin()}/api/v1)`;
  return refusal.message;
}
