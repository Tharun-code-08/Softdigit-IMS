import { isLive, needs, needsBills, type Linked, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type DeliveryNoteFacts = { id: string; dnNumber: string; status: string; invoices?: readonly Linked[]; ewayBills?: readonly Linked[] };
export type DeliveryNoteAction = 'post' | 'invoice' | 'make-eway-bill' | 'cancel';

/** A delivery has one e-way bill at a time. */
const hasEwayBill = ({ ewayBills = [] }: DeliveryNoteFacts) => ewayBills.some(({ status }) => status !== 'CANCELLED');

export const DELIVERY_NOTE_ACTIONS: readonly RecordAction<DeliveryNoteFacts, DeliveryNoteAction>[] = [
  {
    id: 'post',
    label: 'Post delivery',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    may: needs('shop:write'),
    step: {
      ask: ({ dnNumber }) => ({ title: `Post delivery ${dnNumber}?`, message: 'The goods leave stock now.', confirmLabel: 'Post delivery' }),
      done: ({ dnNumber }) => `${dnNumber} delivered. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
  { id: 'invoice', label: 'Invoice this delivery', icon: 'receipt-outline', when: ({ status, invoices = [] }, { usable }) => status === 'POSTED' && usable('invoices') && !invoices.some(isLive), may: needsBills },
  // Before or after the goods leave.
  { id: 'make-eway-bill', label: 'Make e-way bill', icon: 'car-outline', isAside: true, when: (note, { sees }) => note.status !== 'CANCELLED' && !hasEwayBill(note) && sees('eway-bills'), may: needs('shop:write', 'eway_bill:write') },
  {
    id: 'cancel',
    label: 'Cancel draft',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ status }) => status === 'DRAFT',
    may: needs('shop:write'),
    step: {
      ask: ({ dnNumber }) => ({ title: `Cancel draft ${dnNumber}?`, message: 'Nothing has left stock yet.', confirmLabel: 'Cancel draft', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ dnNumber }) => `Draft ${dnNumber} cancelled`,
      stands: inState('CANCELLED'),
    },
  },
];
