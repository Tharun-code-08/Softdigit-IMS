import { toast } from 'sonner';
import { getApiErrorCode } from '@/lib/api-error';

/** The API's code for a one-click send to a customer or supplier that has no email address on record. */
export const EMAIL_RECIPIENT_MISSING = 'EMAIL_RECIPIENT_MISSING';

/**
 * True when a send was refused only because nobody is on record to send it to. The composer can still
 * send it, to an address the person types, so the page opens it instead of only showing the refusal.
 */
export function isRecipientMissing(err: unknown): boolean {
  return getApiErrorCode(err) === EMAIL_RECIPIENT_MISSING;
}

/** How a document email went out, as the API reports it. */
export type SentVia = 'own_smtp' | 'workspace' | 'own_domain' | 'relay';

export type DocumentSendResult = {
  sent?: boolean;
  queued?: boolean;
  message?: string;
  sentVia?: SentVia;
} | null | undefined;

/** Settings > Customization > Email Notifications, where a workspace connects its own sender. */
export const EMAIL_SENDER_SETUP_PATH = '/settings?tab=customization&section=email-notifications';

/**
 * What to tell the person when their document went out from the platform address because the
 * workspace has no sender of its own, so they know whom the customer sees and how to change it.
 * Nothing for mail sent from their own address.
 */
export function relayNote(result: DocumentSendResult): string | null {
  if (result?.sentVia !== 'relay') return null;
  return 'Sent from the SoftdigitIMS address, under your business name. Replies reach your shop email. Set up your own sender to send from your own address.';
}

/**
 * What a success toast adds when the platform address was used: the note above, a way to set up a
 * sender of the workspace's own, and a little longer on screen to read it. Nothing for mail sent from
 * the workspace's own address. Every send toast takes this, so each says the same about the sender.
 */
export function relayToastOptions(
  result: DocumentSendResult,
  navigate: (path: string) => void,
): { description?: string; action?: { label: string; onClick: () => void }; duration?: number } {
  const note = relayNote(result);
  return {
    description: note ?? undefined,
    action: note ? { label: 'Set up sender', onClick: () => navigate(EMAIL_SENDER_SETUP_PATH) } : undefined,
    duration: note ? 10_000 : undefined,
  };
}

/**
 * The toast for a send: the usual success line, and, when the platform address was used, the
 * note above with a way to set up a sender of the workspace's own.
 */
export function toastDocumentSent(
  result: DocumentSendResult,
  navigate: (path: string) => void,
  successMessage = 'Email sent with PDF attachment',
  queuedMessage = 'Email queued — PDF will be generated and sent shortly',
): void {
  if (result?.sent) {
    toast.success(result.message ?? successMessage, relayToastOptions(result, navigate));
  } else if (result?.queued) {
    toast.message(result.message ?? queuedMessage);
  } else {
    toast.success('Email request submitted');
  }
}
