/**
 * The answers that are also written to the phone, to be there without a signal. mobile-config is among them so that
 * module access is known when the app starts offline; storage locations, because a goods receipt made offline needs one
 * on every line. Nothing about HR is ever written to the phone.
 */
export const KEPT_ON_PHONE = ['dashboard', 'products', 'alerts', 'shops', 'storage-locations', 'mobile-config'] as const;

const KEPT: ReadonlySet<unknown> = new Set(KEPT_ON_PHONE);

export const isKeptOnPhone = (queryKey: readonly unknown[]): boolean => KEPT.has(queryKey[0]);
