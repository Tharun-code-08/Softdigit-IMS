import type { HttpException } from '@nestjs/common';

/**
 * Reasons a Google round trip ends that the web page explains differently from a plain
 * "start again". The redirect callback forwards them as `?error=<code>`; One Tap returns
 * them in the error body.
 */
export type GoogleFlowErrorCode =
  | 'invite-email'
  | 'already-member'
  | 'signup-disabled'
  | 'account-unavailable'
  | 'subject-taken';

export function tagFlowError<E extends HttpException>(error: E, code: GoogleFlowErrorCode): E {
  return Object.assign(error, { flowCode: code });
}

export function flowErrorCode(error: unknown): GoogleFlowErrorCode | undefined {
  return (error as { flowCode?: GoogleFlowErrorCode } | null)?.flowCode;
}
