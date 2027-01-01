import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';
import { canCancelRequest, leftToOrder } from '@/lib/material-request';

export type MaterialRequestFacts = {
  id: string;
  requestNumber: string;
  status: string;
  purpose: string;
  items?: readonly { quantity: string | number; orderedQuantity?: string | number }[];
};
export type MaterialRequestAction = 'submit' | 'order' | 'cancel';

const write = needs('shop:write', 'material_request:write');

export const MATERIAL_REQUEST_ACTIONS: readonly RecordAction<MaterialRequestFacts, MaterialRequestAction>[] = [
  // A window asks who approves it.
  {
    id: 'submit',
    label: 'Send for approval',
    icon: 'paper-plane-outline',
    when: ({ status }) => status === 'DRAFT' || status === 'REJECTED',
    may: write,
    step: { done: ({ requestNumber }) => `${requestNumber} sent for approval`, stands: inState('PENDING_APPROVAL', 'APPROVED', 'ORDERED'), isRepeatable: true },
  },
  // A window asks for the supplier. The request then names the order that was made of it.
  {
    id: 'order',
    label: 'Turn into a purchase order',
    icon: 'document-text-outline',
    when: ({ status, purpose, items }) => status === 'APPROVED' && purpose === 'PURCHASE' && leftToOrder(items),
    may: needs('purchase_order:create'),
    step: { done: () => 'Draft purchase order made', stands: inState('ORDERED') },
  },
  {
    id: 'cancel',
    label: 'Cancel request',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ status }) => canCancelRequest(status),
    may: write,
    step: {
      ask: ({ requestNumber }) => ({ title: `Cancel ${requestNumber}?`, message: 'It can’t be sent or ordered afterwards.', confirmLabel: 'Cancel request', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ requestNumber }) => `${requestNumber} cancelled`,
      stands: inState('CANCELLED'),
    },
  },
];
