import { isLive, needs, needsBills, type ActionContext, type Linked, type RecordAction } from '@/lib/kit/actions';
import { inState, isGone, type Standing } from '@/lib/kit/step-rules';

type OrderLine = { id: string; quantity: number; shippedQty?: number; serialNumbers?: readonly string[] };
export type OrderFacts = {
  id: string;
  soNumber: string;
  status: string;
  customerId: string | null;
  items: readonly OrderLine[];
  /** Only on the order itself, not in a list. */
  invoices?: readonly Linked[];
  deliveryNotes?: readonly Linked[];
};
export type SalesOrderAction = 'confirm' | 'change' | 'deliver' | 'fulfil' | 'invoice' | 'cancel' | 'close-short' | 'delete';

/** What is still to leave on a line. */
export const leftToShip = ({ quantity, shippedQty = 0 }: Pick<OrderLine, 'quantity' | 'shippedQty'>): number => Math.round((quantity - shippedQty) * 1000) / 1000;

/** The serial numbers that were named for the lines, by the id of the line. */
export type NamedSerials = { itemId: string; serialNumbers: readonly string[] }[];
/** The server finds a unit whether its number was typed in capitals or not. */
const asNumber = (serial: string) => serial.trim().toUpperCase();
/** With serial numbers it is one's own step only when these very units have left. */
export const fulfilledWith = (named: NamedSerials) => (order: OrderFacts | null): Standing => {
  if (order?.status !== 'FULFILLED') return 'open';
  const left = new Map(order.items.map(({ id, serialNumbers = [] }) => [id, new Set(serialNumbers.map(asNumber))]));
  return named.every(({ itemId, serialNumbers }) => serialNumbers.every((serial) => left.get(itemId)?.has(asNumber(serial)))) ? 'done' : 'other';
};

const canShip = ({ status }: OrderFacts) => status === 'CONFIRMED';
/** Once something has left, an order is no longer cancelled: it is closed without the rest. */
const hasShipped = ({ items }: OrderFacts) => items.some(({ shippedQty = 0 }) => shippedQty > 0);
const isBilled = ({ invoices = [] }: OrderFacts) => invoices.some(isLive);

/** In place of "Cancel order": what comes first. Only for whoever could cancel it. */
export const cancelHint = (order: OrderFacts, now: ActionContext): string | null =>
  canShip(order) && !hasShipped(order) && isBilled(order) && !now.isReadOnly && now.can('shop:write') ? 'To cancel this order, void its bill first.' : null;

export const SALES_ORDER_ACTIONS: readonly RecordAction<OrderFacts, SalesOrderAction>[] = [
  {
    id: 'confirm',
    label: 'Confirm order',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    may: needs('shop:write'),
    step: {
      ask: ({ soNumber }) => ({ title: `Confirm order ${soNumber}?`, message: 'It can be delivered and billed then, and its lines no longer change.', confirmLabel: 'Confirm order' }),
      done: ({ soNumber }) => `Order ${soNumber} confirmed`,
      stands: inState('CONFIRMED', 'FULFILLED', 'CLOSED'),
    },
  },
  // An older server knows no preview of a change.
  { id: 'change', label: 'Change order', icon: 'create-outline', isAside: true, when: ({ status }, { serverCan }) => status === 'DRAFT' && serverCan('edit-drafts'), may: needs('shop:write') },
  // With Dispatch the goods leave on a delivery note, and without it from the order itself.
  { id: 'deliver', label: 'Deliver', icon: 'cube-outline', when: (order, { usable }) => canShip(order) && usable('dispatch'), may: needs('shop:write') },
  {
    id: 'fulfil',
    label: 'Fulfill order',
    icon: 'cube-outline',
    when: (order, { usable }) => canShip(order) && !usable('dispatch'),
    may: needs('shop:write'),
    step: {
      ask: ({ soNumber }) => ({ title: `Fulfill order ${soNumber}?`, message: 'What is still to leave on every line goes out of stock now.', confirmLabel: 'Fulfill order' }),
      done: ({ soNumber }) => `Order ${soNumber} fulfilled. Stock updated.`,
      stands: inState('FULFILLED'),
      other: 'This order was already fulfilled by somebody else, with other serial numbers.',
    },
  },
  {
    id: 'invoice',
    label: 'Invoice this order',
    icon: 'receipt-outline',
    // Goods that left on a delivery note are billed from there. A closed order is left out: its bill would be over all that was
    // ordered, and not over what has left.
    when: ({ status, customerId, invoices = [], deliveryNotes = [] }, { usable }) =>
      (status === 'CONFIRMED' || status === 'FULFILLED') && customerId !== null && usable('invoices') && !invoices.some(isLive) && !deliveryNotes.some((note) => note.status === 'POSTED'),
    may: needsBills,
  },
  {
    id: 'cancel',
    label: 'Cancel order',
    icon: 'close-circle-outline',
    tone: 'danger',
    when: (order) => canShip(order) && !hasShipped(order) && !isBilled(order),
    may: needs('shop:write'),
    step: {
      ask: ({ soNumber }) => ({ title: `Cancel order ${soNumber}?`, message: 'Nothing of it has shipped or been billed. Stock held for it is free again.', confirmLabel: 'Cancel order', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ soNumber }) => `Order ${soNumber} cancelled`,
      stands: inState('CANCELLED'),
    },
  },
  {
    id: 'close-short',
    label: 'Close short',
    icon: 'lock-closed-outline',
    tone: 'danger',
    when: (order) => canShip(order) && hasShipped(order),
    may: needs('shop:write'),
    step: {
      ask: ({ soNumber }) => ({ title: `Close order ${soNumber} short?`, message: 'What hasn’t shipped won’t. Stock held for it is free again.', confirmLabel: 'Close short', cancelLabel: 'Keep it open', tone: 'danger' }),
      done: ({ soNumber }) => `Order ${soNumber} closed short`,
      stands: inState('CLOSED'),
    },
  },
  {
    id: 'delete',
    label: 'Delete draft',
    icon: 'trash-outline',
    tone: 'danger',
    when: ({ status }) => status === 'DRAFT',
    may: needs('shop:write'),
    step: {
      ask: ({ soNumber }) => ({ title: `Delete draft ${soNumber}?`, message: 'It can’t be brought back.', confirmLabel: 'Delete draft', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ soNumber }) => `Draft ${soNumber} deleted`,
      stands: isGone,
      isLast: true,
    },
  },
];
