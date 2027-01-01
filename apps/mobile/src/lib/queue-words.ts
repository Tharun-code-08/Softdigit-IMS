import type { Status } from '@/lib/kit/status';
import { formatDate } from '@/lib/format';
import type { OfflineOperation } from '@/lib/offline-queue';

/** How a receipt or an issue that is kept on this phone is shown in Sync status. Pure, tested in queue-words.test.ts. */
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

type Named = { grNumber?: string; giNumber?: string };
/** "Goods receipt GR-118", or only its kind while the server has given it no number. */
export function queuedTitle(row: Pick<OfflineOperation, 'path' | 'documentNumber' | 'result'>): string {
  const answer = row.result as (Named & { data?: Named }) | undefined;
  const number = row.documentNumber ?? answer?.data?.grNumber ?? answer?.data?.giNumber ?? answer?.grNumber ?? answer?.giNumber;
  return [isReceipt(row) ? 'Goods receipt' : 'Goods issue', number].filter(Boolean).join(' ');
}

type Shop = { id: string; shopName: string };
/**
 * Who it is from or what it is for, its lines, its day, and its shop: that of the document, which can be another one than the one the
 * person works in by now. Somebody with one shop is not told its name, unless the row is of another one.
 */
export function queuedAbout(row: Pick<OfflineOperation, 'payload' | 'savedAt' | 'shopId'>, own: readonly Shop[], listed: readonly Shop[] = []): string {
  const { items, supplierName, issueType, issueReason } = row.payload as { items?: unknown; supplierName?: string; issueType?: string; issueReason?: string };
  const lines = Array.isArray(items) ? items.length : 0;
  const isOnlyShop = own.length === 1 && own[0].id === row.shopId;
  const shop = [...own, ...listed].find(({ id }) => id === row.shopId)?.shopName;
  return [supplierName ?? issueType ?? issueReason, `${lines} line${lines === 1 ? '' : 's'}`, row.savedAt ? formatDate(row.savedAt) : null, isOnlyShop ? null : shop].filter(Boolean).join(' · ');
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

const counted = (many: number, noun: string): string => `${many} ${noun}${many === 1 ? '' : 's'}`;
/** How many documents wait here, and how many things that were done in the CRM. */
export function waitingText(documents: number, steps: number): string {
  if (documents + steps === 0) return 'Everything entered on this device for this company has been sent.';
  return `${[documents > 0 ? counted(documents, 'document') : '', steps > 0 ? `${counted(steps, 'thing')} from the CRM` : ''].filter(Boolean).join(' and ')} not sent yet.`;
}
/** How many wait in the other companies of this person. */
export const elsewhereText = (elsewhere: number): string | null =>
  elsewhere === 0 ? null : `${elsewhere} more ${elsewhere === 1 ? 'is' : 'are'} waiting in another company. Switch to it to send ${elsewhere === 1 ? 'it' : 'them'}.`;
