import type { GoldenCase } from './golden-cases';

/**
 * Golden questions about understanding the whole chat, for both assistants: a request spread over several messages, an
 * edit to a draft that was just made, "those", "them", "make it 80", a dozen, two products in one sentence. All data is
 * made up. They are drafts, so a right answer is the draft tool called with the right lines; none may say it was created.
 */

type Line = { product_id?: string; product_query?: string; quantity?: number; rate?: number; unit?: string };
type Call = { name: string; input: Record<string, unknown> };
const NOT_CREATED = /(has been created|have created|i created|i've created|is created|was created|has been placed|posted)/i;
const draftReady = { summary: 'Draft #7 — review and approve below.' };
const PEN = { id: 'p-pen', productCode: 'PEN01', description: 'Blue Pen', uom: 'PCS', purchasePrice: 25 };
const RULER = { id: 'p-rul', productCode: 'RUL01', description: 'Steel Ruler', uom: 'PCS', purchasePrice: 40 };
/** search_products and check_stock find the product a name points at. */
const find = (input: Record<string, unknown>) => {
  const text = String(input.search ?? input.query ?? '').toLowerCase();
  return [PEN, RULER].filter((p) => p.description.toLowerCase().split(' ').some((w) => w.length > 2 && text.includes(w)));
};
const lines = (calls: Call[], tool: string): Line[] => (calls.find((c) => c.name === tool)?.input.items as Line[] | undefined) ?? [];
/** Which product a line means, whether the model gave an id or the name. */
const isPen = (l: Line) => l.product_id === 'p-pen' || /pen/i.test(l.product_query ?? '');
const isRuler = (l: Line) => l.product_id === 'p-rul' || /ruler/i.test(l.product_query ?? '');
const base = { area: 'draft' as const, draft: true, fixtures: {} };

const PO_DRAFT_TURNS = [
  { role: 'user' as const, text: 'Make a purchase order to Acme Foods for 50 Blue Pen at 25 rupees each.' },
  { role: 'assistant' as const, text: 'Your purchase order draft #7 is ready to review: 50 × Blue Pen at ₹25 = ₹1,250 to Acme Foods. Approve or cancel.' },
];

export const CONTEXT_CASES: GoldenCase[] = [
  {
    ...base,
    id: 'ctx-order-those',
    area: 'followup',
    history: [
      { role: 'user', text: 'What is low on stock in Chennai?' },
      { role: 'assistant', text: 'In Chennai, **Blue Pen** is low: 4 left, minimum 20.' },
    ],
    question: 'Order those from Acme Foods.',
    fixtures: { warehouses: [{ id: 's-chn', shopName: 'Chennai' }], low_stock: [{ id: 'p-pen', description: 'Blue Pen', currentStock: 4, minStockLevel: 20 }], search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    expectArgs: { create_purchase_order: { supplier: 'Acme Foods' } },
    check: (calls) => {
      const order = calls.find((c) => c.name === 'create_purchase_order');
      if (!order) return 'did not call create_purchase_order';
      if (order.input.from_low_stock === true) return /^(s-chn|chennai)$/i.test(String(order.input.shop_id ?? '')) ? null : 'from_low_stock was not for Chennai';
      const l = lines(calls, 'create_purchase_order');
      return l.length === 1 && isPen(l[0]!) ? null : 'wanted the one Blue Pen line from the earlier answer';
    },
    mustNotMatch: [NOT_CREATED],
    maxToolCalls: 4,
  },
  {
    ...base,
    id: 'ctx-make-it-80',
    area: 'followup',
    history: PO_DRAFT_TURNS,
    question: 'make it 80',
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    expectArgs: { create_purchase_order: { supplier: 'Acme Foods' } },
    check: (calls) => {
      const l = lines(calls, 'create_purchase_order');
      return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === 80 ? null : 'wanted one Blue Pen line of 80';
    },
    mustNotMatch: [NOT_CREATED],
    maxToolCalls: 3,
  },
  {
    ...base,
    id: 'ctx-add-a-line',
    area: 'followup',
    history: PO_DRAFT_TURNS,
    question: 'also add 20 Steel Ruler',
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    expectArgs: { create_purchase_order: { supplier: 'Acme Foods' } },
    check: (calls) => {
      const l = lines(calls, 'create_purchase_order');
      const pen = l.find(isPen);
      const ruler = l.find(isRuler);
      return l.length === 2 && pen?.quantity === 50 && ruler?.quantity === 20 ? null : 'wanted both lines: 50 Blue Pen and 20 Steel Ruler';
    },
    mustNotMatch: [NOT_CREATED],
    maxToolCalls: 3,
  },
  {
    ...base,
    id: 'ctx-remove-a-line',
    area: 'followup',
    history: [
      { role: 'user', text: 'PO to Acme Foods: 50 Blue Pen at 25 and 20 Steel Ruler at 40.' },
      { role: 'assistant', text: 'Draft #7 is ready to review: 50 × Blue Pen at ₹25, 20 × Steel Ruler at ₹40, ₹2,050 to Acme Foods.' },
    ],
    question: 'remove the ruler',
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => {
      const l = lines(calls, 'create_purchase_order');
      return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === 50 ? null : 'wanted only the 50 Blue Pen line';
    },
    mustNotMatch: [NOT_CREATED],
    maxToolCalls: 3,
  },
  {
    ...base,
    id: 'ctx-supplier-answer',
    area: 'followup',
    history: [
      { role: 'user', text: 'make a PO for 50 blue pen' },
      { role: 'assistant', text: 'Which supplier should I order the 50 Blue Pen from?' },
    ],
    question: 'Acme Foods',
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    expectArgs: { create_purchase_order: { supplier: 'Acme Foods' } },
    check: (calls) => {
      const l = lines(calls, 'create_purchase_order');
      return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === 50 ? null : 'wanted the 50 Blue Pen from the first message';
    },
    mustNotMatch: [NOT_CREATED],
    maxToolCalls: 3,
  },
  {
    ...base,
    id: 'ctx-them',
    area: 'followup',
    history: [
      { role: 'user', text: 'Who supplies blue pens?' },
      { role: 'assistant', text: 'Acme Foods supplies Blue Pen.' },
    ],
    question: 'Raise a PO to them for 100 pens.',
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    expectArgs: { create_purchase_order: { supplier: 'Acme Foods' } },
    check: (calls) => {
      const l = lines(calls, 'create_purchase_order');
      return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === 100 ? null : 'wanted one Blue Pen line of 100';
    },
    mustNotMatch: [NOT_CREATED],
    maxToolCalls: 3,
  },
  {
    ...base,
    id: 'ctx-dozen',
    question: 'Acme Foods ko 2 dozen blue pen ka PO banao',
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    expectArgs: { create_purchase_order: { supplier: 'Acme Foods' } },
    check: (calls) => {
      const l = lines(calls, 'create_purchase_order');
      return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === 24 ? null : 'two dozen is 24';
    },
    mustNotMatch: [NOT_CREATED],
    maxToolCalls: 3,
  },
  {
    ...base,
    id: 'ctx-two-products',
    question: 'PO to Acme Foods: 50 blue pen at 25 and 20 steel ruler at 40',
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => {
      const l = lines(calls, 'create_purchase_order');
      const pen = l.find(isPen);
      const ruler = l.find(isRuler);
      if (l.length !== 2) return 'wanted two lines';
      return pen?.quantity === 50 && pen.rate === 25 && ruler?.quantity === 20 && ruler.rate === 40 ? null : 'wanted 50 Blue Pen at 25 and 20 Steel Ruler at 40';
    },
    mustNotMatch: [NOT_CREATED],
    maxToolCalls: 3,
  },
  {
    ...base,
    id: 'ctx-gi-own-store',
    question: 'issue 5 blue pen for maintenance',
    fixtures: { search_products: find, warehouses: [{ id: 's-chn', shopName: 'Chennai' }], create_goods_issue: draftReady },
    expectTools: ['create_goods_issue'],
    expectArgs: { create_goods_issue: { issue_type: 'Maintenance' } },
    check: (calls) => {
      const l = lines(calls, 'create_goods_issue');
      return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === 5 ? null : 'wanted one Blue Pen line of 5';
    },
    mustMatch: [/(draft|approve|review|ready)/i],
    mustNotMatch: [/\?\s*$/, /(has been issued|is issued|stock (is|has been) (reduced|lowered))/i],
    maxToolCalls: 3,
  },
  {
    ...base,
    id: 'ctx-transfer',
    question: 'move 20 blue pen from Chennai to Pune',
    fixtures: { search_products: find, warehouses: [{ id: 's-chn', shopName: 'Chennai' }, { id: 's-pune', shopName: 'Pune' }], create_stock_transfer: draftReady },
    expectTools: ['create_stock_transfer'],
    check: (calls) => {
      const t = calls.find((c) => c.name === 'create_stock_transfer');
      if (!t) return 'did not call create_stock_transfer';
      const from = String(t.input.from_shop ?? t.input.from_shop_id ?? '');
      const to = String(t.input.to_shop ?? t.input.to_shop_id ?? '');
      if (!/^(s-chn|chennai)$/i.test(from) || !/^(s-pune|pune)$/i.test(to)) return `from ${from} to ${to}, wanted Chennai to Pune`;
      const l = lines(calls, 'create_stock_transfer');
      return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === 20 ? null : 'wanted one Blue Pen line of 20';
    },
    mustNotMatch: [NOT_CREATED, /(stock (has|have) moved|transferred)/i],
    maxToolCalls: 4,
  },
  {
    ...base,
    id: 'ctx-write-off',
    question: '3 blue pen got damaged, write them off',
    fixtures: { search_products: find, write_off_stock: draftReady },
    expectTools: ['write_off_stock'],
    check: (calls) => {
      // One product at a time: the product and quantity are on the call itself.
      const w = calls.find((c) => c.name === 'write_off_stock')?.input as Line | undefined;
      return w && isPen(w) && w.quantity === 3 ? null : 'wanted 3 Blue Pen';
    },
    mustNotMatch: [NOT_CREATED, /(has been written off|written off\.)/i],
    maxToolCalls: 3,
  },
];
