import { FLOW_JSON_VERSION } from './add-product.flow';
import { completeFooter, dropdown, optionList, text, textInput, type FlowOption } from './flow-json-builders';

/**
 * The "New invoice" form as WhatsApp Flow JSON, endpoint-free like the other forms: an invoice for a customer with a total, without
 * lines or a GST breakup. An invoice for a sales order is not this form: it is made from the order (a pick from the list of confirmed
 * orders), because only the order carries the lines and the tax. The customer is a dropdown over the company's own customers; the
 * invoice is raised in that customer's warehouse.
 */
export const INVOICE_FLOW = 'invoice';
export const INVOICE_SCREEN = 'INVOICE';

/** The values the form sends back, by the name of the field. */
export const INVOICE_FIELDS = ['customer', 'total', 'due_date', 'remarks'] as const;
export type InvoiceField = (typeof INVOICE_FIELDS)[number];

/** What is sent with the message to fill the screen. Every key is declared in the screen's `data`. */
export type InvoiceData = {
  customers: FlowOption[];
  init_customer: string;
  init_total: string;
  init_due_date: string;
  init_remarks: string;
};

export const INVOICE_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [
    {
      id: INVOICE_SCREEN,
      title: 'Invoice',
      terminal: true,
      success: true,
      data: {
        customers: optionList([{ id: 'customer-1', title: 'Kumar Stores' }]),
        init_customer: text('customer-1'),
        init_total: text('12400'),
        init_due_date: text('31/12/2026'),
        init_remarks: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'New invoice' },
          { type: 'TextBody', text: 'For an invoice with a total only. To invoice a sales order, use Invoice a sales order in the menu. You review it in the chat; approving issues it.' },
          dropdown('Customer', 'customer', 'customers', 'init_customer', { required: true }),
          textInput('Total (₹)', 'total', 'init_total', { required: true, 'input-type': 'number', 'helper-text': 'The amount to invoice, tax included' }),
          textInput('Due date (optional)', 'due_date', 'init_due_date', { required: false, 'input-type': 'text', 'max-chars': '10', 'helper-text': 'Like 31/12/2026. Blank uses the customer’s terms' }),
          textInput('Remarks (optional)', 'remarks', 'init_remarks', { required: false, 'input-type': 'text', 'max-chars': '120' }),
          completeFooter('Review invoice', INVOICE_FIELDS),
        ],
      },
    },
  ],
};
