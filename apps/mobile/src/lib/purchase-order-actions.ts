/**
 * Which steps on a purchase order to offer, and what emailing it came to. Pure rules, tested in
 * purchase-order-actions.test.ts.
 */
export function purchaseOrderActions(status: string, may: { create: boolean; approve: boolean }) {
  return {
    /** Confirming commits the spend: the server asks for both permissions. */
    confirm: status === 'DRAFT' && may.create && may.approve,
    cancel: status === 'DRAFT' && may.create,
    /** Only a confirmed order goes to the supplier. */
    email: status === 'CONFIRMED' && (may.create || may.approve),
  };
}

/** The server may hold the email to send it a little later: say so instead of "emailed". */
export function emailedWords(reply: { sent?: boolean; queued?: boolean; to?: string } | null | undefined): string {
  const to = reply?.to ? ` to ${reply.to}` : '';
  if (reply?.queued && !reply.sent) return `Email queued${to}. It goes in a little while.`;
  return `Purchase order emailed${to}`;
}
