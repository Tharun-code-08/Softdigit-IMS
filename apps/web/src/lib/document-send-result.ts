import { toast } from 'sonner';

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
    const note = relayNote(result);
    toast.success(result.message ?? successMessage, {
      description: note ?? undefined,
      action: note ? { label: 'Set up sender', onClick: () => navigate(EMAIL_SENDER_SETUP_PATH) } : undefined,
      duration: note ? 10_000 : undefined,
    });
  } else if (result?.queued) {
    toast.message(result.message ?? queuedMessage);
  } else {
    toast.success('Email request submitted');
  }
}
