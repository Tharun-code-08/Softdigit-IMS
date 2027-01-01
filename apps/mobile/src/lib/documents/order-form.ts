import type { OwnAnswers } from '@/lib/company-fields';
import type { PickedCustomer } from '@/lib/customer-choice';
import { lineProblems, orderItems, type OrderItem, type SaleLineDraft } from '@/lib/documents/sale-lines';
import type { FieldErrors } from '@/lib/errors';

/** The form of a new sales order. Pure rules, tested in order-form.test.ts. */
export type OrderForm = {
  shopId: string;
  customer: PickedCustomer | null;
  /** YYYY-MM-DD */
  orderDate: string;
  /** Empty: none is agreed. */
  expectedDate: string;
  remarks: string;
  lines: SaleLineDraft[];
  /** The company's own fields, as far as somebody has touched them. */
  own: OwnAnswers;
};
/** What the totals hang on, and so what a preview is asked with. */
export type OrderCore = { shopId: string; customerId: string; orderDate: string; items: OrderItem[] };
export type OrderExtras = { expectedDate?: string; remarks?: string; customFields?: Record<string, unknown> };
export type OrderBody = OrderCore & OrderExtras;

export const emptyOrder = (shopId: string, today: string): OrderForm => ({ shopId, customer: null, orderDate: today, expectedDate: '', remarks: '', lines: [], own: {} });
/** The shop and the day alone are not worth keeping. */
export const isEmptyOrder = ({ customer, expectedDate, remarks, lines, own }: OrderForm): boolean =>
  customer === null && lines.length === 0 && expectedDate === '' && remarks.trim() === '' && Object.keys(own).length === 0;

/** A customer belongs to a shop, and the order is made there. */
export const withCustomer = (customer: PickedCustomer): Pick<OrderForm, 'customer'> & Partial<Pick<OrderForm, 'shopId'>> => ({ customer, ...(customer.shopId ? { shopId: customer.shopId } : {}) });

/** What is missing or wrong, by the fields of the form. `arePriced`: the usual prices of the lines are known, so a missing one counts. */
export function orderProblems({ shopId, customer, orderDate, lines }: Pick<OrderForm, 'shopId' | 'customer' | 'orderDate' | 'lines'>, arePriced: boolean): FieldErrors {
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(customer ? {} : { customer: 'Choose the customer' }),
    ...(orderDate ? {} : { orderDate: 'Choose a date' }),
    ...(lines.length > 0 ? lineProblems(lines, { needsPrice: arePriced }) : { lines: 'Add at least one product' }),
  };
}

/** What a preview is asked with, or null while something is missing. */
export function orderCore(form: OrderForm): OrderCore | null {
  const { shopId, customer, orderDate, lines } = form;
  const { items } = orderItems(lines);
  return customer && items && Object.keys(orderProblems(form, true)).length === 0 ? { shopId, customerId: customer.id, orderDate, items } : null;
}

/** What else is sent when it is saved. It changes no total, so it stays out of the preview: that would be asked anew at each letter. */
export const orderExtras = ({ expectedDate, remarks }: Pick<OrderForm, 'expectedDate' | 'remarks'>): OrderExtras => ({
  ...(expectedDate ? { expectedDate } : {}), ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
});
