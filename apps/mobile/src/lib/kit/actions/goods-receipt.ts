import { needs, needsBills, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type GoodsReceiptFacts = { id: string; grNumber: string; status: string; supplierBills?: readonly unknown[] };
export type GoodsReceiptAction = 'post' | 'make-bill' | 'return-to-supplier';

export const GOODS_RECEIPT_ACTIONS: readonly RecordAction<GoodsReceiptFacts, GoodsReceiptAction>[] = [
  {
    id: 'post',
    label: 'Post receipt',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    may: needs('goods_receipt:create'),
    step: {
      ask: ({ grNumber }) => ({ title: `Post receipt ${grNumber}?`, message: 'Stock goes up.', confirmLabel: 'Post receipt' }),
      done: ({ grNumber }) => `Receipt ${grNumber} posted. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
  { id: 'make-bill', label: 'Make supplier bill', icon: 'document-text-outline', when: ({ status, supplierBills = [] }, { sees }) => status === 'POSTED' && supplierBills.length === 0 && sees('supplier-bills'), may: needsBills },
  { id: 'return-to-supplier', label: 'Return to supplier', icon: 'arrow-undo-outline', isAside: true, when: ({ status }, { sees }) => status === 'POSTED' && sees('supplier-returns'), may: needs('shop:write') },
];
