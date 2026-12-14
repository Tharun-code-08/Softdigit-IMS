import { HttpException, HttpStatus } from '@nestjs/common';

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

/** How a failed business send was going out, so the log can say so too. */
export type SendContext = { sentVia: string; fromEmail?: string; fromName?: string; replyTo?: string };

const SEND_CONTEXT = Symbol('sendContext');

export function attachSendContext(error: unknown, context: SendContext): void {
  if (error && typeof error === 'object') Object.defineProperty(error, SEND_CONTEXT, { value: context, configurable: true });
}

export function sendContextOf(error: unknown): SendContext | undefined {
  return error && typeof error === 'object' ? (error as { [SEND_CONTEXT]?: SendContext })[SEND_CONTEXT] : undefined;
}
