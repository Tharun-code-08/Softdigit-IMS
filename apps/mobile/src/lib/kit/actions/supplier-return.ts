import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type SupplierReturnFacts = {
  id: string;
  returnNumber: string;
  status: string;
  supplier: { email?: string | null } | null;
  goodsReceipt: { id: string } | null;
};
export type SupplierReturnAction = 'submit' | 'acknowledge' | 'post' | 'email-again' | 'cancel';

const write = needs('shop:write');
/** The server emails the return, and refuses while the supplier has no address. */
export const hasEmail = ({ supplier }: Pick<SupplierReturnFacts, 'supplier'>): boolean => Boolean(supplier?.email?.trim());

/** The server takes and removes photos on a draft only. */
export const takesPhotos = ({ status }: Pick<SupplierReturnFacts, 'status'>): boolean => status === 'DRAFT';

export const SUPPLIER_RETURN_ACTIONS: readonly RecordAction<SupplierReturnFacts, SupplierReturnAction>[] = [
  {
    id: 'submit',
    label: 'Send to supplier',
    icon: 'mail-outline',
    when: (one) => one.status === 'DRAFT' && hasEmail(one),
    may: write,
    step: {
      ask: ({ returnNumber, supplier }) => ({ title: `Send ${returnNumber} to the supplier?`, message: `It is emailed to ${supplier?.email?.trim()}. Stock leaves when they accept it.`, confirmLabel: 'Send to supplier' }),
      done: ({ returnNumber }) => `${returnNumber} sent to the supplier`,
      stands: inState('SUBMITTED', 'ACKNOWLEDGED', 'DONE'),
      isRepeatable: true,
    },
  },
  {
    id: 'acknowledge',
    label: 'Supplier accepted',
    icon: 'checkmark-circle-outline',
    when: ({ status }) => status === 'SUBMITTED',
    may: write,
    step: {
      ask: ({ returnNumber }) => ({ title: `Did the supplier accept ${returnNumber}?`, message: 'The goods leave stock.', confirmLabel: 'Supplier accepted' }),
      done: ({ returnNumber }) => `${returnNumber} accepted. Stock updated.`,
      stands: inState('ACKNOWLEDGED', 'DONE'),
    },
  },
  {
    id: 'post',
    label: 'Post now',
    icon: 'exit-outline',
    // One from a goods receipt leaves stock only once the supplier accepts it.
    when: ({ status, goodsReceipt }) => status === 'DRAFT' && goodsReceipt === null,
    may: write,
    step: {
      ask: ({ returnNumber }) => ({ title: `Post ${returnNumber} now?`, message: 'The goods leave stock, and the supplier is not emailed.', confirmLabel: 'Post now' }),
      done: ({ returnNumber }) => `${returnNumber} posted. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
  {
    id: 'email-again',
    label: 'Email again',
    icon: 'mail-outline',
    isAside: true,
    when: (one) => one.status === 'SUBMITTED' && hasEmail(one),
    may: write,
    step: {
      ask: ({ returnNumber, supplier }) => ({ title: `Email ${returnNumber} again?`, message: `It goes to ${supplier?.email?.trim()} once more.`, confirmLabel: 'Email again' }),
      done: () => 'Email sent again',
      isRepeatable: true,
    },
  },
  {
    id: 'cancel',
    label: 'Cancel return',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ status }) => status === 'DRAFT' || status === 'SUBMITTED',
    may: write,
    step: {
      ask: ({ returnNumber }) => ({ title: `Cancel ${returnNumber}?`, message: 'Nothing leaves stock.', confirmLabel: 'Cancel return', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ returnNumber }) => `${returnNumber} cancelled`,
      stands: inState('CANCELLED'),
    },
  },
];
