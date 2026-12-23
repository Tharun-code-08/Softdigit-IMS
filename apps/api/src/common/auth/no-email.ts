import { randomUUID } from 'crypto';

/**
 * Accounts without an email. Shop staff join the HR app with only a mobile number, but every account has an email
 * column. Theirs is an address in a domain that can never exist (RFC 2606), so no mail can reach a stranger.
 * MailService refuses such an address, and answers show it as null.
 */
const NO_EMAIL_DOMAIN = '@no-email.invalid';

/** A new placeholder. It never holds the person's number or name. */
export const noEmailAddress = () => `${randomUUID()}${NO_EMAIL_DOMAIN}`;

export const hasRealEmail = (email: string) => !email.trim().toLowerCase().endsWith(NO_EMAIL_DOMAIN);

export const realEmail = (email: string): string | null => (hasRealEmail(email) ? email : null);

/** The same as a filter: accounts without an email. */
export const NO_EMAIL = { email: { endsWith: NO_EMAIL_DOMAIN } } as const;
