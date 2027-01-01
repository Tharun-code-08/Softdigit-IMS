import type { ExecutionContext } from '@nestjs/common';
import { createHash } from 'crypto';
import { HR_APP_CLIENT, MOBILE_APP_CLIENT, readNativeClient } from '../../common/auth/app-session';

/**
 * For each address the HR app calls. A whole shop shares one internet address, and the limits count by that address, before
 * anybody is signed in: 100 people who check in at once must pass.
 */
export const HR_APP_LIMIT = { global: { ttl: 60_000, limit: 600 } };

/** The phone app that asks (HR or business), or null for every other client. */
const phoneAppOf = (context: ExecutionContext) => readNativeClient(context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>().headers).client;
/**
 * For a step of the sign-in (or sign-up) with a mobile number: a whole shop signs in on one internet connection on the first
 * day. Each phone app is counted apart, from each other and from the other clients, which have `others`. How many codes are
 * sent is limited by OtpService.
 */
export const signInStep = (others: number) => ({
  auth: {
    ttl: 60_000,
    limit: (context: ExecutionContext) => {
      const app = phoneAppOf(context);
      return app === HR_APP_CLIENT || app === MOBILE_APP_CLIENT ? 60 : others;
    },
    generateKey: (context: ExecutionContext, address: string, name: string) =>
      createHash('sha256').update([context.getClass().name, context.getHandler().name, name, phoneAppOf(context) ?? 'other', address].join(' ')).digest('hex'),
  },
});
