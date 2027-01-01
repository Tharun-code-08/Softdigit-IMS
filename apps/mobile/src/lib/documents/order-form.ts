import type { PickedCustomer } from '@/lib/customer-choice';
import { lineProblems, orderItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import type { FieldErrors } from '@/lib/errors';

/** The form of a new sales order. Pure rules, tested in order-form.test.ts. */
export type OrderForm = {
  shopId: string;
  customer: PickedCustomer | null;
  /** YYYY-MM-DD */
  orderDate: string;
  lines: SaleLineDraft[];
};
export type OrderItem = { productId: string; quantity: number; unitPrice: number; uom?: string; discountAmount?: number };
export type OrderBody = { shopId: string; customerId: string; orderDate: string; items: OrderItem[] };

export const emptyOrder = (shopId: string, today: string): OrderForm => ({ shopId, customer: null, orderDate: today, lines: [] });
/** The shop and the day alone are not worth keeping. */
export const isEmptyOrder = ({ customer, lines }: OrderForm): boolean => customer === null && lines.length === 0;

/** A customer belongs to a shop, and the order is made there. */
export const withCustomer = (customer: PickedCustomer): Partial<OrderForm> => ({ customer, ...(customer.shopId ? { shopId: customer.shopId } : {}) });

/** What is missing or wrong, by the fields of the form. `arePriced`: the usual prices of the lines are known, so a missing one counts. */
export function orderProblems({ shopId, customer, orderDate, lines }: OrderForm, arePriced: boolean): FieldErrors {
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(customer ? {} : { customer: 'Choose the customer' }),
    ...(orderDate ? {} : { orderDate: 'Choose a date' }),
    ...(lines.length > 0 ? lineProblems(lines, { needsPrice: arePriced }) : { lines: 'Add at least one product' }),
  };
}

/** What is sent, or null while something is missing. */
export function orderBody(form: OrderForm): OrderBody | null {
  const { shopId, customer, orderDate, lines } = form;
  const { items } = orderItems(lines);
  return customer && items && Object.keys(orderProblems(form, true)).length === 0 ? { shopId, customerId: customer.id, orderDate, items } : null;
}
