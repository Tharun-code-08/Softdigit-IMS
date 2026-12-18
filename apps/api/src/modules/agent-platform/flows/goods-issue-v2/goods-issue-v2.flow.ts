import { GOODS_ISSUE_TYPES } from '../../ai/tools/write/goods-issue-usage';
import { FLOW_JSON_VERSION } from '../add-product.flow';
import { completeFooter, dataExchangeFooter, dataText, dropdown, optionList, radioGroup, text, textInput, type FlowOption } from '../flow-json-builders';

/**
 * The "New goods issue" form as a live, three-screen WhatsApp Flow, built like the live purchase order form (see
 * purchase-order-v2.flow.ts):
 *
 *   ISSUE   the store the stock leaves, the issue type (Usage first, as on the web) and a reason or note
 *   ITEMS   one item at a time (product, quantity), with what is already on the issue and the stock left; "add another" shows
 *           this screen again, "review" goes on, "search" narrows the product list
 *   REVIEW  every line, then Create draft
 *
 * The issue is built on the server, in the form's session; nothing is created. The finished form becomes the same goods issue
 * draft the chat makes, which posts (and so lowers the stock) only when the person approves it.
 */
export const GOODS_ISSUE_V2_FLOW = 'goods_issue_v2';
export const ISSUE_SCREEN = 'ISSUE';
export const ITEMS_SCREEN = 'ITEMS';
export const REVIEW_SCREEN = 'REVIEW';

export const ISSUE_TYPE_OPTIONS: FlowOption[] = GOODS_ISSUE_TYPES.map((t) => ({ id: t, title: t }));

/** What the person can do after an item: the form's one Footer sends the choice. */
export const NEXT_ACTIONS: FlowOption[] = [
  { id: 'add', title: 'Add this item, then another' },
  { id: 'review', title: 'Review the issue' },
  { id: 'search', title: 'Search products first' },
];

/** The fields each screen sends with its Footer, by name. */
export const ISSUE_FIELDS = ['warehouse', 'issue_type', 'reason'] as const;
export const ITEMS_FIELDS = ['product', 'quantity', 'search', 'next'] as const;

export type IssueScreenData = {
  warehouses: FlowOption[];
  issue_types: FlowOption[];
  init_warehouse: string;
  init_issue_type: string;
  init_reason: string;
};

export type ItemsScreenData = {
  products: FlowOption[];
  next_actions: FlowOption[];
  summary: string;
  init_product: string;
  init_quantity: string;
  init_search: string;
  init_next: string;
};

export const GOODS_ISSUE_V2_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  // Served by the endpoint: forward routes only (Meta refuses a loop). "Add another item" is the endpoint answering the items
  // screen with the items screen again, which works on a phone for the purchase order form.
  data_api_version: '3.0',
  routing_model: { [ISSUE_SCREEN]: [ITEMS_SCREEN], [ITEMS_SCREEN]: [REVIEW_SCREEN], [REVIEW_SCREEN]: [] },
  screens: [
    {
      id: ISSUE_SCREEN,
      title: 'Goods issue',
      data: {
        warehouses: optionList([{ id: 'warehouse-1', title: 'Main store' }]),
        issue_types: optionList(ISSUE_TYPE_OPTIONS),
        init_warehouse: text('warehouse-1'),
        init_issue_type: text('Usage'),
        init_reason: text(''),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'New goods issue' },
          dropdown('Store', 'warehouse', 'warehouses', 'init_warehouse', { required: true }),
          dropdown('Issue type', 'issue_type', 'issue_types', 'init_issue_type', { required: true }),
          textInput('Reason or note', 'reason', 'init_reason', { required: false, 'input-type': 'text', 'max-chars': 200, 'helper-text': 'Needed for Others. Usage fills itself in with the date and time.' }),
          dataExchangeFooter('Next: items', ISSUE_FIELDS, { step: 'issue' }),
        ],
      },
    },
    {
      id: ITEMS_SCREEN,
      title: 'Items',
      data: {
        products: optionList([{ id: 'product-1', title: 'RICE25 Rice 25 kg bag' }]),
        next_actions: optionList(NEXT_ACTIONS),
        summary: text('No items yet.'),
        init_product: text(''),
        init_quantity: text(''),
        init_search: text(''),
        init_next: text('add'),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'Add an item' },
          dataText('summary'),
          dropdown('Product', 'product', 'products', 'init_product', { required: false }),
          textInput('Quantity', 'quantity', 'init_quantity', { required: false, 'input-type': 'number', 'helper-text': 'In the product’s own unit' }),
          textInput('Search products', 'search', 'init_search', { required: false, 'input-type': 'text', 'max-chars': 60, 'helper-text': 'A name or code, then choose Search below' }),
          radioGroup('What next', 'next', 'next_actions', 'init_next', { required: true }),
          dataExchangeFooter('Continue', ITEMS_FIELDS, { step: 'items' }),
        ],
      },
    },
    {
      id: REVIEW_SCREEN,
      title: 'Review',
      terminal: true,
      success: true,
      data: { review: text('1. Rice 25 kg · 5 BAG') },
      layout: {
        type: 'SingleColumnLayout',
        children: [{ type: 'TextHeading', text: 'Review your issue' }, dataText('review'), completeFooter('Create draft', [])],
      },
    },
  ],
};
