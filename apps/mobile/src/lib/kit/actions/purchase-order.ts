import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type PurchaseOrderFacts = {
  id: string;
  poNumber: string;
  status: string;
  /** How much of it has come. */
  lifecycleStatus: string;
};
export type PurchaseOrderAction = 'confirm' | 'receive' | 'email' | 'cancel';

export const PURCHASE_ORDER_ACTIONS: readonly RecordAction<PurchaseOrderFacts, PurchaseOrderAction>[] = [
  {
    id: 'confirm',
    label: 'Confirm purchase order',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    // Confirming commits the spend, so the server asks for both.
    may: ({ can }) => can('purchase_order:create') && can('purchase_order:approve'),
    step: {
      ask: ({ poNumber }) => ({ title: `Confirm ${poNumber}?`, message: 'It can go to the supplier then, and goods can be received against it.', confirmLabel: 'Confirm purchase order' }),
      done: ({ poNumber }) => `${poNumber} confirmed`,
      stands: inState('CONFIRMED'),
    },
  },
  { id: 'receive', label: 'Receive items', icon: 'enter-outline', when: ({ lifecycleStatus }) => lifecycleStatus === 'CONFIRMED' || lifecycleStatus === 'PARTIALLY_RECEIVED', may: needs('goods_receipt:create') },
  {
    id: 'email',
    label: 'Email to the supplier',
    icon: 'mail-outline',
    isAside: true,
    // Only a confirmed one goes to the supplier.
    when: ({ status }) => status === 'CONFIRMED',
    may: needs('purchase_order:create', 'purchase_order:approve'),
    step: {
      ask: ({ poNumber }) => ({ title: `Email ${poNumber} to the supplier?`, message: 'It goes with its PDF.', confirmLabel: 'Send the email' }),
      done: ({ poNumber }) => `${poNumber} emailed`,
      isRepeatable: true,
    },
  },
  {
    id: 'cancel',
    label: 'Cancel PO',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ status }) => status === 'DRAFT',
    may: needs('purchase_order:create'),
    step: {
      ask: ({ poNumber }) => ({ title: `Cancel ${poNumber}?`, message: 'This can’t be undone.', confirmLabel: 'Cancel PO', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ poNumber }) => `${poNumber} cancelled`,
      stands: inState('CANCELLED'),
    },
  },
];
