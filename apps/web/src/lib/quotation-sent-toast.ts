import { toast } from 'sonner';
import { relayToastOptions } from '@/lib/document-send-result';
import type { QuotationEmailDelivery } from '@/hooks/use-sales-quotations';

/**
 * The toast for a sent quotation: where it went and, as for every document email, how it went out. When
 * the platform address was used, the toast says so and offers to set up a sender of the workspace's own.
 * `prefix` puts the quotation number (or "Revised QT-1: ") in front.
 */
export function toastQuotationSent(
  sent: { emailDelivery?: QuotationEmailDelivery; whatsappDelivery?: { to: string } },
  navigate: (path: string) => void,
  prefix = '',
): void {
  const { emailDelivery, whatsappDelivery } = sent;
  const message = emailDelivery
    ? `Sent to ${emailDelivery.to} — ask the customer to check spam/junk if not received.`
    : whatsappDelivery
      ? `Sent on WhatsApp to ${whatsappDelivery.to}.`
      : 'Quotation sent.';
  const note = emailDelivery ? relayToastOptions({ sent: true, sentVia: emailDelivery.sentVia }, navigate) : {};
  toast.success(`${prefix}${message}`, { ...note, duration: note.duration ?? 8000 });
}
