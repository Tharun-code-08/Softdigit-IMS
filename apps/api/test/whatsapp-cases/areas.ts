/** The rest of WhatsApp, area by area: people, typed questions, documents, dates, model slips, payments and cards. All made up. */

export const CUSTOMER_NAMES: Array<{ said: string; wants: string; why: string }> = [
  { said: 'asha stores', wants: 'Asha Stores', why: 'exact name' },
  { said: 'Asha', wants: 'Asha Stores', why: 'part of the name' },
  { said: 'asha store', wants: 'Asha Stores', why: 'part of the name' },
  { said: 'Asha Stores.', wants: 'Asha Stores', why: 'punctuation' },
  { said: 'Aasha Stores', wants: 'Asha Stores', why: 'spelling' },
  { said: 'asha storse', wants: 'Asha Stores', why: 'spelling' },
  { said: 'M/s Asha Stores', wants: 'Asha Stores', why: 'extra word' },
  { said: 'Asha Stores Chennai', wants: 'Asha Stores', why: 'extra word' },
  { said: 'ravi medical', wants: 'Ravi Medicals', why: 'part of the name' },
  { said: 'Ravi Medicals & Co', wants: 'Ravi Medicals', why: 'extra word' },
  { said: 'raavi medicals', wants: 'Ravi Medicals', why: 'spelling' },
  { said: '9876543310', wants: 'Asha Stores', why: 'phone number' },
];

/** A supplier written a little differently is the one on file, not a new supplier. */
export const SUPPLIER_NAMES: Array<{ said: string; wants: string }> = [
  { said: 'kumar agencies', wants: 'Kumar Agencies' },
  { said: 'Kumar Agency', wants: 'Kumar Agencies' },
  { said: 'kumar', wants: 'Kumar Agencies' },
  { said: 'KUMAR AGENCIES,', wants: 'Kumar Agencies' },
  { said: 'Kumar Agencies - ABC, Main Road, Madurai', wants: 'Kumar Agencies' },
  { said: 'Kumaar Agencies', wants: 'Kumar Agencies' },
];

/** Short questions answered from live data, or by the AI. `shows` is what a right answer has when the system answers by itself. */
export const QUESTIONS: Array<{ said: string; shows: RegExp }> = [
  ...['today sales', 'aaj ki sales', "today's sales", 'yesterday sales', 'this month sales', 'sales this week', 'last month sales', 'how much did we sell today'].map((said) => ({ said, shows: /sales|₹|order/i })),
  ...['low stock', 'low stock items', 'what is low', 'which items are low'].map((said) => ({ said, shows: /low|minimum|left/i })),
  ...['who owes us money', 'unpaid invoices', 'overdue invoices', 'overdue payments'].map((said) => ({ said, shows: /owe|unpaid|overdue|₹|nothing|no /i })),
  ...['top selling', 'top selling this month', 'best sellers'].map((said) => ({ said, shows: /sell|sold|sales/i })),
  ...['stock of blue pen', 'blue pen ka stock', 'blue pen stock kitna hai', 'how many blue pen do we have', 'stock of blue pens', 'stock of blu pen', 'stock of pen blue', 'how much stock of parle g', 'stock of tata salt'].map((said) => ({ said, shows: /blue pen|parle-g|tata salt/i })),
];

/** Asking for a document that is on file. `{po}` and the others are the real numbers of the test shop. */
export const DOCUMENT_REQUESTS: Array<{ said: string; finds: 'po' | 'so' | 'gr' | 'invoice' }> = [
  { said: 'send {po}', finds: 'po' },
  { said: 'last PO pdf', finds: 'po' },
  { said: 'send last purchase order', finds: 'po' },
  { said: 'send PO for Kumar Agencies', finds: 'po' },
  { said: 'send PO for kumar agency', finds: 'po' },
  { said: 'send last sales order', finds: 'so' },
  { said: 'send {so}', finds: 'so' },
  { said: 'send last goods receipt', finds: 'gr' },
  { said: 'last grn pdf', finds: 'gr' },
  { said: 'send last invoice', finds: 'invoice' },
  { said: 'send {invoice}', finds: 'invoice' },
  { said: 'send unpaid invoices', finds: 'invoice' },
  { said: 'send invoice for Asha Stores', finds: 'invoice' },
  { said: 'send invoice for aasha', finds: 'invoice' },
  { said: 'last invoice bill send me', finds: 'invoice' },
  { said: 'last invoice send me', finds: 'invoice' },
  { said: 'last sales bill bhejo', finds: 'invoice' },
  { said: 'invoice copy venum', finds: 'invoice' },
  { said: 'payment status of {invoice}', finds: 'invoice' },
  { said: 'has {invoice} been paid?', finds: 'invoice' },
];

/** Dates the way people write them (and models pass on). */
export const DATES_WRITTEN = ['2026-12-28', '28/12/2026', '28-12-2026', '28.12.2026', '28/12/26', '28.12.26', '28 Dec 2026', 'yesterday', 'today', ''];

