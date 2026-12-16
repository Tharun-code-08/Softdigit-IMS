import { FLOW_JSON_VERSION } from './add-product.flow';
import { completeFooter, dropdown, flag, optionList, text, textArea, textInput, type FlowOption } from './flow-json-builders';

/**
 * The "Receive goods" form as WhatsApp Flow JSON, endpoint-free like the others. It is opened for one purchase order, chosen in the
 * chat first: the items box starts with a line per order line still to receive (`1) Basmati rice 5kg, 10`), the quantity being what
 * is left, and the person changes each quantity to what actually arrived (0 or no line for none). Lines are matched by their number,
 * not their name. A batch and an expiry date can follow the quantity. Posting to stock is a separate step in the chat.
 */
export const RECEIVE_GOODS_FLOW = 'receive_goods';
export const RECEIVE_GOODS_SCREEN = 'RECEIVE_GOODS';

/** The values the form sends back, by the name of the field. */
export const RECEIVE_GOODS_FIELDS = ['storage_location', 'supplier_ref', 'items', 'remarks'] as const;
export type ReceiveGoodsField = (typeof RECEIVE_GOODS_FIELDS)[number];

/** What is sent with the message to fill the screen. Every key is declared in the screen's `data`. */
export type ReceiveGoodsData = {
  /** "Receive goods against PO-00042": 80 characters at most. */
  heading: string;
  /** What to do, and how many of the order's lines are in the box. */
  note: string;
  storage_locations: FlowOption[];
  storage_visible: boolean;
  storage_required: boolean;
  init_storage: string;
  init_supplier_ref: string;
  init_items: string;
  init_remarks: string;
};

export const RECEIVE_GOODS_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [
    {
      id: RECEIVE_GOODS_SCREEN,
      title: 'Receive goods',
      terminal: true,
      success: true,
      data: {
        heading: text('Receive goods against PO-00042'),
        note: text('Change each quantity to what arrived. Use 0 for what did not. Add a batch and expiry after the quantity if you need them.'),
        storage_locations: optionList([{ id: 'loc-1', title: 'Rack A' }, { id: 'loc-2', title: 'Rack B' }]),
        storage_visible: flag(true),
        storage_required: flag(true),
        init_storage: text(''),
        init_supplier_ref: text(''),
        init_items: text('1) Basmati rice 5kg, 10\n2) Sugar 50kg, 4'),
        init_remarks: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: '${data.heading}' },
          { type: 'TextBody', text: '${data.note}' },
          dropdown('Storage location', 'storage_location', 'storage_locations', 'init_storage', { required: '${data.storage_required}', visible: '${data.storage_visible}' }),
          textArea('Received', 'items', 'init_items', { required: true, 'max-length': '600', 'helper-text': 'n) name, quantity, batch, expiry. 0 = not received' }),
          textInput('Supplier bill no.', 'supplier_ref', 'init_supplier_ref', { required: false, 'input-type': 'text', 'max-chars': '60', 'helper-text': 'The supplier’s bill or challan number, if any' }),
          textInput('Remarks (optional)', 'remarks', 'init_remarks', { required: false, 'input-type': 'text', 'max-chars': '120' }),
          completeFooter('Review receipt', RECEIVE_GOODS_FIELDS),
        ],
      },
    },
  ],
};
