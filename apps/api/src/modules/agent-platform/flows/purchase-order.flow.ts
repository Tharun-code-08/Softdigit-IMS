import { FLOW_JSON_VERSION } from './add-product.flow';
import { completeFooter, dropdown, optionList, text, textArea, textInput, type FlowOption } from './flow-json-builders';

/**
 * The "New purchase order" form as WhatsApp Flow JSON, endpoint-free like the other forms. The header is dropdowns over the company's
 * own records (supplier, warehouse); the items are one text box, a line each (`Basmati rice 5kg, 10 bags, 380`), because a Meta form has no
 * repeating rows and a live product search would need an endpoint. The lines go through the same matching as a typed or photographed
 * list: products are found by name, what is not found is said, and quantities that were not given are asked for in the chat.
 */
export const PURCHASE_ORDER_FLOW = 'purchase_order';
export const PURCHASE_ORDER_SCREEN = 'PURCHASE_ORDER';

/** The values the form sends back, by the name of the field. */
export const PURCHASE_ORDER_FIELDS = ['supplier', 'supplier_name', 'warehouse', 'items', 'remarks'] as const;
export type PurchaseOrderField = (typeof PURCHASE_ORDER_FIELDS)[number];

/** The supplier choice that means "type the name below": a supplier who is not in the list yet. */
export const OTHER_SUPPLIER: FlowOption = { id: '__other__', title: 'Other (type the name)' };

/** A form's items box holds 600 characters by default; the form asks for no more. */
export const ITEMS_MAX_CHARS = 600;

/** What is sent with the message to fill the screen. Every key is declared in the screen's `data`. */
export type PurchaseOrderData = {
  suppliers: FlowOption[];
  warehouses: FlowOption[];
  init_supplier: string;
  init_supplier_name: string;
  init_warehouse: string;
  init_items: string;
  init_remarks: string;
};

export const PURCHASE_ORDER_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [
    {
      id: PURCHASE_ORDER_SCREEN,
      title: 'Purchase order',
      terminal: true,
      success: true,
      data: {
        suppliers: optionList([{ id: 'supplier-1', title: 'Anand Foods' }, OTHER_SUPPLIER]),
        warehouses: optionList([{ id: 'warehouse-1', title: 'Main warehouse' }]),
        init_supplier: text('supplier-1'),
        init_supplier_name: text(''),
        init_warehouse: text('warehouse-1'),
        init_items: text('Basmati rice 5kg, 10 bags, 380'),
        init_remarks: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'New purchase order' },
          { type: 'TextBody', text: 'Choose the supplier and warehouse, then list the items. You review the order in the chat before it is created.' },
          dropdown('Supplier', 'supplier', 'suppliers', 'init_supplier', { required: true }),
          textInput('New supplier name', 'supplier_name', 'init_supplier_name', { required: false, 'input-type': 'text', 'max-chars': '120', 'helper-text': 'Only if the supplier is not in the list' }),
          dropdown('Warehouse', 'warehouse', 'warehouses', 'init_warehouse', { required: true }),
          textArea('Items', 'items', 'init_items', { required: true, 'max-length': String(ITEMS_MAX_CHARS), 'helper-text': 'One per line: name, quantity, rate. Example: Rice 5kg, 10, 380' }),
          textInput('Remarks (optional)', 'remarks', 'init_remarks', { required: false, 'input-type': 'text', 'max-chars': '120' }),
          completeFooter('Review order', PURCHASE_ORDER_FIELDS),
        ],
      },
    },
  ],
};
