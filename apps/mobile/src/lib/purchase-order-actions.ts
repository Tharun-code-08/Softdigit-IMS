/** What "Save and send" and the email of a purchase order come to. Tested in purchase-order-actions.test.ts. */

/** The server may hold the email to send it a little later: say so instead of "emailed". */
export function emailedWords(reply: { sent?: boolean; queued?: boolean; to?: string } | null | undefined): string {
  const to = reply?.to ? ` to ${reply.to}` : '';
  if (reply?.queued && !reply.sent) return `Email queued${to}. It goes in a little while.`;
  return `Purchase order emailed${to}`;
}

/** The page opens right after the save. Who comes to it later looks at the order, and does not send it. */
const OPENS_WITHIN_MS = 15_000;
const waiting = new Map<string, number>();
/** The order that "Save and send" has just made: its page confirms and emails it when it opens. Only in memory, so that no link can ask for it. */
export const sendOnOpening = (id: string, now = Date.now()): void => void waiting.set(id, now);
/** Answers true once. */
export function takeSending(id: string, now = Date.now()): boolean {
  const since = waiting.get(id);
  waiting.delete(id);
  return since !== undefined && now - since < OPENS_WITHIN_MS;
}
