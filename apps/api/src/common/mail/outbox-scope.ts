import { AsyncLocalStorage } from 'node:async_hooks';

const outbox = new AsyncLocalStorage<true>();

/**
 * Runs a send whose outcome is recorded on a `document_email_outbox` row, so MailService does not also
 * write it to the system email log. Every other relay send is logged there by default. Only the outbox
 * senders may use this (see relay-logging.spec.ts).
 */
export function trackedByOutbox<T>(work: () => Promise<T>): Promise<T> {
  return outbox.run(true, work);
}

export function isTrackedByOutbox(): boolean {
  return outbox.getStore() === true;
}
