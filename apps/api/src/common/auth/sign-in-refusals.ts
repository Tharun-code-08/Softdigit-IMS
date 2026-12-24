/**
 * Why a sign-in was refused, as `error.code` in the answer. The phone apps choose their own words and
 * the next screen by it. The status and the English message stay as they are: older apps and the website read those.
 *
 * A wrong, ended or used-up code must have the same reason for every number, known or not. General refusals, such as the
 * rate limit of an address or an ended subscription, keep the codes they have.
 */
export type SignInRefusal =
  /** Not the code that was sent. It can be tried again. */
  | 'CODE_WRONG'
  /** Too old, already used, or not known: a new code is needed. */
  | 'CODE_ENDED'
  /** That was the last try, or there were none left: a new code is needed. */
  | 'CODE_TRIES_USED'
  /** Too many codes were asked for. `details.retryAfterSeconds` says how long to wait. */
  | 'CODE_LIMIT'
  /** No code can be sent now, by text message or email: it failed, is paused, or is switched off. */
  | 'CODE_NOT_SENT'
  /** The number was right once, but opens no account any more. */
  | 'NUMBER_CLOSED'
  /** Another login proved the same number in the same moment: sign in again. */
  | 'NUMBER_JUST_TAKEN'
  | 'INVITATION_ENDED'
  /** The person's login in this company is blocked. */
  | 'LOGIN_BLOCKED'
  /** Too many wrong passwords or codes. `details.retryAfterSeconds` says for how long, when that is known. */
  | 'LOGIN_LOCKED'
  /** The second step of the sign-in has ended or was used: start the sign-in again. */
  | 'TWO_STEP_ENDED'
  /** The code to set a new password is wrong, has ended, or was never sent: one reason for all, so nobody learns which emails have an account. */
  | 'RESET_CODE_REFUSED'
  /** The Google sign-in of a phone app has ended, was used, or has no try left: start it again. */
  | 'GOOGLE_ENDED'
  /** HR's code is wrong, has ended, or was never shown: one reason for all, so nobody learns which numbers have one. */
  | 'HR_CODE_REFUSED'
  /** HR's code was right, but this login does not open with one. The message says why. */
  | 'HR_CODE_NOT_ALLOWED';

/** The body of a Nest HTTP exception that carries the reason. */
export const refusal = (statusCode: number, code: SignInRefusal, message: string, details?: { retryAfterSeconds: number }) => ({
  statusCode,
  code,
  message,
  ...(details ? { details } : {}),
});
