import { getApiErrorCode } from '@/lib/api-error';

/** The password is right, or was just saved, but the person is in no company at the moment: no session opens. */
export const isInNoWorkspace = (err: unknown) => getApiErrorCode(err) === 'NO_WORKSPACE';

/** The page of an invitation opens without signing in, and the password is enough to join there. */
export const IN_NO_WORKSPACE =
  'You are in no workspace at the moment. If you have an invitation, open it from your email and join there with your password. If you have none, ask an administrator to invite you.';
