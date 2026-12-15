import { HttpException, HttpStatus } from '@nestjs/common';
import type { SentVia } from '../../modules/email-senders/email-sender.constants';

/**
 * Why an email was not sent, in one word. Stored on the email log (`failure_code`) so a cause that
 * will pass (a mail server that was briefly down) is retried and one that will not (no sender, a
 * paused workspace, an address that bounced) fails at once with the reason.
 */
export type MailFailureCode =
  | 'NO_SENDER'
  | 'PAUSED'
  | 'CAP_REACHED'
  | 'SUPPRESSED'
  | 'PDF_FAILED'
  | 'PROVIDER_REJECTED'
  | 'TRANSIENT'
  | 'STUCK';

/** The platform or the workspace may not send this email (now), so trying again will not help. */
export class MailRefusedError extends HttpException {
  constructor(
    readonly code: Exclude<MailFailureCode, 'PDF_FAILED' | 'TRANSIENT' | 'STUCK'>,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
  ) {
    super(message, status);
    this.name = 'MailRefusedError';
  }
}

/** A platform email was not sent because its address is on the suppression list. */
export class SuppressedRecipientError extends Error {
  constructor(readonly recipient: string) {
    super('This address no longer receives SoftdigitIMS emails (it bounced or reported spam).');
    this.name = 'SuppressedRecipientError';
  }
}

export type MailFailure = { code: MailFailureCode; retry: boolean; message: string };

/** What went wrong with a send, and whether sending it again later could work. */
export function describeMailFailure(error: unknown): MailFailure {
  const message = error instanceof Error ? error.message : String(error ?? 'Email send failed');
  if (error instanceof MailRefusedError) return { code: error.code, retry: false, message };
  if (error instanceof SuppressedRecipientError) return { code: 'SUPPRESSED', retry: false, message };
  if (/^Mail server rejected recipient/i.test(message)) return { code: 'PROVIDER_REJECTED', retry: false, message };
  // The workspace's own mail server is not set up or not usable (a 4xx from the sender settings): waiting will not fix it.
  if (error instanceof HttpException && error.getStatus() < 500) return { code: 'NO_SENDER', retry: false, message };
  return { code: 'TRANSIENT', retry: true, message };
}

/** Who a workspace mail was being sent as when it failed: the outbox records it, so a failed relay send is still listed. */
export type MailSenderInfo = { sentVia: SentVia; fromEmail: string; fromName: string; replyTo: string };

const MAIL_SENDER = Symbol('mailSender');

/** Marks a send failure with the sender it was going out as, and returns the same error (anything else is returned unchanged). */
export function withMailSender<E>(error: E, sender: MailSenderInfo): E {
  if (error !== null && typeof error === 'object' && !Object.prototype.hasOwnProperty.call(error, MAIL_SENDER)) {
    Object.defineProperty(error, MAIL_SENDER, { value: sender, enumerable: false });
  }
  return error;
}

/** The sender a failed send was going out as, when the mail service knew it. */
export function mailSenderOf(error: unknown): MailSenderInfo | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  return (error as { [MAIL_SENDER]?: MailSenderInfo })[MAIL_SENDER];
}
