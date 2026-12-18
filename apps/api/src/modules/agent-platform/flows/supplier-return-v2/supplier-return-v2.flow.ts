import { FLOW_JSON_VERSION } from '../add-product.flow';
import { completeFooter, dataExchangeFooter, dataText, dropdown, optionList, radioGroup, text, textInput, type FlowOption } from '../flow-json-builders';

/**
 * The "Return to supplier" form as a live, three-screen WhatsApp Flow, against a posted goods receipt as on the web (ReturnsPage):
 *
 *   RECEIPT  the posted goods receipt the goods came in on, why they go back, and a remark
 *   LINES    that receipt's lines one at a time (what is left to return, and how many go back); "add another" shows this
 *            screen again, "review" goes on
 *   REVIEW   every line, then Create draft
 *
 * The return is built on the server, in the form's session; nothing is created. The finished form becomes the same supplier
 * return draft the chat makes, which is created only when the person approves it.
 */
export const SUPPLIER_RETURN_V2_FLOW = 'supplier_return_v2';
export const RECEIPT_SCREEN = 'RECEIPT';
export const LINES_SCREEN = 'LINES';
export const REVIEW_SCREEN = 'REVIEW';

/** The web's reasons, in its words (the codes are the API's). */
export const RETURN_REASONS: FlowOption[] = [
  { id: 'DAMAGED', title: 'Damaged' },
  { id: 'WRONG_ITEM', title: 'Wrong item' },
  { id: 'EXPIRED', title: 'Expired' },
  { id: 'EXCESS', title: 'Excess' },
];

export const NEXT_ACTIONS: FlowOption[] = [
  { id: 'add', title: 'Add this item, then another' },
  { id: 'review', title: 'Review the return' },
];

/** The fields each screen sends with its Footer, by name. */
export const RECEIPT_FIELDS = ['receipt', 'reason', 'remarks'] as const;
export const LINES_FIELDS = ['line', 'quantity', 'next'] as const;

export type ReceiptScreenData = {
  receipts: FlowOption[];
  reasons: FlowOption[];
  init_receipt: string;
  init_reason: string;
  init_remarks: string;
};

export type LinesScreenData = {
  lines: FlowOption[];
  next_actions: FlowOption[];
  summary: string;
  init_line: string;
  init_quantity: string;
  init_next: string;
};

export const SUPPLIER_RETURN_V2_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  // Served by the endpoint: forward routes only (Meta refuses a loop); "add another item" is the endpoint answering the lines
  // screen with the lines screen again, as in the purchase order form.
  data_api_version: '3.0',
  routing_model: { [RECEIPT_SCREEN]: [LINES_SCREEN], [LINES_SCREEN]: [REVIEW_SCREEN], [REVIEW_SCREEN]: [] },
  screens: [
    {
      id: RECEIPT_SCREEN,
      title: 'Return to supplier',
      data: {
        receipts: optionList([{ id: 'receipt-1', title: 'GR-0042 Anand Foods' }]),
        reasons: optionList(RETURN_REASONS),
        init_receipt: text('receipt-1'),
        init_reason: text(''),
        init_remarks: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'Return goods to a supplier' },
          { type: 'TextBody', text: 'Choose the posted goods receipt the goods came in on (newest first), and why they go back.' },
          dropdown('Goods receipt', 'receipt', 'receipts', 'init_receipt', { required: true }),
          dropdown('Reason', 'reason', 'reasons', 'init_reason', { required: true }),
          textInput('Remarks', 'remarks', 'init_remarks', { required: false, 'input-type': 'text', 'max-chars': 120 }),
          dataExchangeFooter('Next: items', RECEIPT_FIELDS, { step: 'receipt' }),
        ],
      },
    },
    {
      id: LINES_SCREEN,
      title: 'Items',
      data: {
        lines: optionList([{ id: 'line-1', title: 'RICE25 (50 left)' }]),
        next_actions: optionList(NEXT_ACTIONS),
        summary: text('Nothing to return yet.'),
        init_line: text(''),
        init_quantity: text(''),
        init_next: text('add'),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'Add an item' },
          dataText('summary'),
          dropdown('Item (qty left)', 'line', 'lines', 'init_line', { required: false }),
          textInput('Quantity to return', 'quantity', 'init_quantity', { required: false, 'input-type': 'number', 'helper-text': 'In the receipt’s unit, up to what is left' }),
          radioGroup('What next', 'next', 'next_actions', 'init_next', { required: true }),
          dataExchangeFooter('Continue', LINES_FIELDS, { step: 'lines' }),
        ],
      },
    },
    {
      id: REVIEW_SCREEN,
      title: 'Review',
      terminal: true,
      success: true,
      data: { review: text('1. RICE25 · 5 BAG') },
      layout: {
        type: 'SingleColumnLayout',
        children: [{ type: 'TextHeading', text: 'Review your return' }, dataText('review'), completeFooter('Create draft', [])],
      },
    },
  ],
};
