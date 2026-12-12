/**
 * The launch offer: pay for 12 months, get 14, for the first 20 paying customers or until 31 January 2027, whichever
 * comes first. The coupon is created by the owner in the Control Center; the page shows the offer only when the build
 * knows its code (VITE_LAUNCH_OFFER_CODE) and 31 January 2027 (India time) has not passed.
 *
 * "First 20 customers" is the offer's own terms. Nothing here knows whether the 20 are taken, so the page never says
 * that places are left.
 */

/** The last moment of 31 January 2027 in India (UTC+5:30). */
export const LAUNCH_OFFER_ENDS_AT = Date.parse('2027-01-31T23:59:59.999+05:30');

/** The offer's end date as the page writes it. */
export const LAUNCH_OFFER_ENDS_LABEL = '31 January 2027';

/** A coupon code the page may print: letters, digits, dash and underscore (what the Control Center accepts). */
const CODE_PATTERN = /^[A-Za-z0-9_-]{2,40}$/;

/** The offer to show now, or null (no code in the build, a code that is not a coupon code, or the date has passed). */
export function activeLaunchOffer(
  now: Date = new Date(),
  rawCode: string | undefined = import.meta.env.VITE_LAUNCH_OFFER_CODE,
): { code: string } | null {
  const code = rawCode?.trim();
  if (!code || !CODE_PATTERN.test(code)) return null;
  if (now.getTime() > LAUNCH_OFFER_ENDS_AT) return null;
  return { code };
}

/** The words of the ribbon. */
export function launchOfferText(code: string): string {
  return `Launch offer: pay for 12 months, get 14. First 20 customers, until ${LAUNCH_OFFER_ENDS_LABEL}. Use code ${code} at checkout.`;
}
