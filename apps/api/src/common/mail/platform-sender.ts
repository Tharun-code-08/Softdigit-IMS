/** Sender of the product's own mail when MAIL_FROM is unset and the SMTP login is not a mailbox. */
export const DEFAULT_PLATFORM_FROM = 'no-reply@softdigitconsulting.com';

/**
 * True for a mailbox login (office@example.com). False for an API-style login such as an
 * Amazon SES SMTP username, which authenticates but is not an address mail can come from.
 */
export function isMailboxAddress(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * Production refuses to start when no mail would really be sent: MAIL_TRANSPORT=json only
 * captures mail (tests and CI), and with no provider at all every code, invitation and
 * receipt is skipped without anyone noticing.
 */
export function mailTransportProblem(env: Record<string, unknown>): string | null {
  if (env.NODE_ENV !== 'production') return null;
  const transport = typeof env.MAIL_TRANSPORT === 'string' ? env.MAIL_TRANSPORT.trim().toLowerCase() : '';
  if (transport === 'json') {
    return 'MAIL_TRANSPORT=json only captures mail and sends nothing: use MAIL_TRANSPORT=ses (Amazon SES) or an SMTP_HOST in production.';
  }
  const host = typeof env.SMTP_HOST === 'string' ? env.SMTP_HOST.trim() : '';
  if (transport !== 'ses' && !host) {
    return 'No mail provider is set: use MAIL_TRANSPORT=ses (Amazon SES) or an SMTP_HOST, otherwise sign-in codes, invitations and receipts are never sent.';
  }
  return null;
}

/**
 * Production refuses to start when mail would have no real sender: the SMTP login is not a
 * mailbox (Amazon SES and similar) and MAIL_FROM does not say which address to send from.
 */
export function mailFromProblem(env: Record<string, unknown>): string | null {
  if (env.NODE_ENV !== 'production') return null;
  const host = typeof env.SMTP_HOST === 'string' ? env.SMTP_HOST.trim() : '';
  const user = typeof env.SMTP_USER === 'string' ? env.SMTP_USER.trim() : '';
  const from = typeof env.MAIL_FROM === 'string' ? env.MAIL_FROM.trim() : '';
  if (host && user && !isMailboxAddress(user) && !from) {
    return 'MAIL_FROM is required when SMTP_USER is not an email address (for example Amazon SES): set it to the address mail is sent from, such as no-reply@your-domain.';
  }
  const transport = typeof env.MAIL_TRANSPORT === 'string' ? env.MAIL_TRANSPORT.trim().toLowerCase() : '';
  if (transport === 'ses' && !from) {
    return 'MAIL_FROM is required with MAIL_TRANSPORT=ses: set it to the verified address mail is sent from, such as no-reply@your-domain.';
  }
  return null;
}
