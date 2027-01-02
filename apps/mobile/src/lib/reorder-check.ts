/** "Check stock levels": what the server makes of it, in words. Pure, tested in reorder-check.test.ts. */

/** `checked`: the products with a reorder quantity. `skippedOpen`: those of them that are low, and asked for or ordered already. */
export type ReorderRun = { requests: { id: string; requestNumber: string; shopId: string; lines: number }[]; checked: number; skippedOpen: number };

const many = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** `opens`: the one request that was made, so that one can look at it and send it. */
export function reorderWords({ requests, checked, skippedOpen }: ReorderRun): { text: string; opens: string | null } {
  if (requests.length === 1) return { text: `1 request made, with ${many(requests[0].lines, 'product')}. Look at it and send it for approval.`, opens: requests[0].id };
  if (requests.length > 1) return { text: `${requests.length} requests made, one for each shop: ${requests.map(({ requestNumber }) => requestNumber).join(', ')}. Look at them and send them for approval.`, opens: null };
  if (checked === 0) return { text: 'No product has a reorder quantity yet. Set it on the product, under Stock levels.', opens: null };
  if (skippedOpen > 0) return { text: `Nothing new. ${many(skippedOpen, 'product')} ${skippedOpen === 1 ? 'is' : 'are'} asked for or ordered already.`, opens: null };
  return { text: 'Nothing to ask for. Every product is above its minimum.', opens: null };
}

/** It takes no key: a second run leaves out what the first one has asked for, but one looks first. */
export const REORDER_UNKNOWN = 'No answer came back, so it may or may not have happened. Look in the list before you check again.';

/** `shop`: the name of the one that is shown, where there are several. `isEvery`: it is about all of them. */
export const reorderQuestion = ({ shop, isEvery }: { shop?: string; isEvery: boolean }) => ({
  title: `Check stock levels${isEvery ? ' in all your shops' : shop ? ` in ${shop}` : ''}?`,
  message: `${isEvery ? 'For each of them a draft request is made' : 'A draft request is made'} for what is at or below its minimum and has a reorder quantity. What is ordered or asked for already is left out.`,
  confirmLabel: 'Check stock levels',
});
