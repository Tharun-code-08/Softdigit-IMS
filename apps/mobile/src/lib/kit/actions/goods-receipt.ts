import { needs, needsBills, type RecordAction } from '@/lib/kit/actions';
import { inState, isGone } from '@/lib/kit/step-rules';

export type GoodsReceiptFacts = { id: string; grNumber: string; status: string; supplierBills?: readonly unknown[] };
export type GoodsReceiptAction = 'post' | 'change' | 'make-bill' | 'return-to-supplier' | 'print-labels' | 'delete';

/** The server changes and deletes only a draft that nothing hangs on. */
const isOpen = ({ status, supplierBills = [] }: GoodsReceiptFacts): boolean => status === 'DRAFT' && supplierBills.length === 0;
/** Why a receipt can no longer be changed, or null while it can. */
export const receiptIsOver = ({ grNumber, status }: Pick<GoodsReceiptFacts, 'grNumber' | 'status'>): string | null => (status === 'DRAFT' ? null : `${grNumber} is posted, so it can’t be changed. Send goods back with a supplier return.`);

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
  { id: 'change', label: 'Change', icon: 'create-outline', isAside: true, when: isOpen, may: needs('goods_receipt:create') },
  { id: 'make-bill', label: 'Make supplier bill', icon: 'document-text-outline', when: ({ status, supplierBills = [] }, { sees }) => status === 'POSTED' && supplierBills.length === 0 && sees('supplier-bills'), may: needsBills },
  { id: 'return-to-supplier', label: 'Return to supplier', icon: 'arrow-undo-outline', isAside: true, when: ({ status }, { sees }) => status === 'POSTED' && sees('supplier-returns'), may: needs('shop:write') },
  { id: 'print-labels', label: 'Print labels', icon: 'pricetags-outline', isAside: true, onEndedPlan: 'stays', when: ({ status }, { sees }) => status === 'POSTED' && sees('barcode-print'), may: needs('product:read') },
  {
    id: 'delete',
    label: 'Delete draft',
    icon: 'trash-outline',
    tone: 'danger',
    when: isOpen,
    may: needs('goods_receipt:create'),
    step: {
      ask: ({ grNumber }) => ({ title: `Delete ${grNumber}?`, message: 'Nothing of it is in stock yet. This can’t be undone.', confirmLabel: 'Delete draft', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ grNumber }) => `${grNumber} deleted`,
      stands: isGone,
      isLast: true,
    },
  },
];
