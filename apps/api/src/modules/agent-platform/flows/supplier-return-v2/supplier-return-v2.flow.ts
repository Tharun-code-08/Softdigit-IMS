import { FLOW_JSON_VERSION } from '../add-product.flow';
import { itemsHeading, itemsRouting, itemsScreenId, MAX_ITEM_SCREENS, nextActions } from '../item-chain';
import { completeFooter, dataExchangeFooter, dataText, dropdown, optionList, radioGroup, text, textInput, type FlowOption } from '../flow-json-builders';

/**
 * The "Return to supplier" form as a live, three-screen WhatsApp Flow, against a posted goods receipt as on the web (ReturnsPage):
 *
 *   RECEIPT  the posted goods receipt the goods came in on, why they go back, and a remark
 *   LINES    that receipt's lines one at a time (what is left to return, and how many go back). Each item has a screen of its
 *            own (ITEMS, ITEMS_2 …, see item-chain.ts): "add another" goes to the next one, "review" goes on. Meta lets a
 *            screen route only forward, so an item is never added by showing a screen again.
 *   REVIEW   every line, then Create draft
 *
 * The return is built on the server, in the form's session; nothing is created. The finished form becomes the same supplier
 * return draft the chat makes, which is created only when the person approves it.
 */
export const SUPPLIER_RETURN_V2_FLOW = 'supplier_return_v2';
export const RECEIPT_SCREEN = 'RECEIPT';
/** The first of the item screens (the chain is in item-chain.ts). */
export const LINES_SCREEN = itemsScreenId(1);
export const REVIEW_SCREEN = 'REVIEW';

/** The web's reasons, in its words (the codes are the API's). */
export const RETURN_REASONS: FlowOption[] = [
  { id: 'DAMAGED', title: 'Damaged' },
  { id: 'WRONG_ITEM', title: 'Wrong item' },
  { id: 'EXPIRED', title: 'Expired' },
  { id: 'EXCESS', title: 'Excess' },
];

/** What the person can do after an item (the last item screen only goes on to the review). */
export const NEXT_ACTIONS: FlowOption[] = nextActions(1);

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
  // Served by the endpoint: forward routes only (Meta refuses a loop). "Add another item" is the next screen of the item chain.
  data_api_version: '3.0',
  routing_model: { [RECEIPT_SCREEN]: [LINES_SCREEN], ...itemsRouting(REVIEW_SCREEN), [REVIEW_SCREEN]: [] },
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
    ...Array.from({ length: MAX_ITEM_SCREENS }, (_, i) => linesScreen(i + 1)),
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

/** The nth item screen: the same fields on each, so the endpoint reads them the same way; `n` tells it which screen sent them. */
function linesScreen(n: number) {
  return {
    id: itemsScreenId(n),
    title: n === 1 ? 'Items' : `Item ${n}`,
    data: {
      lines: optionList([{ id: 'line-1', title: 'RICE25 (50 left)' }]),
      next_actions: optionList(nextActions(n)),
      summary: text('Nothing to return yet.'),
      init_line: text(''),
      init_quantity: text(''),
      init_next: text(n < MAX_ITEM_SCREENS ? 'add' : 'review'),
    },
    layout: {
      type: 'SingleColumnLayout',
      children: [
        { type: 'TextHeading', text: itemsHeading(n) },
        dataText('summary'),
        dropdown('Item (qty left)', 'line', 'lines', 'init_line', { required: false }),
        textInput('Quantity to return', 'quantity', 'init_quantity', { required: false, 'input-type': 'number', 'helper-text': 'In the receipt’s unit, up to what is left' }),
        radioGroup('What next', 'next', 'next_actions', 'init_next', { required: true }),
        dataExchangeFooter('Continue', LINES_FIELDS, { step: 'lines', n: String(n) }),
      ],
    },
  };
}
