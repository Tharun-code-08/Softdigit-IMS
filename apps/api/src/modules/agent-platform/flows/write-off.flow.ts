import { FLOW_JSON_VERSION } from './add-product.flow';
import { completeFooter, dropdown, optionList, text, textInput, type FlowOption } from './flow-json-builders';

/**
 * The "Write off stock" form as WhatsApp Flow JSON, endpoint-free: the warehouse and the reason are dropdowns, the product is typed
 * (name or code), then the quantity. One product per write-off, like the app. The draft is the assistant's write-off draft, which says
 * that approving POSTS it and the stock goes down at once.
 */
export const WRITE_OFF_FLOW = 'write_off';
export const WRITE_OFF_SCREEN = 'WRITE_OFF';

export const WRITE_OFF_FIELDS = ['warehouse', 'product', 'quantity', 'reason', 'remarks'] as const;

/** The reasons offered, by the id the form sends. The reason on the write-off is the title (or the remarks, for "Other"). */
export const WRITE_OFF_REASONS: readonly FlowOption[] = [
  { id: 'damaged', title: 'Damaged' },
  { id: 'expired', title: 'Expired' },
  { id: 'lost', title: 'Lost or missing' },
  { id: 'spoiled', title: 'Spoiled' },
  { id: 'other', title: 'Other (say in remarks)' },
];

export type WriteOffData = {
  warehouses: FlowOption[];
  reasons: FlowOption[];
  init_warehouse: string;
  init_product: string;
  init_quantity: string;
  init_reason: string;
  init_remarks: string;
};

export const WRITE_OFF_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [
    {
      id: WRITE_OFF_SCREEN,
      title: 'Write off stock',
      terminal: true,
      success: true,
      data: {
        warehouses: optionList([{ id: 'warehouse-1', title: 'Main warehouse' }]),
        reasons: optionList([...WRITE_OFF_REASONS]),
        init_warehouse: text('warehouse-1'),
        init_product: text('Basmati rice 5kg'),
        init_quantity: text('2'),
        init_reason: text('damaged'),
        init_remarks: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'Write off stock' },
          { type: 'TextBody', text: 'One product at a time. You review it in the chat; approving takes the stock off right away.' },
          dropdown('Warehouse', 'warehouse', 'warehouses', 'init_warehouse', { required: true }),
          textInput('Product', 'product', 'init_product', { required: true, 'input-type': 'text', 'max-chars': '120', 'helper-text': 'Its name or code, exactly as in your products' }),
          textInput('Quantity', 'quantity', 'init_quantity', { required: true, 'input-type': 'number' }),
          dropdown('Reason', 'reason', 'reasons', 'init_reason', { required: true }),
          textInput('Remarks (optional)', 'remarks', 'init_remarks', { required: false, 'input-type': 'text', 'max-chars': '120' }),
          completeFooter('Review write-off', WRITE_OFF_FIELDS),
        ],
      },
    },
  ],
};
