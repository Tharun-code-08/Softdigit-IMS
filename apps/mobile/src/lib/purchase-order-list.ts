import { statusChips } from '@/lib/kit/document-status';

/** How the list of purchase orders is narrowed: by how much of an order has come, or by whether something is still to come. Pure, tested in purchase-order-list.test.ts. */
const STATES = ['DRAFT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CANCELLED'] as const;
/** What the address of the list can ask for. */
export const ORDER_FILTERS = ['TO_RECEIVE', ...STATES] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number];

/** `knows`: the server has the filter for what is still to come (`orders-to-receive`). Without it the confirmed orders stand for those, of which nothing has come yet. */
export const orderFilter = (asked: OrderFilter | undefined, knows: boolean): OrderFilter | undefined => (asked === 'TO_RECEIVE' && !knows ? 'CONFIRMED' : asked);

/** "To receive" stands first after "All": it is what most come for. It is no state of an order, so no badge has that word. */
export function orderChips(knows: boolean): { value: string; label: string }[] {
  const [all, ...states] = statusChips('purchase-order', STATES);
  return [all, ...(knows ? [{ value: 'TO_RECEIVE', label: 'To receive' }] : []), ...states];
}

/** What Home counts as "Orders to receive". `shopId`: the one the figure is of, '' for that of the lists. */
export const ordersToReceivePage = (shopId = ''): string => `/purchase-orders?status=TO_RECEIVE${shopId ? `&shop=${shopId}` : ''}`;
