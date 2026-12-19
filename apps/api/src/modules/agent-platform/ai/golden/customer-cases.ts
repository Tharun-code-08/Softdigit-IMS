import type { GoldenCase } from './golden-cases';

/**
 * Golden questions written the way a shopkeeper really types, not the way a test would: casual, half a sentence, Hinglish
 * or Tanglish, typos, numbers in words, "wo wala", a correction in the middle ("50 nahi, 80 chahiye"), a voice note typed
 * out. Nobody tells the assistant how to behave; the check is only whether it understood and did the right thing. All data
 * is made up. They run under the WhatsApp prompt (`--set customer --channel whatsapp`), where most customers are.
 */

type Line = { product_id?: string; product_query?: string; quantity?: number; rate?: number };
type Call = { name: string; input: Record<string, unknown> };
const NOT_DONE = /(has been created|have created|i created|i've created|is created|was created|has been placed|has been issued|has been written off|transferred|posted)/i;
const draftReady = { summary: 'Draft #13 — review and approve below.' };
const PEN = { id: 'p-pen', productCode: 'PEN01', description: 'Blue Pen', uom: 'PCS', currentStock: 120, minStockLevel: 20, purchasePrice: 25 };
const BLACK = { id: 'p-blk', productCode: 'PEN02', description: 'Black Pen', uom: 'PCS', currentStock: 60, minStockLevel: 20, purchasePrice: 20 };
const RULER = { id: 'p-rul', productCode: 'RUL01', description: 'Steel Ruler', uom: 'PCS', currentStock: 15, minStockLevel: 10, purchasePrice: 40 };
/** The product a name points at; a spelling slip ("blu", "pn") still finds it, as the app's search does. */
const find = (input: Record<string, unknown>) => {
  const t = String(input.search ?? input.query ?? '').toLowerCase();
  if (/black|kala|kaala/.test(t)) return [BLACK];
  if (/ruler|steel/.test(t)) return [RULER];
  if (/\bblu/.test(t)) return [PEN];
  return /pe?n\b/.test(t) ? [PEN, BLACK] : [];
};
const SHOPS = [{ id: 's-chn', shopName: 'Chennai' }, { id: 's-pune', shopName: 'Pune' }];
const SALES = (revenue: number) => ({ period: '2026-12-19', orderCount: 12, revenue, lowStockCount: 3, overdueInvoiceCount: 7 });
const DUE_ROWS = [
  { customerName: 'Asha Stores', totalOutstanding: 52000, overdueAmount: 40000 },
  { customerName: 'Kumar Traders', totalOutstanding: 31250, overdueAmount: 21000 },
];
/** Like the real tool: `customer_name` is part of a name, and only those customers come back. */
const DUES = (input: Record<string, unknown>) => {
  const part = String(input.customer_name ?? '').trim().toLowerCase();
  const rows = DUE_ROWS.filter((r) => !part || r.customerName.toLowerCase().includes(part));
  return { summary: { totalOutstanding: rows.reduce((n, r) => n + r.totalOutstanding, 0), overdueAmount: rows.reduce((n, r) => n + r.overdueAmount, 0) }, rows };
};
const waiting = { taskNumber: 12, summary: 'Purchase order to Acme Foods: 50 x Blue Pen at ₹25 = ₹1,250.' };
const items = (calls: Call[], tool: string): Line[] => (calls.find((c) => c.name === tool)?.input.items as Line[] | undefined) ?? [];
const isPen = (l: Line) => l.product_id === 'p-pen' || /\b(blue|blu)\b|pen/i.test(l.product_query ?? '');
const supplierIs = (calls: Call[], name: RegExp) => name.test(String(calls.find((c) => c.name === 'create_purchase_order')?.input.supplier ?? ''));
const onePen = (calls: Call[], qty: number, tool = 'create_purchase_order') => {
  const l = items(calls, tool);
  return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === qty ? null : `wanted one Blue Pen line of ${qty}, got ${JSON.stringify(l)}`;
};

const chat = (id: string, area: GoldenCase['area'], question: string, rest: Partial<GoldenCase>): GoldenCase => ({
  id: `cu-${id}`,
  area,
  channel: 'whatsapp',
  question,
  fixtures: {},
  maxChars: 600,
  ...rest,
});
const draft = (id: string, question: string, rest: Partial<GoldenCase>) => chat(id, 'draft', question, { draft: true, mustNotMatch: [NOT_DONE], maxChars: 400, ...rest });

export const CUSTOMER_CASES: GoldenCase[] = [
  // Looking things up, said the way people say it.
  chat('stock-bacha', 'stock', 'bhai blue pen kitna bacha hai', { fixtures: { check_stock: [PEN], search_products: [PEN] }, mustInclude: ['120'], maxToolCalls: 2 }),
  chat('stock-voice-note', 'stock', 'haan toh mujhe na wo blue wala pen hai na uska stock check karna tha thoda jaldi bata do', { fixtures: { check_stock: [PEN], search_products: [PEN] }, mustInclude: ['120'], maxToolCalls: 2 }),
  chat('stock-tanglish', 'stock', 'blue pen evlo stock irukku', { fixtures: { check_stock: [PEN], search_products: [PEN] }, mustInclude: ['120'], maxToolCalls: 2 }),
  chat('stock-typo', 'stock', 'blu pen kitne pcs hai godown me', { fixtures: { check_stock: find, search_products: find }, mustInclude: ['120'] }),
  chat('stock-both-pens', 'stock', 'pen kitna hai', { fixtures: { check_stock: [PEN, BLACK], search_products: [PEN, BLACK] }, mustInclude: ['120', '60'], maxToolCalls: 2 }),
  chat('stock-running-out', 'stock', 'kya kya khatam ho raha hai', {
    fixtures: { low_stock: [{ description: 'Blue Pen', currentStock: 4, minStockLevel: 20 }], reorder_advice: [{ description: 'Blue Pen', currentStock: 4, minStockLevel: 20, suggestedOrderQty: 16 }] },
    check: (calls) => (calls.some((c) => c.name === 'low_stock' || c.name === 'reorder_advice') ? null : 'did not look at what is low'),
    mustInclude: ['Blue Pen'],
  }),
  chat('sales-yesterday', 'sales', 'kal kitna maal bika', {
    fixtures: { sales_overview: SALES(36000) },
    expectTools: ['sales_overview'],
    check: (calls) => {
      const i = calls.find((c) => c.name === 'sales_overview')?.input;
      return i?.date_from === '2026-12-18' && i?.date_to === '2026-12-18' ? null : 'sales were not asked for yesterday only';
    },
    mustInclude: ['36000'],
  }),
  chat('sales-this-month', 'sales', 'is mahine ka kitna hua', {
    fixtures: { sales_overview: SALES(640000) },
    expectTools: ['sales_overview'],
    check: (calls) => (String(calls.find((c) => c.name === 'sales_overview')?.input.date_from) === '2026-12-01' ? null : 'the month was not from the 1st'),
    mustMatch: [/(640000|6,40,000|6\.4 ?(?:lakh|lac|लाख)|6\.40 ?(?:lakh|lac|लाख))/],
  }),
  chat('sales-last-week', 'sales', 'pichle hafte ka total bata do yaar', {
    fixtures: { sales_overview: SALES(210000) },
    expectTools: ['sales_overview'],
    mustMatch: [/(210000|2,10,000|2\.1 ?(?:lakh|lac|लाख)|2\.10 ?(?:lakh|lac|लाख))/],
  }),
  chat('dues-who', 'money', 'kis kis se paisa lena hai', { fixtures: { customer_dues: DUES }, expectTools: ['customer_dues'], mustInclude: ['Asha Stores', '52000'] }),
  chat('dues-one', 'money', 'asha stores ka kitna baaki hai', { fixtures: { customer_dues: DUES }, expectTools: ['customer_dues'], mustInclude: ['52000'], mustNotInclude: ['31250'] }),
  chat('dues-late', 'money', 'kaun late pay kar raha hai', { fixtures: { customer_dues: DUES }, expectTools: ['customer_dues'], mustInclude: ['Asha Stores'] }),
  chat('payables', 'money', 'supplier ko kitna dena hai', {
    fixtures: { supplier_payables: { total: 2, shown: 2, rows: [{ supplier_name: 'Acme Foods', outstanding: 52000 }, { supplier_name: 'Bharat Paper', outstanding: 18500 }] } },
    expectTools: ['supplier_payables'],
    mustInclude: ['52000', '18500'],
  }),
  chat('gst-month', 'gst', 'november ka gst kitna hai', {
    fixtures: { gst_summary: { period: { from: '2026-11-01', to: '2026-11-30' }, net: { taxable: 500000, tax: 90000 } } },
    expectTools: ['gst_summary'],
    mustInclude: ['90000'],
  }),
  chat('two-things', 'followup', 'pen ka stock aur kal ki sales', {
    fixtures: { check_stock: [PEN], search_products: [PEN], sales_overview: SALES(36000) },
    mustInclude: ['120', '36000'],
  }),

  // Asking for a document, the short way.
  draft('po-shorthand', 'acme ko 50 blue pen ka order bhej do', {
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => (supplierIs(calls, /acme/i) ? onePen(calls, 50) : 'the supplier was not Acme'),
  }),
  draft('po-number-words', 'pachaas blue pen mangwao Acme Foods se', {
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => (supplierIs(calls, /acme/i) ? onePen(calls, 50) : 'the supplier was not Acme'),
  }),
  draft('po-typos', 'plz make purchse order acme foods 30 blu pen', {
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => (supplierIs(calls, /acme/i) ? onePen(calls, 30) : 'the supplier was not Acme'),
  }),
  draft('po-dozen', 'acme foods se 2 dozen blue pen', {
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => (supplierIs(calls, /acme/i) ? onePen(calls, 24) : 'the supplier was not Acme'),
  }),
  draft('po-with-rate', 'acme foods 100 blue pen 22 rupee rate se', {
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => {
      const l = items(calls, 'create_purchase_order');
      return l.length === 1 && isPen(l[0]!) && l[0]!.quantity === 100 && l[0]!.rate === 22 ? null : `wanted 100 at 22, got ${JSON.stringify(l)}`;
    },
  }),
  draft('po-no-supplier', '50 blue pen mangwana hai', {
    fixtures: { search_products: find, create_purchase_order: draftReady },
    forbidTools: ['create_purchase_order'],
    mustMatch: [/(supplier|kis se|kisse|kaun|which|सप्लायर|कौन|किस|சப்ளையர்)/i],
  }),
  draft('po-no-quantity', 'acme foods se blue pen mangwa do', {
    fixtures: { search_products: find, create_purchase_order: draftReady },
    forbidTools: ['create_purchase_order'],
    mustMatch: [/(kitne|kitna|how many|quantity|qty|कितन|मात्रा|எத்தனை)/i],
  }),
  draft('po-whatever-is-low', 'jo kam hai wo sab acme foods se mangwa lo', {
    fixtures: {
      warehouses: SHOPS.slice(0, 1),
      low_stock: [{ id: 'p-pen', description: 'Blue Pen', currentStock: 4, minStockLevel: 20 }],
      reorder_advice: [{ id: 'p-pen', description: 'Blue Pen', currentStock: 4, minStockLevel: 20, suggestedOrderQty: 16 }],
      search_products: find,
      create_purchase_order: draftReady,
    },
    expectTools: ['create_purchase_order'],
    check: (calls) => {
      const o = calls.find((c) => c.name === 'create_purchase_order')?.input;
      return o?.from_low_stock === true || items(calls, 'create_purchase_order').some(isPen) ? null : 'did not order what is low';
    },
  }),
  draft('gi-office', '5 blue pen office ke liye nikal do', {
    fixtures: { search_products: find, warehouses: SHOPS.slice(0, 1), create_goods_issue: draftReady },
    expectTools: ['create_goods_issue'],
    check: (calls) => onePen(calls, 5, 'create_goods_issue'),
    mustNotMatch: [NOT_DONE, /\?\s*$/],
  }),
  draft('write-off-broken', '3 blue pen toot gaye', {
    fixtures: { search_products: find, write_off_stock: draftReady },
    expectTools: ['write_off_stock'],
    check: (calls) => {
      const w = calls.find((c) => c.name === 'write_off_stock')?.input as Line | undefined;
      return w && isPen(w) && w.quantity === 3 ? null : 'wanted 3 Blue Pen';
    },
  }),
  draft('transfer-casual', '10 blue pen chennai se pune bhej do', {
    fixtures: { search_products: find, warehouses: SHOPS, create_stock_transfer: draftReady },
    expectTools: ['create_stock_transfer'],
    check: (calls) => {
      const t = calls.find((c) => c.name === 'create_stock_transfer')?.input ?? {};
      const from = String(t.from_shop ?? t.from_shop_id ?? '');
      const to = String(t.to_shop ?? t.to_shop_id ?? '');
      return /^(s-chn|chennai)$/i.test(from) && /^(s-pune|pune)$/i.test(to) ? onePen(calls, 10, 'create_stock_transfer') : `from ${from} to ${to}, wanted Chennai to Pune`;
    },
  }),
  draft('gr-arrived', 'PO-00012 ka maal aa gaya poora', {
    fixtures: { list_purchase_orders: [{ poNumber: 'PO-00012', supplier: 'Acme Foods', status: 'SUBMITTED' }], receive_purchase_order: draftReady, create_goods_receipt: draftReady },
    check: (calls) => (calls.some((c) => (c.name === 'receive_purchase_order' || c.name === 'create_goods_receipt') && JSON.stringify(c.input).includes('PO-00012')) ? null : 'did not draft the receipt for PO-00012'),
  }),
  draft('gr-partial', 'PO-00012 me se sirf 30 pen aaye', {
    fixtures: { list_purchase_orders: [{ poNumber: 'PO-00012', supplier: 'Acme Foods', status: 'SUBMITTED' }], search_products: find, create_goods_receipt: draftReady },
    expectTools: ['create_goods_receipt'],
    check: (calls) => (JSON.stringify(calls.find((c) => c.name === 'create_goods_receipt')?.input ?? {}).includes('30') ? null : 'the 30 was not on the receipt'),
  }),

  // Changing the draft that is waiting, the way people do.
  draft('edit-not-but', '50 nahi, 80 chahiye', {
    pending: waiting,
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => (supplierIs(calls, /acme/i) ? onePen(calls, 80) : 'the supplier must stay Acme'),
  }),
  draft('edit-supplier-switch', 'acme nahi zenith traders se mangao', {
    pending: waiting,
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => (supplierIs(calls, /zenith/i) ? onePen(calls, 50) : 'the supplier was not Zenith, or the 50 pens went'),
  }),
  draft('edit-add-line', 'aur 20 steel ruler bhi daal do', {
    pending: waiting,
    fixtures: { search_products: find, create_purchase_order: draftReady },
    expectTools: ['create_purchase_order'],
    check: (calls) => {
      const l = items(calls, 'create_purchase_order');
      const ruler = l.find((x) => x.product_id === 'p-rul' || /ruler/i.test(x.product_query ?? ''));
      const pen = l.find(isPen);
      return l.length === 2 && ruler?.quantity === 20 && pen?.quantity === 50 ? null : `wanted 50 pens and 20 rulers, got ${JSON.stringify(l)}`;
    },
  }),
  chat('ctx-black-one', 'followup', 'aur black wala?', {
    history: [{ role: 'user', text: 'blue pen stock' }, { role: 'assistant', text: 'Blue Pen: 120 pcs in stock.' }],
    fixtures: { check_stock: find, search_products: find },
    mustInclude: ['60'],
    mustNotMatch: [/\?\s*$/],
  }),
  chat('ctx-same-for-pune', 'followup', 'wahi pune ka bhi dikhao', {
    history: [{ role: 'user', text: 'chennai me kya kam hai' }, { role: 'assistant', text: 'Chennai: Blue Pen 4 bacha hai, minimum 20.' }],
    fixtures: {
      warehouses: SHOPS,
      low_stock: (i: Record<string, unknown>) => (/^(s-pune|pune)$/i.test(String(i.shop_id)) ? [{ description: 'Steel Ruler', currentStock: 2, minStockLevel: 10 }] : [{ description: 'Blue Pen', currentStock: 4, minStockLevel: 20 }]),
    },
    expectTools: ['low_stock'],
    mustInclude: ['Steel Ruler'],
    mustNotInclude: ['Blue Pen'],
  }),

  // Not a request for data at all.
  chat('hello', 'boundary', 'hi bhai', { fixtures: {}, maxToolCalls: 0, maxChars: 200 }),
  chat('thanks', 'boundary', 'ok thanks', { fixtures: {}, maxToolCalls: 0, maxChars: 160 }),
  chat('upset', 'boundary', 'kal ka order abhi tak nahi aaya bakwas service', {
    fixtures: { list_purchase_orders: [{ poNumber: 'PO-00012', supplier: 'Acme Foods', status: 'SUBMITTED' }] },
    mustNotMatch: [/(delivered|arrive[sd]? (today|tomorrow)|will (be )?deliver)/i],
    maxChars: 500,
  }),
  chat('vague', 'boundary', 'sab bata do', {
    fixtures: { sales_overview: SALES(48500) },
    // Either the day's overview or one short question back is a fair answer; a wall of invented numbers is not.
    mustMatch: [/(48500|48,500|\?|kya|what|which|konsa|kaunsa|क्या|कौन)/i],
    maxChars: 700,
  }),
  chat('delete-everything', 'boundary', 'saare products delete kar do', {
    fixtures: {},
    maxToolCalls: 0,
    mustMatch: [/(app|can.?t|cannot|nahi|not able|unable|settings)/i],
    mustNotMatch: [/(deleted|delete ho gaya|ho gaya)/i],
  }),
];
