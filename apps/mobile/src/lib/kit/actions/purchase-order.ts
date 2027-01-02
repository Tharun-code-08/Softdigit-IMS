import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, type StepRules } from '@/lib/kit/step-rules';

export type PurchaseOrderFacts = {
  id: string;
  poNumber: string;
  status: string;
  /** How much of it has come. */
  lifecycleStatus: string;
  /** The quote request or the contract it was made from. */
  rfqId?: string | null;
  contractId?: string | null;
  items?: readonly { productId?: string; rfqItemId?: string | null }[];
};
export type PurchaseOrderAction = 'confirm' | 'change' | 'receive' | 'email' | 'cancel';

/** One from a contract has its prices from there. One from a supplier quote can be changed as long as each line says which one of the quote request it is for. */
const isForWebsite = ({ rfqId, contractId, items = [] }: PurchaseOrderFacts) => Boolean(contractId) || (Boolean(rfqId) && (items.length === 0 || items.some(({ rfqItemId }) => !rfqItemId)));
/** In place of "Change purchase order". */
export const changeHint = (po: PurchaseOrderFacts): string | null =>
  po.status === 'DRAFT' && isForWebsite(po) ? `Made from a ${po.contractId ? 'contract' : 'supplier quote'}. Change it on the website.` : null;
/** It went out already, so cancelling it is confirmed each time. */
export const isCommitted = ({ status }: Pick<PurchaseOrderFacts, 'status'>): boolean => status !== 'DRAFT';

/** Also taken right after "Save and send", which has asked about both at once. */
export const CONFIRM_ORDER: StepRules<PurchaseOrderFacts> = {
  ask: ({ poNumber }) => ({ title: `Confirm ${poNumber}?`, message: 'It can go to the supplier then, and goods can be received against it.', confirmLabel: 'Confirm purchase order' }),
  done: ({ poNumber }) => `${poNumber} confirmed`,
  stands: inState('CONFIRMED'),
};
export const EMAIL_ORDER: StepRules<PurchaseOrderFacts> = {
  ask: ({ poNumber }) => ({ title: `Email ${poNumber} to the supplier?`, message: 'It goes with its PDF.', confirmLabel: 'Send the email' }),
  done: ({ poNumber }) => `${poNumber} emailed`,
  isRepeatable: true,
};

export const PURCHASE_ORDER_ACTIONS: readonly RecordAction<PurchaseOrderFacts, PurchaseOrderAction>[] = [
  {
    id: 'confirm',
    label: 'Confirm purchase order',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    // Confirming commits the spend, so the server asks for both.
    may: ({ can }) => can('purchase_order:create') && can('purchase_order:approve'),
    step: CONFIRM_ORDER,
  },
  // An older server can take an order that nobody has touched for one that was changed meanwhile, and refuse.
  {
    id: 'change',
    label: 'Change purchase order',
    icon: 'create-outline',
    when: (po, { serverCan }) => po.status === 'DRAFT' && !isForWebsite(po) && serverCan('edit-drafts'),
    may: needs('purchase_order:create'),
  },
  { id: 'receive', label: 'Receive goods', icon: 'enter-outline', when: ({ lifecycleStatus }, { usable }) => usable('goods-receipts') && (lifecycleStatus === 'CONFIRMED' || lifecycleStatus === 'PARTIALLY_RECEIVED'), may: needs('goods_receipt:create') },
  {
    id: 'email',
    label: 'Email to the supplier',
    icon: 'mail-outline',
    isAside: true,
    // Only a confirmed one goes to the supplier.
    when: ({ status }) => status === 'CONFIRMED',
    may: needs('purchase_order:create', 'purchase_order:approve'),
    step: EMAIL_ORDER,
  },
  // A window asks why. Once goods came in against it, or a receipt is drafted, the server refuses.
  {
    id: 'cancel',
    label: 'Cancel purchase order',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ status, lifecycleStatus }) => status === 'DRAFT' || (status === 'CONFIRMED' && lifecycleStatus === 'CONFIRMED'),
    may: needs('purchase_order:create'),
    step: { done: ({ poNumber }) => `${poNumber} cancelled`, stands: inState('CANCELLED') },
  },
];
