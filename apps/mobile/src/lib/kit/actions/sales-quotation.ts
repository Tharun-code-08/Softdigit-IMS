import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, isGone } from '@/lib/kit/step-rules';

export type QuoteFacts = {
  id: string;
  quoteNumber: string;
  status: string;
  /** How it can reach the customer. Only on the quote itself, not in a list. */
  sendBy?: 'email' | 'whatsapp' | 'none';
};
export type QuotationAction = 'send' | 'reprice' | 'resend' | 'change' | 'convert' | 'agree' | 'agree-in-person' | 'cancel' | 'delete';

export const canReach = ({ sendBy }: Pick<QuoteFacts, 'sendBy'>): boolean => sendBy === 'email' || sendBy === 'whatsapp';
const sendLabel = ({ sendBy }: QuoteFacts) => (sendBy === 'whatsapp' ? 'Send on WhatsApp' : 'Email to the customer');
const write = needs('shop:write');

/** A draft, and one that the customer wants at another price, can be changed. */
const isOpen = ({ status }: QuoteFacts) => status === 'DRAFT' || status === 'USER_REQUESTED';
/** It can be changed and sent in one go: that is what such a customer waits for. */
const waitsForPrice = (quote: QuoteFacts) => quote.status === 'USER_REQUESTED' && canReach(quote);
/** Nothing can reach the customer, so it cannot be sent: the page says what to add. */
export const isUnreachable = (quote: QuoteFacts): boolean => isOpen(quote) && !canReach(quote);

/** One that was agreed or cancelled since is not taken for sent: the server has refused it. */
const sent = inState('SENT');

export const QUOTATION_ACTIONS: readonly RecordAction<QuoteFacts, QuotationAction>[] = [
  {
    id: 'send',
    label: sendLabel,
    icon: 'paper-plane-outline',
    when: (quote) => quote.status === 'DRAFT' && canReach(quote),
    may: write,
    // What carried it stands in the answer: the page says that in place of these words.
    step: { done: ({ quoteNumber }) => `Quote ${quoteNumber} sent`, stands: sent, isRepeatable: true },
  },
  { id: 'reprice', label: 'Change the price and send again', icon: 'pricetag-outline', when: (quote, { serverCan }) => waitsForPrice(quote) && serverCan('edit-drafts'), may: write },
  {
    id: 'resend',
    label: (quote) => `${sendLabel(quote)} again`,
    icon: 'paper-plane-outline',
    when: waitsForPrice,
    may: write,
    // The customer can ask for another price more than once.
    step: { done: ({ quoteNumber }) => `Quote ${quoteNumber} sent again`, stands: sent, isRepeatable: true },
  },
  { id: 'change', label: 'Change quote', icon: 'create-outline', isAside: true, when: (quote, { serverCan }) => isOpen(quote) && !waitsForPrice(quote) && serverCan('edit-drafts'), may: write },
  {
    id: 'convert',
    label: 'Turn into a sales order',
    icon: 'cart-outline',
    when: ({ status }) => status === 'SENT' || status === 'ACCEPTED',
    may: write,
    step: {
      ask: ({ quoteNumber }) => ({ title: `Make an order of ${quoteNumber}?`, message: 'Its lines and prices become a draft order to confirm.', confirmLabel: 'Make the order' }),
      done: () => 'Sales order made',
      stands: inState('CONVERTED'),
    },
  },
  {
    id: 'agree',
    label: 'Customer accepted',
    icon: 'checkmark',
    when: ({ status }) => status === 'SENT',
    may: write,
    step: { done: ({ quoteNumber }) => `Quote ${quoteNumber} marked accepted`, stands: inState('ACCEPTED', 'CONVERTED') },
  },
  {
    id: 'agree-in-person',
    label: 'Customer agreed face to face',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    may: write,
    step: {
      ask: ({ quoteNumber }) => ({ title: `Did the customer agree to ${quoteNumber}?`, message: 'The quote is marked accepted without being sent.', confirmLabel: 'Yes, they agreed' }),
      done: ({ quoteNumber }) => `Quote ${quoteNumber} marked accepted`,
      stands: inState('ACCEPTED', 'CONVERTED'),
    },
  },
  {
    id: 'cancel',
    label: 'Cancel quote',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: ({ status }) => status === 'SENT' || status === 'USER_REQUESTED',
    may: write,
    step: {
      ask: ({ quoteNumber }) => ({ title: `Cancel quote ${quoteNumber}?`, message: 'It can’t be sent or turned into an order afterwards.', confirmLabel: 'Cancel quote', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ quoteNumber }) => `Quote ${quoteNumber} cancelled`,
      stands: inState('CANCELLED'),
    },
  },
  {
    // One that was sent is cancelled.
    id: 'delete',
    label: 'Delete draft',
    icon: 'trash-outline',
    tone: 'danger',
    when: ({ status }) => status === 'DRAFT',
    may: write,
    step: {
      ask: ({ quoteNumber }) => ({ title: `Delete draft ${quoteNumber}?`, message: 'It was never sent. It can’t be brought back.', confirmLabel: 'Delete draft', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ quoteNumber }) => `Draft ${quoteNumber} deleted`,
      stands: isGone,
      isLast: true,
    },
  },
];
