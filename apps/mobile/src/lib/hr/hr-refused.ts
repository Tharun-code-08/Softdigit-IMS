import { describeError } from '@/lib/errors';
import { useHrDoor } from '@/lib/hr/hr-door';
import { hrRights } from '@/lib/hr/hr-rights';
import { useAuthStore } from '@/store/authStore';

/** What only the pages of HR ask the server for. */
const OF_HR = /^\/(?:attendance|employee-import|employees|hr-[a-z-]+|payroll|roster|shifts|staff-logins)(?:[/?]|$)/;
/** A page can be refused rightly too, and then it is not asked each time. */
const REST_MS = 60_000;
let askedAt = Number.NEGATIVE_INFINITY;

/**
 * Whether a refusal says that the person may do less in HR than this phone knows: their role or a right is another one by now, so
 * the app asks again who they are (api/client). True at most once a minute. `path`: what was asked for.
 */
export function mayDoLessNow(error: unknown, path = '', now = Date.now()): boolean {
  const { status, code } = describeError(error);
  if (status !== 403) return false;
  // Somebody who only looks at HR gets the same words, and the phone knows that they do.
  const isNews = code === 'PEOPLE_READ_ONLY'
    ? hrRights(useAuthStore.getState().user, useHrDoor.getState().access).answersApprovals
    : code === 'FORBIDDEN' && OF_HR.test(path);
  if (!isNews || Math.abs(now - askedAt) < REST_MS) return false;
  askedAt = now;
  return true;
}
