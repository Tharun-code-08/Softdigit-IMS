/** Numbers of stock counts among all that waits on the phone (lib/waiting-work). The page of the count settles them. */
import { countNumbers, sendCounts } from '@/lib/send-counts';
import type { WaitingKind } from '@/lib/waiting-work';

export const COUNTS: WaitingKind = {
  id: 'counts',
  one: 'counted number',
  many: 'counted numbers',
  rows: () => countNumbers.rows(),
  // After the receipts and issues: their goods were on the shelf, or gone from it.
  send: () => sendCounts({ withDocuments: true }),
  removeWhere: (match) => countNumbers.removeWhere(match),
};
