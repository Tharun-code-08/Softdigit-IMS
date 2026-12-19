import { FLOW_JSON_VERSION } from '../add-product.flow';
import { itemsHeading, itemsRouting, itemsScreenId, MAX_ITEM_SCREENS, nextActions } from '../item-chain';
import { dataExchangeFooter, dataText, datePicker, dropdown, optionList, radioGroup, text, textInput, completeFooter, type FlowOption } from '../flow-json-builders';

/**
 * The "New purchase order" form as a live, three-screen WhatsApp Flow (the first one served by the Flow endpoint):
 *
 *   ORDER   supplier, warehouse, date, payment terms, remarks
 *   ITEMS   one item at a time (product, quantity, rate), with what is already on the order; "add another" shows this
 *           screen again, "review" goes on, "search" narrows the product list
 *   REVIEW  every line and the totals, then Create order
 *
 * The order is built on the server, in the form's session. The phone sends one small step at a time and never the lines, so
 * it cannot change what is already on the order; the totals shown are the server's. The form is not offered to anyone yet:
 * it has its own key, and the single-screen form stays until this one has been tried on a phone.
 */
export const PURCHASE_ORDER_V2_FLOW = 'purchase_order_v2';
export const ORDER_SCREEN = 'ORDER';
export const ITEMS_SCREEN = 'ITEMS';
export const REVIEW_SCREEN = 'REVIEW';

/** The supplier choice that means "type the name below": a supplier who is not in the list yet. */
export const OTHER_SUPPLIER_V2: FlowOption = { id: '__other__', title: 'Other (type the name)' };

/** What the person can do after an item (the last item screen only goes on to the review): the form's one Footer sends the choice. */
export const NEXT_ACTIONS: FlowOption[] = nextActions(1);

export const PAYMENT_TERMS_OPTIONS: FlowOption[] = ['Immediate', 'Net 15', 'Net 30', 'Net 45', 'Net 60'].map((t) => ({ id: t, title: t }));

/** The fields each screen sends with its Footer, by name. */
export const ORDER_FIELDS = ['supplier', 'supplier_name', 'warehouse', 'po_date', 'payment_terms', 'remarks'] as const;
export const ITEMS_FIELDS = ['product', 'search', 'quantity', 'rate', 'next'] as const;

export type OrderScreenData = {
  suppliers: FlowOption[];
  warehouses: FlowOption[];
  payment_terms_options: FlowOption[];
  init_supplier: string;
  init_supplier_name: string;
  init_warehouse: string;
  init_po_date: string;
  init_payment_terms: string;
  init_remarks: string;
};

export type ItemsScreenData = {
  products: FlowOption[];
  next_actions: FlowOption[];
  summary: string;
  init_product: string;
  init_quantity: string;
  init_rate: string;
  init_search: string;
  init_next: string;
};

export type ReviewScreenData = { review: string };

export const PURCHASE_ORDER_V2_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  // The form is served by the endpoint, which Meta asks every Flow of that kind to declare, with where each screen may go next.
  // Forward routes only: Meta refuses a loop (INVALID_ROUTING_MODEL), and a phone refuses a next screen the model does not list.
  // So "add another item" is the next screen of a chain of item screens (ITEMS, ITEMS_2 …, see item-chain.ts), never the same screen.
  data_api_version: '3.0',
  routing_model: { [ORDER_SCREEN]: [ITEMS_SCREEN], ...itemsRouting(REVIEW_SCREEN), [REVIEW_SCREEN]: [] },
  screens: [
    {
      id: ORDER_SCREEN,
      title: 'Purchase order',
      data: {
        suppliers: optionList([{ id: 'supplier-1', title: 'Anand Foods' }, OTHER_SUPPLIER_V2]),
        warehouses: optionList([{ id: 'warehouse-1', title: 'Main warehouse' }]),
        payment_terms_options: optionList(PAYMENT_TERMS_OPTIONS),
        init_supplier: text('supplier-1'),
        init_supplier_name: text(''),
        init_warehouse: text('warehouse-1'),
        init_po_date: text('2026-12-18'),
        init_payment_terms: text('Net 30'),
        init_remarks: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'New purchase order' },
          dropdown('Supplier', 'supplier', 'suppliers', 'init_supplier', { required: true }),
          textInput('New supplier name', 'supplier_name', 'init_supplier_name', { required: false, 'input-type': 'text', 'max-chars': 120, 'helper-text': 'Only if the supplier is not in the list' }),
          dropdown('Warehouse', 'warehouse', 'warehouses', 'init_warehouse', { required: true }),
          datePicker('PO date', 'po_date', 'init_po_date', { required: true }),
          dropdown('Payment terms', 'payment_terms', 'payment_terms_options', 'init_payment_terms', { required: true }),
          textInput('Remarks', 'remarks', 'init_remarks', { required: false, 'input-type': 'text', 'max-chars': 120 }),
          dataExchangeFooter('Next: items', ORDER_FIELDS, { step: 'order' }),
        ],
      },
    },
    ...Array.from({ length: MAX_ITEM_SCREENS }, (_, i) => itemsScreen(i + 1)),
    {
      id: REVIEW_SCREEN,
      title: 'Review',
      terminal: true,
      success: true,
      data: { review: text('1. Rice 25 kg × 50 = ₹65,625') },
      layout: {
        type: 'SingleColumnLayout',
        children: [{ type: 'TextHeading', text: 'Review your order' }, dataText('review'), completeFooter('Create order', [])],
      },
    },
  ],
};

/** The nth item screen: the same fields on each, so the endpoint reads them the same way; `n` tells it which screen sent them. */
function itemsScreen(n: number) {
  return {
    id: itemsScreenId(n),
    title: n === 1 ? 'Items' : `Item ${n}`,
    data: {
      products: optionList([{ id: 'product-1', title: 'RICE25 Rice 25 kg bag' }]),
      next_actions: optionList(nextActions(n)),
      summary: text('No items yet.'),
      init_product: text(''),
      init_quantity: text(''),
      init_rate: text(''),
      init_search: text(''),
      init_next: text(n < MAX_ITEM_SCREENS ? 'add' : 'review'),
    },
    layout: {
      type: 'SingleColumnLayout',
      children: [
        { type: 'TextHeading', text: itemsHeading(n) },
        dataText('summary'),
        dropdown('Product', 'product', 'products', 'init_product', { required: false }),
        textInput('Or type code/name', 'search', 'init_search', { required: false, 'input-type': 'text', 'max-chars': 60 }),
        textInput('Quantity', 'quantity', 'init_quantity', { required: false, 'input-type': 'number', 'helper-text': 'In the product’s own unit' }),
        textInput('Rate', 'rate', 'init_rate', { required: false, 'input-type': 'number', 'helper-text': 'Leave empty for the product’s usual price' }),
        radioGroup('What next', 'next', 'next_actions', 'init_next', { required: true }),
        dataExchangeFooter('Continue', ITEMS_FIELDS, { step: 'items', n: String(n) }),
      ],
    },
  };
}
