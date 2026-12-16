import { FLOW_JSON_VERSION } from './add-product.flow';
import { completeFooter, dropdown, optionList, text, textArea, textInput, type FlowOption } from './flow-json-builders';

/**
 * The "New sales order" form as WhatsApp Flow JSON, endpoint-free like the other forms. The customer is a dropdown over the company's
 * own customers (the order is raised in that customer's warehouse, so there is no separate warehouse field to get wrong); the items are
 * one text box, a line each (`Basmati rice 5kg, 10, 450`), for the reason given in the purchase order form: a Meta form has no
 * repeating rows and a live product search would need an endpoint. The price is optional: a line without one takes the product's
 * selling price. The lines go through the same matching as a typed or photographed list, and the draft says what is in stock.
 */
export const SALES_ORDER_FLOW = 'sales_order';
export const SALES_ORDER_SCREEN = 'SALES_ORDER';

/** The values the form sends back, by the name of the field. */
export const SALES_ORDER_FIELDS = ['customer', 'customer_name', 'items', 'remarks'] as const;
export type SalesOrderField = (typeof SALES_ORDER_FIELDS)[number];

/** The customer choice that means "type the name below": a customer who is not in the list yet. */
export const OTHER_CUSTOMER: FlowOption = { id: '__other__', title: 'Other (type the name)' };

/** A form's items box holds 600 characters by default; the form asks for no more. */
export const SALES_ITEMS_MAX_CHARS = 600;

/** What is sent with the message to fill the screen. Every key is declared in the screen's `data`. */
export type SalesOrderData = {
  customers: FlowOption[];
  init_customer: string;
  init_customer_name: string;
  init_items: string;
  init_remarks: string;
};

export const SALES_ORDER_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [
    {
      id: SALES_ORDER_SCREEN,
      title: 'Sales order',
      terminal: true,
      success: true,
      data: {
        customers: optionList([{ id: 'customer-1', title: 'Kumar Stores' }, OTHER_CUSTOMER]),
        init_customer: text('customer-1'),
        init_customer_name: text(''),
        init_items: text('Basmati rice 5kg, 10, 450'),
        init_remarks: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'New sales order' },
          { type: 'TextBody', text: 'Choose the customer, then list the items. You see what is in stock and review the order in the chat before it is created.' },
          dropdown('Customer', 'customer', 'customers', 'init_customer', { required: true }),
          textInput('New customer name', 'customer_name', 'init_customer_name', { required: false, 'input-type': 'text', 'max-chars': '120', 'helper-text': 'Only if the customer is not in the list' }),
          textArea('Items', 'items', 'init_items', { required: true, 'max-length': String(SALES_ITEMS_MAX_CHARS), 'helper-text': 'One per line: name, quantity, price (optional). Example: Rice 5kg, 10, 450' }),
          textInput('Remarks (optional)', 'remarks', 'init_remarks', { required: false, 'input-type': 'text', 'max-chars': '120' }),
          completeFooter('Review order', SALES_ORDER_FIELDS),
        ],
      },
    },
  ],
};
