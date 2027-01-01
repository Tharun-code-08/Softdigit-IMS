/**
 * What can be done with a quote, by its status and how it can reach the customer, so that no button is offered that
 * the server would refuse. Pure rules, tested in quotation-actions.test.ts.
 */
export type QuoteSendBy = 'email' | 'whatsapp' | 'none';

export type QuoteActions = {
  /** A draft goes to the customer. */
  send: boolean;
  /** The revised quote goes after the customer asked for another price. */
  resend: boolean;
  /** Agreed: 'in-person' accepts a draft that was never sent. */
  agree: 'sent' | 'in-person' | null;
  convert: boolean;
  cancel: boolean;
  /** Only a draft is deleted; one that was sent is cancelled. */
  remove: boolean;
  /** The quote can be sent on WhatsApp by itself (again, or when the first send did not go). */
  whatsapp: boolean;
  /** Nothing can reach the customer: say what to add. */
  unreachable: boolean;
};

export function quoteActions(quote: { status: string; sendBy?: QuoteSendBy }): QuoteActions {
  const { status } = quote;
  const reachable = quote.sendBy === 'email' || quote.sendBy === 'whatsapp';
  const draft = status === 'DRAFT';
  const sent = status === 'SENT';
  const asked = status === 'USER_REQUESTED';
  return {
    send: draft && reachable,
    resend: asked && reachable,
    agree: sent ? 'sent' : draft ? 'in-person' : null,
    convert: sent || status === 'ACCEPTED',
    cancel: sent || asked,
    remove: draft,
    whatsapp: sent || status === 'ACCEPTED' || asked,
    unreachable: (draft || asked) && !reachable,
  };
}

/** A refused send is no failure only when the quote turns out to have been sent: one since agreed or cancelled was refused. */
export const wasSentElsewhere = (statusNow: string | undefined): boolean => statusNow === 'SENT';

export const SEND_LABEL: Record<Exclude<QuoteSendBy, 'none'>, string> = {
  email: 'Email to the customer',
  whatsapp: 'Send on WhatsApp',
};

/** What to say after a quote was sent, from what the server says carried it. */
export function sentWords(
  sendBy: QuoteSendBy | undefined,
  reply: { emailDelivery?: { to?: string } | null; whatsappDelivery?: { to?: string } | null },
): string {
  if (reply.whatsappDelivery) return `Quote sent on WhatsApp${reply.whatsappDelivery.to ? ` to ${reply.whatsappDelivery.to}` : ''}`;
  if (reply.emailDelivery) return `Quote emailed${reply.emailDelivery.to ? ` to ${reply.emailDelivery.to}` : ''}`;
  if (sendBy === 'whatsapp') return 'Marked as sent, but WhatsApp did not take it. Send it from the WhatsApp box below.';
  return 'Marked as sent. The email is on its way.';
}
