import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type StockTransferFacts = {
  id: string;
  transferNumber: string;
  status: string;
  fromShop?: { shopName: string } | null;
  toShop?: { shopName: string } | null;
};
export type StockTransferAction = 'post';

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
];
