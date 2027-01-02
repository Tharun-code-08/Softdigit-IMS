import type { CountEntry } from '@/lib/count-sheet';
import type { Step } from '@/lib/crm/steps';
import type { Status } from '@/lib/kit/status';
import { formatDate } from '@/lib/format';
import { aboutOf, numberOf, type OfflineOperation } from '@/lib/offline-queue';

/** How a receipt or an issue that is kept on this phone is shown on the page "Not sent yet". Pure, tested in queue-words.test.ts. */
export type QueuedAs = 'fix' | 'waiting' | 'draft' | 'sent' | 'deleted';

export const QUEUED_STATUS: Record<QueuedAs, Status> = {
  fix: { label: 'Needs fixing', tone: 'danger' },
  waiting: { label: 'Waiting to send', tone: 'warning' },
  draft: { label: 'Saved as draft', tone: 'warning' },
  sent: { label: 'Sent', tone: 'success' },
  deleted: { label: 'Deleted', tone: 'default' },
};
/** Unfinished work first. */
const ORDER: readonly QueuedAs[] = ['fix', 'waiting', 'draft', 'sent', 'deleted'];

export function queuedAs({ discardedAt, state, postError }: Pick<OfflineOperation, 'discardedAt' | 'state' | 'postError'>): QueuedAs {
  if (discardedAt) return 'deleted';
  if (state === 'conflict') return 'fix';
  if (state === 'pending') return 'waiting';
  return postError ? 'draft' : 'sent';
}

/** In the order they were entered, with what is unfinished on top. */
export const inOrder = (rows: readonly OfflineOperation[]): OfflineOperation[] => [...rows].sort((one, other) => ORDER.indexOf(queuedAs(one)) - ORDER.indexOf(queuedAs(other)));

export const isReceipt = ({ path }: Pick<OfflineOperation, 'path'>): boolean => path === '/goods-receipts';

/** "Goods receipt GR-118", or only its kind while the server has given it no number. */
export const queuedTitle = (row: Pick<OfflineOperation, 'path' | 'documentNumber' | 'result'>): string => [isReceipt(row) ? 'Goods receipt' : 'Goods issue', numberOf(row)].filter(Boolean).join(' ');

/** What is said when one was refused that nobody waited for. */
export function refusedWords(row: Pick<OfflineOperation, 'path' | 'documentNumber' | 'postError'>): string {
  if (row.postError) return `${queuedTitle(row)} is saved as a draft, but it was not posted.`;
  return `A ${isReceipt(row) ? 'goods receipt' : 'goods issue'} was not accepted.`;
}

type Shop = { id: string; shopName: string };
/**
 * Who it is from or what it is for, its lines, its day, and its shop: that of the document, which can be another one than the one the
 * person works in by now. Somebody with one shop is not told its name, unless the row is of another one.
 */
export function queuedAbout(row: Pick<OfflineOperation, 'about' | 'payload' | 'savedAt' | 'shopId'>, own: readonly Shop[], listed: readonly Shop[] = []): string {
  const { name, lines } = aboutOf(row);
  const isOnlyShop = own.length === 1 && own[0].id === row.shopId;
  const shop = [...own, ...listed].find(({ id }) => id === row.shopId)?.shopName;
  return [name, `${lines} line${lines === 1 ? '' : 's'}`, row.savedAt ? formatDate(row.savedAt) : null, isOnlyShop ? null : shop].filter(Boolean).join(' · ');
}

/** What is wrong with it: why it was refused or not posted, and the fields that the server named. */
export function queuedProblems(row: Pick<OfflineOperation, 'discardedAt' | 'state' | 'postError' | 'error' | 'refusal'>): string[] {
  const as = queuedAs(row);
  const reason = as === 'draft' ? row.postError : row.state === 'done' ? undefined : row.error;
  const fields = as === 'fix' ? Object.values(row.refusal?.fields ?? {}).filter((message) => message !== reason).slice(0, 5) : [];
  return [...(reason ? [reason] : []), ...fields];
}

/** The form that corrects a refused one. */
export function correctionRoute(row: Pick<OfflineOperation, 'id' | 'path' | 'payload'>): string {
  const queued = `queued=${encodeURIComponent(row.id)}`;
  if (!isReceipt(row)) return `/goods-issues/new?${queued}`;
  const { purchaseOrderId } = row.payload as { purchaseOrderId?: string };
  return `/goods-receipts/new?${queued}${purchaseOrderId ? `&poId=${encodeURIComponent(purchaseOrderId)}` : ''}`;
}

/** How a step of the CRM stands. */
export const STEP_STATUS: Record<Step['state'], Status> = {
  conflict: { label: 'Not accepted', tone: 'danger' },
  pending: { label: 'Waiting to send', tone: 'warning' },
};

/** The page "Not sent yet", line by line. */
export type NotSentLine = { kind: 'document'; id: string; row: OfflineOperation } | { kind: 'step'; id: string; step: Step } | { kind: 'count'; id: string; entry: CountEntry } | { kind: 'title'; id: string };
const FINISHED: readonly QueuedAs[] = ['sent', 'deleted'];
/** What is unfinished stands on top, whatever it is, and what has been sent from this phone lately below it. */
export function notSentLines(documents: readonly OfflineOperation[], steps: readonly Step[], counts: readonly CountEntry[] = []): NotSentLine[] {
  const rows = inOrder(documents).map((row) => ({ kind: 'document' as const, id: row.id, row }));
  const finished = rows.filter(({ row }) => FINISHED.includes(queuedAs(row)));
  const part = (title: string, lines: NotSentLine[]): NotSentLine[] => (lines.length > 0 ? [{ kind: 'title', id: title }, ...lines] : []);
  return [
    ...rows.filter((line) => !finished.includes(line)),
    ...part('Stock counts', counts.map((entry) => ({ kind: 'count', id: entry.countId, entry }))),
    ...part('From the CRM', steps.map((step) => ({ kind: 'step', id: step.id, step }))),
    ...part('Finished', finished),
  ];
}
