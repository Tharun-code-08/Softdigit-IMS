import { ForbiddenException, UnauthorizedException } from '@nestjs/common';

/**
 * Why a sign-in of a phone app ended. The app reads the code, people read the message. Tell it only to somebody who holds
 * the real token of that sign-in, on its phone.
 */
export type SignInEnd = 'ACCESS_ENDED' | 'PHONE_SIGNED_OUT' | 'SIGNED_OUT';

const MESSAGES: Record<SignInEnd, string> = {
  ACCESS_ENDED: 'Your access has ended. Ask HR.',
  PHONE_SIGNED_OUT: 'This phone was signed out. Sign in again to use it.',
  SIGNED_OUT: 'You were signed out. Sign in again.',
};

/** `ACCESS_ENDED` in the words of the phone app that is not the HR app: its people have no HR to ask. */
export const ACCESS_ENDED_NO_HR = 'Your access has ended. Ask your administrator.';

export const signInEnded = (code: SignInEnd, message = MESSAGES[code]) => new UnauthorizedException({ statusCode: 401, code, message });
/** After the last day, while the sign-in still stands: it only sends what waits on the phone. */
export const accessEnded = () => new ForbiddenException({ statusCode: 403, code: 'ACCESS_ENDED', message: MESSAGES.ACCESS_ENDED });
