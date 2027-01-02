import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, isGone } from '@/lib/kit/step-rules';

export type StockTransferFacts = {
  id: string;
  transferNumber: string;
  status: string;
  fromShop?: { shopName: string } | null;
  toShop?: { shopName: string } | null;
  /** The material request it was made from. */
  materialRequestId?: string | null;
};
export type StockTransferAction = 'post' | 'delete';

const way = ({ fromShop, toShop }: StockTransferFacts) => (fromShop && toShop ? ` from ${fromShop.shopName} to ${toShop.shopName}` : '');

export const STOCK_TRANSFER_ACTIONS: readonly RecordAction<StockTransferFacts, StockTransferAction>[] = [
  {
    id: 'post',
    label: 'Post transfer',
    icon: 'swap-horizontal-outline',
    when: ({ status }) => status === 'DRAFT',
    may: needs('stock_transfer:create'),
    step: {
      ask: (transfer) => ({ title: `Post transfer ${transfer.transferNumber}?`, message: `The stock moves${way(transfer)}. This can’t be undone.`, confirmLabel: 'Post transfer' }),
      done: ({ transferNumber }) => `Transfer ${transferNumber} posted. Stock moved.`,
      stands: inState('POSTED', 'DISPATCHED'),
    },
  },
  // It cannot be changed: a wrong one is deleted, and made again.
  {
    id: 'delete',
    label: 'Delete draft',
    icon: 'trash-outline',
    tone: 'danger',
    when: ({ status }, { serverCan }) => status === 'DRAFT' && serverCan('delete-stock-drafts'),
    may: needs('stock_transfer:create'),
    step: {
      ask: ({ transferNumber, materialRequestId }) => ({
        title: `Delete ${transferNumber}?`,
        message: `No stock has moved yet.${materialRequestId ? ' The request it was made from is open again afterwards.' : ''} This can’t be undone.`,
        confirmLabel: 'Delete draft',
        cancelLabel: 'Keep it',
        tone: 'danger',
      }),
      done: ({ transferNumber }) => `${transferNumber} deleted`,
      stands: isGone,
      isLast: true,
    },
  },
];