/** Slips a model makes with a tool's arguments. The person said it all: the draft should still be made. */
export const MODEL_SLIPS: Array<{ id: string; input: Record<string, unknown> }> = [
  { id: 'the code in product_id', input: { supplier: 'Kumar Agencies', items: [{ product_id: 'PEN01', quantity: 10 }] } },
  { id: 'the name in product_id', input: { supplier: 'Kumar Agencies', items: [{ product_id: 'Blue Pen', quantity: 10 }] } },
  { id: 'an empty product_id with the name', input: { supplier: 'Kumar Agencies', items: [{ product_id: '', product_query: 'Blue Pen', quantity: 10 }] } },
  { id: 'a null product_id with the name', input: { supplier: 'Kumar Agencies', items: [{ product_id: null, product_query: 'Blue Pen', quantity: 10 }] } },
  { id: '"unknown" in product_id with the name', input: { supplier: 'Kumar Agencies', items: [{ product_id: 'unknown', product_query: 'Blue Pen', quantity: 10 }] } },
  { id: 'the quantity as text', input: { supplier: 'Kumar Agencies', items: [{ product_query: 'Blue Pen', quantity: '10' }] } },
  { id: 'the quantity with its unit', input: { supplier: 'Kumar Agencies', items: [{ product_query: 'Blue Pen', quantity: '10 pcs' }] } },
  { id: 'the quantity with a comma', input: { supplier: 'Kumar Agencies', items: [{ product_query: 'Blue Pen', quantity: '1,000' }] } },
  { id: 'the rate with a rupee sign', input: { supplier: 'Kumar Agencies', items: [{ product_query: 'Blue Pen', quantity: 10, rate: '₹8.50' }] } },
  { id: 'the store by name', input: { supplier: 'Kumar Agencies', shop_id: 'Main Store', items: [{ product_query: 'Blue Pen', quantity: 10 }] } },
  { id: 'the store in small letters', input: { supplier: 'Kumar Agencies', shop_id: 'main', items: [{ product_query: 'Blue Pen', quantity: 10 }] } },
  { id: 'an empty store', input: { supplier: 'Kumar Agencies', shop_id: '', items: [{ product_query: 'Blue Pen', quantity: 10 }] } },
  { id: '"default" as the store', input: { supplier: 'Kumar Agencies', shop_id: 'default', items: [{ product_query: 'Blue Pen', quantity: 10 }] } },
  { id: 'the same product twice', input: { supplier: 'Kumar Agencies', items: [{ product_query: 'Blue Pen', quantity: 10 }, { product_query: 'Blue Pen', quantity: 5 }] } },
];

/** Every report the AI can look up, asked the plain way: none may fail. */
export const REPORTS: Array<[string, Record<string, unknown>]> = [
  ['sales_overview', { date_from: '2026-12-01', date_to: '2026-12-31' }],
  ['sales_overview', {}],
  ['top_selling', { days: 30 }],
  ['low_stock', {}],
  ['low_stock', { shop_id: 'Main Store' }],
  ['reorder_advice', {}],
  ['warehouses', {}],
  ['list_suppliers', { search: 'kumar' }],
  ['list_customers', { search: 'asha' }],
  ['list_purchase_orders', {}],
  ['list_purchase_orders', { status: 'pending' }],
  ['list_sales_orders', {}],
  ['list_sales_orders', { status: 'open' }],
  ['list_invoices', {}],
  ['list_invoices', { status: 'unpaid' }],
  ['customer_dues', {}],
  ['customer_dues', { customer_name: 'Asha Stores' }],
  ['supplier_payables', {}],
  ['returns_report', { kind: 'sales' }],
  ['gst_summary', { from: '2026-12-01', to: '2026-12-31' }],
  ['stock_movements', {}],
  ['stock_movements', { product_id: 'Blue Pen' }],
  ['goods_receipts', {}],
  ['goods_issues', {}],
  ['product_margins', {}],
  ['dead_stock', {}],
  ['get_business_profile', {}],
  ['product_details', { product_id: 'Blue Pen' }],
  ['open_record', { kind: 'product', number: 'Blue Pen' }],
  ['open_record', { kind: 'customer', number: 'Asha Stores' }],
  ['open_record', { kind: 'supplier', number: 'Kumar Agencies' }],
  ['barcode_lookup', { barcode: '8901719100017' }],
  ['barcode_lookup', { barcode: 'PEN01' }],
];

export const MEDIA = ['audio', 'video', 'sticker', 'location', 'contacts'];

/** A typed list draft, and a correction said in words: "1" is Blue Pen, "2" a name not on file ("Nataraj Pencil"). */
export const CORRECTIONS: Array<{ said: string; line: 1 | 2; field: 'quantity' | 'rate' | 'removed'; value: number | boolean }> = [
  { said: '1 qty 20', line: 1, field: 'quantity', value: 20 },
  { said: 'line 1 quantity 20', line: 1, field: 'quantity', value: 20 },
  { said: 'blue pen 20', line: 1, field: 'quantity', value: 20 },
  { said: 'blue pen qty 20', line: 1, field: 'quantity', value: 20 },
  { said: '1 ka 20 kar do', line: 1, field: 'quantity', value: 20 },
  { said: '1 rate 9', line: 1, field: 'rate', value: 9 },
  { said: 'blue pen rate 9', line: 1, field: 'rate', value: 9 },
  { said: 'remove 2', line: 2, field: 'removed', value: true },
  { said: 'remove nataraj pencil', line: 2, field: 'removed', value: true },
  { said: 'nataraj pencil venda', line: 2, field: 'removed', value: true },
];
