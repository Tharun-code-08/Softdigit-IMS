import { type ClientCapability, MOBILE_APP_CLIENT } from '../auth/app-session';
import { RequestContextStore } from './request-context';

/**
 * Whether the request being answered came from the phone app: not from the HR app, the website or the desktop app.
 * It decides how an answer is put. What a sign-in may do is decided by the sign-in itself (auth/phone-app-sign-in).
 */
export const isPhoneAppRequest = (): boolean => RequestContextStore.get()?.client === MOBILE_APP_CLIENT;

/** Whether it came from a build of the phone app that can handle this. */
export const phoneAppHas = (capability: ClientCapability): boolean => isPhoneAppRequest() && !!RequestContextStore.get()?.capabilities?.includes(capability);
