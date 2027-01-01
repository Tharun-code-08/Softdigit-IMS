import { canOfferHandBack } from '@/lib/bill-return';
import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type CustomerReturnFacts = {
  id: string;
  returnNumber: string;
  status: string;
  /** What the server says can still be handed back in money. */
  canHandBack: number;
};
export type CustomerReturnAction = 'post' | 'hand-back' | 'cancel';

export const CUSTOMER_RETURN_ACTIONS: readonly RecordAction<CustomerReturnFacts, CustomerReturnAction>[] = [
  {
    id: 'post',
    label: 'Post return',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    may: needs('shop:write'),
    step: {
      ask: ({ returnNumber }) => ({ title: `Post return ${returnNumber}?`, message: 'Goods marked “Back to stock” go into stock, and the customer is credited. This can’t be undone.', confirmLabel: 'Post return' }),
      done: ({ returnNumber }) => `Return ${returnNumber} posted`,
      stands: inState('POSTED'),
    },
  },
  // Its window has a key of its own (components/HandBackForm).
  { id: 'hand-back', label: 'Hand money back', icon: 'cash-outline', when: ({ status, canHandBack }) => canOfferHandBack(status, canHandBack), may: needs('shop:write') },
  {
    id: 'cancel',
    label: 'Cancel draft',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ status }) => status === 'DRAFT',
    may: needs('shop:write'),
    step: {
      ask: ({ returnNumber }) => ({ title: `Cancel draft ${returnNumber}?`, message: 'Nothing has been credited yet. The goods can be returned again from the bill.', confirmLabel: 'Cancel draft', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ returnNumber }) => `Draft ${returnNumber} cancelled`,
      stands: inState('CANCELLED'),
    },
  },
];
