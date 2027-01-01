/**
 * Walk-in buyers at the till (mirrors the API's casual-parties rules): a sale to the shop's walk-in customer may carry
 * the buyer's name and mobile number, both printed on the bill. A buyer who gives no name is a "Cash customer".
 */

/** The shop's walk-in customer record. */
export const WALK_IN_CUSTOMER_CODE = 'WALK-IN';

/** The name on the bill when the walk-in buyer gives none. */
export const CASH_CUSTOMER_NAME = 'Cash customer';

const NAME_MAX = 120;
const PHONE_PATTERN = /^\+?[0-9(][0-9\s\-()]*$/;

/**
 * Whether the sale is to a walk-in buyer: no customer chosen and either "Sell to walk-in" asked for, or the till has no
 * default customer (or its default is the walk-in customer).
 */
export function sellsToWalkIn(
  draft: { customer: unknown | null; walkIn?: boolean },
  till: { defaultCustomer: { customerCode?: string } | null } | null,
): boolean {
  if (draft.customer) return false;
  if (draft.walkIn) return true;
  return !till?.defaultCustomer || till.defaultCustomer.customerCode === WALK_IN_CUSTOMER_CODE;
}

/** What a walk-in sale sends about its buyer. */
export function walkInFields(name: string | null | undefined, phone: string | null | undefined): { walkIn: true; walkInName: string; walkInPhone?: string } {
  const mobile = (phone ?? '').trim();
  return { walkIn: true, walkInName: (name ?? '').trim() || CASH_CUSTOMER_NAME, ...(mobile ? { walkInPhone: mobile } : {}) };
}

/** What is wrong with a walk-in buyer's details, or null: both the name and the mobile number are optional. */
export function walkInProblem(name: string | null | undefined, phone: string | null | undefined): string | null {
  const trimmed = (name ?? '').trim();
  if (trimmed.length > NAME_MAX) return `The name is too long (at most ${NAME_MAX} characters).`;
  const mobile = (phone ?? '').trim();
  if (!mobile) return null;
  if (!PHONE_PATTERN.test(mobile)) return 'The mobile number can only have digits, spaces, dashes and a leading +.';
  const digits = mobile.replace(/[^0-9]/g, '');
  if (digits.length < 7 || digits.length > 15) return 'The mobile number must have 7 to 15 digits.';
  return null;
}
