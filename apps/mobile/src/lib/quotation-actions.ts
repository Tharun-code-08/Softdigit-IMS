/** How a quote reaches the customer, as the server says it, and what to say after it was sent. Tested in quotation-actions.test.ts. */
export type QuoteSendBy = 'email' | 'whatsapp' | 'none';

/** What to say after a quote was sent, from what the server says carried it. */
export function sentWords(
  sendBy: QuoteSendBy | undefined,
  reply: { emailDelivery?: { to?: string } | null; whatsappDelivery?: { to?: string } | null },
): string {
  if (reply.whatsappDelivery) return `Quote sent on WhatsApp${reply.whatsappDelivery.to ? ` to ${reply.whatsappDelivery.to}` : ''}`;
  if (reply.emailDelivery) return `Quote emailed${reply.emailDelivery.to ? ` to ${reply.emailDelivery.to}` : ''}`;
  if (sendBy === 'whatsapp') return 'Marked as sent, but WhatsApp did not take it. Send it again with “Send or print”.';
  return 'Marked as sent. The email is on its way.';
}
