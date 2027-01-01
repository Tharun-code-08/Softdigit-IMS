import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, type Standing } from '@/lib/kit/step-rules';
import { canCancelRequest, leftToOrder } from '@/lib/material-request';

export type MaterialRequestFacts = {
  id: string;
  requestNumber: string;
  status: string;
  purpose: string;
  items?: readonly { quantity: string | number; orderedQuantity?: string | number }[];
  approvalAssigneeId?: string | null;
  /** The orders that were made of it. */
  purchaseOrders?: readonly { id: string; supplier: string }[];
};
export type MaterialRequestAction = 'submit' | 'order' | 'cancel';

const write = needs('shop:write', 'material_request:write');
const SENT = ['PENDING_APPROVAL', 'APPROVED', 'ORDERED'];

/** Sent to this person. A colleague can have sent it to somebody else. */
export const sentTo = (approverId: string) => (request: MaterialRequestFacts | null): Standing =>
  request === null || !SENT.includes(request.status) ? 'open' : request.approvalAssigneeId === approverId ? 'done' : 'other';

/** The order that was made of it since. `before`: the ids of those there were. */
export const newOrderOf = (request: MaterialRequestFacts | null | undefined, before: readonly string[]) => request?.purchaseOrders?.find(({ id }) => !before.includes(id));
/** Ordered from this supplier. A colleague can have ordered it from somebody else. */
export const orderedFrom = (supplier: string, before: readonly string[]) => (request: MaterialRequestFacts | null): Standing => {
  const made = newOrderOf(request, before);
  if (!made) return request?.status === 'ORDERED' ? 'other' : 'open';
  return made.supplier.trim().toLowerCase() === supplier.trim().toLowerCase() ? 'done' : 'other';
};

/** In place of a button: what has to happen elsewhere. */
export function requestHint({ status, purpose, items }: MaterialRequestFacts): string | null {
  if (status === 'PENDING_APPROVAL') return 'Waiting for the approver to decide it in Approvals. To cancel it, ask the approver to reject it first.';
  return status === 'APPROVED' && purpose === 'TRANSFER' && leftToOrder(items) ? 'The stock transfer for it is made on the website.' : null;
}

export const MATERIAL_REQUEST_ACTIONS: readonly RecordAction<MaterialRequestFacts, MaterialRequestAction>[] = [
  // A window asks who approves it, and the page looks it up by that (`sentTo`).
  {
    id: 'submit',
    label: 'Send for approval',
    icon: 'paper-plane-outline',
    when: ({ status }) => status === 'DRAFT' || status === 'REJECTED',
    may: write,
    step: { done: ({ requestNumber }) => `${requestNumber} sent for approval`, stands: inState('PENDING_APPROVAL', 'APPROVED', 'ORDERED'), isRepeatable: true },
  },
  // A window asks for the supplier, and the page looks it up by that (`orderedFrom`).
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
