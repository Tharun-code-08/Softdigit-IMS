import { FLOW_JSON_VERSION } from './add-product.flow';
import { completeFooter, dropdown, optionList, text, textArea, textInput, type FlowOption } from './flow-json-builders';

/**
 * The "Stock transfer" form as WhatsApp Flow JSON, endpoint-free: the two warehouses are dropdowns over the ones the person may act
 * in; the items are one text box, a line each (`Basmati rice 5kg, 20`). The draft is the assistant's stock transfer draft, with the
 * products matched strictly (an unclear name is asked about, never guessed). Approving makes a draft transfer; moving the stock is a
 * second approval.
 */
export const STOCK_TRANSFER_FLOW = 'stock_transfer';
export const STOCK_TRANSFER_SCREEN = 'STOCK_TRANSFER';

export const STOCK_TRANSFER_FIELDS = ['from_warehouse', 'to_warehouse', 'items', 'notes'] as const;

export const TRANSFER_ITEMS_MAX_CHARS = 600;

export type StockTransferData = {
  warehouses: FlowOption[];
  init_from: string;
  init_to: string;
  init_items: string;
  init_notes: string;
};

export const STOCK_TRANSFER_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [
    {
      id: STOCK_TRANSFER_SCREEN,
      title: 'Stock transfer',
      terminal: true,
      success: true,
      data: {
        warehouses: optionList([{ id: 'warehouse-1', title: 'Main warehouse' }, { id: 'warehouse-2', title: 'Shop floor' }]),
        init_from: text('warehouse-1'),
        init_to: text('warehouse-2'),
        init_items: text('Basmati rice 5kg, 20'),
        init_notes: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'Stock transfer' },
          { type: 'TextBody', text: 'Choose where the goods go from and to, then list the items. You review it in the chat; the stock moves only when you post it.' },
          dropdown('From warehouse', 'from_warehouse', 'warehouses', 'init_from', { required: true }),
          dropdown('To warehouse', 'to_warehouse', 'warehouses', 'init_to', { required: true }),
          textArea('Items', 'items', 'init_items', { required: true, 'max-length': String(TRANSFER_ITEMS_MAX_CHARS), 'helper-text': 'One per line: name, quantity. Example: Rice 5kg, 20' }),
          textInput('Notes (optional)', 'notes', 'init_notes', { required: false, 'input-type': 'text', 'max-chars': '120' }),
          completeFooter('Review transfer', STOCK_TRANSFER_FIELDS),
        ],
      },
    },
  ],
};
