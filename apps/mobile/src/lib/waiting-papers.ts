/** Papers for Ask AI among all that waits on the phone (lib/waiting-work). They are seen and settled in the chat. */
import { asWaitingRow } from '@/lib/paper-box';
import { paperBox, removePapers, sendPapers } from '@/lib/send-papers';
import type { WaitingKind } from '@/lib/waiting-work';

export const PAPERS: WaitingKind = {
  id: 'papers',
  one: 'paper for Ask AI',
  many: 'papers for Ask AI',
  page: { label: 'Open the chat', route: '/assistant' },
  rows: async () => (await paperBox.list()).map(asWaitingRow),
  send: sendPapers,
  // Their pages go with them.
  removeWhere: (match) => removePapers((paper) => match(asWaitingRow(paper))),
};
