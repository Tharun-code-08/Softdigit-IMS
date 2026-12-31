/**
 * What shopkeepers really send on WhatsApp, with the outcome the person should get. All data is made up.
 *
 * The cases say what the person needs, never how the code does it, so they stay true whichever way a problem is solved.
 * `whatsapp-real-messages.e2e-spec.ts` runs them through the real tools, the real bill checks and a real database.
 */

export type ShopProduct = { code: string; name: string; uom: string; category: string; buy: number; sell: number; barcode?: string; store?: 'second'; inactive?: true };

const p = (code: string, name: string, category: string, buy: number, sell: number, extra: Partial<ShopProduct> = {}): ShopProduct => ({ code, name, uom: 'pcs', category, buy, sell, ...extra });

export const PRODUCTS: ShopProduct[] = [
  p('PEN01', 'Blue Pen', 'Stationery', 8, 10),
  p('PEN02', 'Black Pen', 'Stationery', 8, 10),
  p('RUL01', 'Steel Ruler', 'Stationery', 20, 30),
  p('NBK20', 'Classmate Notebook 200 Pages', 'Stationery', 45, 60),
  p('PLG80', 'Parle-G Biscuit 80g', 'Grocery', 8, 10, { barcode: '8901719100017' }),
  p('MAG70', 'Maggi Noodles 70g', 'Grocery', 12, 14),
  p('AAT05', 'Aashirvaad Atta 5kg', 'Grocery', 240, 270),
  p('AAT10', 'Aashirvaad Atta 10kg', 'Grocery', 460, 520),
  p('SLT01', 'Tata Salt 1kg', 'Grocery', 22, 28),
  p('OIL01', 'Fortune Sunflower Oil 1L', 'Grocery', 130, 150),
  p('TEA25', 'Red Label Tea 250g', 'Grocery', 120, 140),
  p('BUT50', 'Amul Butter 500g', 'Dairy', 250, 275),
  p('SRF01', 'Surf Excel 1kg', 'Household', 180, 210),
  p('COL10', 'Colgate Toothpaste 100g', 'Household', 55, 65),
  p('HWS25', 'Rose & Lily Hand Wash 250ml', 'Household', 70, 90),
  p('BRK25', 'Brake Oil 250 ml', 'Auto', 90, 120),
  p('BUL09', 'LED Bulb 9W', 'Electrical', 60, 90),
  p('BUL12', 'LED Bulb 12W', 'Electrical', 80, 120),
  p('CHR01', 'Plastic Chair', 'Furniture', 350, 450),
  ...['Rose', 'Jasmine', 'Lemon', 'Sandal', 'Neem', 'Aloe', 'Lavender'].map((kind, i) => p(`LUX0${i + 1}`, `Lux Soap ${kind} 100g`, 'Household', 30, 38)),
  p('UMB01', 'Black Umbrella', 'General', 180, 250, { store: 'second' }),
  p('CND01', 'Old Stock Candle', 'General', 5, 10, { inactive: true }),
];

export const SUPPLIERS = ['Kumar Agencies', 'Sri Balaji Traders', 'Sri Balaji Trading Co'];
export const CUSTOMERS = ['Asha Stores', 'Ravi Medicals'];

/** One product, written the way people write it. `why` groups the results. */
export type NameCase = { said: string; wants: string; why: string };
const as = (why: string, wants: string, ...said: string[]): NameCase[] => said.map((s) => ({ said: s, wants, why }));

export const NAMES: NameCase[] = [
  ...as('exact name', 'PEN01', 'Blue Pen', 'blue pen', 'BLUE PEN'),
  ...as('code', 'PEN01', 'PEN01', 'pen01'),
  ...as('code with a space or hyphen', 'PEN01', 'PEN 01', 'PEN-01'),
  ...as('code and name together', 'PEN01', 'PEN01 Blue Pen', 'Blue Pen (PEN01)'),
  ...as('barcode', 'PLG80', '8901719100017'),
  ...as('part of the name', 'RUL01', 'ruler'),
  ...as('part of the name', 'CHR01', 'chair'),
  ...as('part of the name', 'MAG70', 'maggi'),
  ...as('plural', 'PEN01', 'blue pens'),
  ...as('plural', 'CHR01', 'plastic chairs'),
  ...as('plural', 'NBK20', 'classmate notebooks'),
  ...as('word order', 'PEN01', 'pen blue'),
  ...as('word order', 'TEA25', 'tea red label'),
  ...as('hyphen or spacing', 'PLG80', 'Parle G', 'parleg biscuit'),
  ...as('hyphen or spacing', 'SLT01', 'tata salt 1 kg'),
  ...as('hyphen or spacing', 'BRK25', 'brake oil 250ml'),
  ...as('hyphen or spacing', 'BUL09', 'led bulb 9 w'),
  ...as('hyphen or spacing', 'RUL01', 'steel  ruler', 'steel ruler.'),
  ...as('and instead of &', 'HWS25', 'rose and lily hand wash'),
  ...as('words left out', 'AAT05', 'aashirvaad 5kg'),
  ...as('words left out', 'NBK20', 'classmate 200 pages'),
  ...as('words left out', 'OIL01', 'fortune oil'),
  ...as('extra word', 'SLT01', 'tata salt packet'),
  ...as('extra word', 'SRF01', 'surf excel powder'),
  ...as('spelling', 'PEN01', 'blu pen'),
  ...as('spelling', 'RUL01', 'stel ruler'),
  ...as('spelling', 'COL10', 'colget toothpaste'),
  ...as('spelling', 'MAG70', 'magi noodles'),
  ...as('spelling', 'SRF01', 'surf exel'),
  ...as('spelling', 'TEA25', 'red lable tea'),
  ...as('spelling', 'AAT05', 'ashirvad atta 5kg'),
  ...as('spelling', 'PLG80', 'parle ji biscuit'),
];

/** More than one product fits: the person must be shown them, and none may be picked for them. */
export const AMBIGUOUS: Array<{ said: string; fits: string[] }> = [
  { said: 'pen', fits: ['PEN01', 'PEN02'] },
  { said: 'led bulb', fits: ['BUL09', 'BUL12'] },
  { said: 'aashirvaad atta', fits: ['AAT05', 'AAT10'] },
  { said: 'lux soap', fits: ['LUX01', 'LUX02', 'LUX03', 'LUX04', 'LUX05', 'LUX06', 'LUX07'] },
];

/** Close to a product but not it (another size or colour): it must never go on a document by itself. */
export const NOT_THE_SAME: Array<{ said: string; never: string[] }> = [
  { said: 'brake oil 100 ml', never: ['BRK25'] },
  { said: 'tata salt 500g', never: ['SLT01'] },
  { said: 'led bulb 15w', never: ['BUL09', 'BUL12'] },
  { said: 'red pen', never: ['PEN01', 'PEN02'] },
  { said: 'amul butter 100g', never: ['BUT50'] },
  { said: 'parle-g biscuit 250g', never: ['PLG80'] },
  { said: 'old stock candle', never: ['CND01'] },
];

/** Goods the shop does not have yet. */
export const NEW_GOODS = ['Nataraj Pencil', 'Haldiram Bhujia 200g', 'Dettol Soap 75g'];

/** A tool called without something, or with something wrong: the reason has to reach the AI, or it cannot ask. */
export type RefusalCase = { id: string; tool: string; input: Record<string, unknown>; tells: RegExp };
const pen = { product_query: 'Blue Pen', quantity: 10 };
export const REFUSALS: RefusalCase[] = [
  { id: 'order without a supplier', tool: 'create_purchase_order', input: { items: [pen] }, tells: /supplier/i },
  { id: 'order with a placeholder supplier', tool: 'create_purchase_order', input: { supplier: 'To be specified', items: [pen] }, tells: /supplier/i },
  { id: 'order without products', tool: 'create_purchase_order', input: { supplier: 'Kumar Agencies', items: [] }, tells: /item|product/i },
  { id: 'order without a quantity', tool: 'create_purchase_order', input: { supplier: 'Kumar Agencies', items: [{ product_query: 'Blue Pen' }] }, tells: /quantity|how many/i },
  { id: 'order dated tomorrow', tool: 'create_purchase_order', input: { supplier: 'Kumar Agencies', po_date: '2099-01-01', items: [pen] }, tells: /future|date/i },
  { id: 'order for a store that is not there', tool: 'create_purchase_order', input: { supplier: 'Kumar Agencies', shop_id: 'Mumbai', items: [pen] }, tells: /Mumbai|Second Store/ },
  { id: 'sale without a customer', tool: 'create_sales_order', input: { items: [pen] }, tells: /customer/i },
  { id: 'sale to an unknown customer', tool: 'create_sales_order', input: { customer_query: 'Nobody Mart', items: [pen] }, tells: /customer/i },
  { id: 'sale to a misspelt customer', tool: 'create_sales_order', input: { customer_query: 'Aasha Stores', items: [pen] }, tells: /Asha Stores/ },
  { id: 'sale without products', tool: 'create_sales_order', input: { customer_query: 'Asha Stores', items: [] }, tells: /item|product/i },
  { id: 'sale without a quantity', tool: 'create_sales_order', input: { customer_query: 'Asha Stores', items: [{ product_query: 'Blue Pen' }] }, tells: /quantity|how many/i },
  { id: 'receipt without a supplier', tool: 'create_goods_receipt', input: { items: [pen] }, tells: /supplier/i },
  { id: 'receipt without products', tool: 'create_goods_receipt', input: { supplier_name: 'Kumar Agencies', items: [] }, tells: /item|product/i },
  { id: 'receipt with an expiry that is no date', tool: 'create_goods_receipt', input: { supplier_name: 'Kumar Agencies', items: [{ ...pen, expiry_date: 'next year' }] }, tells: /expiry|YYYY/i },
  { id: 'issue without a quantity', tool: 'create_goods_issue', input: { issue_type: 'Production', items: [{ product_query: 'Blue Pen' }] }, tells: /quantity|how many/i },
  { id: 'issue of an unknown type', tool: 'create_goods_issue', input: { issue_type: 'Office use', items: [pen] }, tells: /issue_type|Production|Others/i },
  { id: 'issue without products', tool: 'create_goods_issue', input: { issue_type: 'Production', items: [] }, tells: /item|product/i },
  { id: 'write-off without a reason', tool: 'write_off_stock', input: { ...pen }, tells: /reason/i },
  { id: 'write-off without a quantity', tool: 'write_off_stock', input: { product_query: 'Blue Pen', reason: 'damaged' }, tells: /quantity|how many/i },
  { id: 'write-off without a product', tool: 'write_off_stock', input: { quantity: 2, reason: 'damaged' }, tells: /product/i },
  { id: 'transfer without products', tool: 'create_stock_transfer', input: { from_shop: 'Main Store', to_shop: 'Second Store', items: [] }, tells: /item|product/i },
  { id: 'transfer without a destination', tool: 'create_stock_transfer', input: { from_shop: 'Main Store', items: [pen] }, tells: /destination|warehouse|which/i },
  { id: 'product without a name', tool: 'create_product', input: { selling_price: 10 }, tells: /name/i },
  { id: 'product with a wrong HSN', tool: 'create_product', input: { description: 'Camel Glue', selling_price: 20, hsn_code: '12' }, tells: /HSN/i },
  { id: 'product with a wrong GST rate', tool: 'create_product', input: { description: 'Camel Glue', selling_price: 20, gst_rate: 7 }, tells: /gst/i },
  { id: 'product with a spaced code', tool: 'create_product', input: { description: 'Camel Glue', selling_price: 20, product_code: 'GLU 01/A' }, tells: /code/i },
  { id: 'product for a store that is not there', tool: 'create_product', input: { description: 'Camel Glue', selling_price: 20, shop_id: 'Mumbai' }, tells: /Mumbai|Second Store|warehouse/i },
  { id: 'product change with nothing to change', tool: 'update_product', input: { product_query: 'Blue Pen' }, tells: /change|field|update/i },
  { id: 'product change without a product', tool: 'update_product', input: { selling_price: 12 }, tells: /product/i },
  { id: 'supplier without a name', tool: 'create_supplier', input: { phone: '9876543210' }, tells: /name/i },
  { id: 'customer without a name', tool: 'create_customer', input: { phone: '9876543210' }, tells: /name/i },
  { id: 'invoice without items', tool: 'create_invoice', input: { customer_query: 'Asha Stores' }, tells: /items|what was sold/i },
  { id: 'invoice with only a total', tool: 'create_invoice', input: { customer_query: 'Asha Stores', total_value: 500, remarks: '20 blue pen' }, tells: /items|what was sold/i },
  { id: 'invoice without a customer', tool: 'create_invoice', input: { items: [{ product_query: 'Blue Pen', quantity: 1 }] }, tells: /customer|sales order/i },
];

/** Sent while a purchase order draft waits. `decides` is what the message must do to it; `answers` must reach the AI or a report. */
export const WHILE_WAITING: Array<{ said: string; expect: 'approves' | 'cancels' | 'answers' }> = [
  ...['approve', 'Approve.', 'yes', 'ok', 'confirm', '👍', 'ok approve', 'yes please', 'haan', 'haan kar do', 'theek hai', 'sari', 'ok da', 'done'].map((said) => ({ said, expect: 'approves' as const })),
  ...['cancel', 'no', 'cancel it', "don't want", 'nahi chahiye', 'vendam', 'delete this'].map((said) => ({ said, expect: 'cancels' as const })),
  ...['80 kar do', 'quantity 80', '80 pieces', 'only 5', '10 illa 20', 'steel ruler 5 bhi', 'also 5 steel ruler', 'supplier Sri Balaji', 'Sri Balaji Traders se'].map((said) => ({ said, expect: 'answers' as const })),
  ...['blue pen stock?', 'pen kitna hai', 'aaj ki sales', 'today sales', 'who owes us money', 'what is the rate of blue pen', 'low stock'].map((said) => ({ said, expect: 'answers' as const })),
];

export type BillLine = { name: string; code?: string; quantity: number; rate: number; taxRate?: number | null; expiry?: string | null };
export type BillCase = { id: string; why: string; supplier?: string | null; invoiceNumber?: string | null; lines: BillLine[]; grandTotal?: number | null; off?: number; ends: 'chat' };

const EXPIRY = '2028-12-31';
const known = (name: string, quantity: number, rate: number, extra: Partial<BillLine> = {}): BillLine => ({ name, quantity, rate, taxRate: 0, expiry: EXPIRY, ...extra });
const bill = (id: string, why: string, lines: BillLine[], extra: Partial<BillCase> = {}): BillCase => ({ id, why, lines, ends: 'chat', ...extra });

/** Photos of supplier bills, already read correctly. Every one is an ordinary bill, so every one should be finished in the chat. */
export const BILLS: BillCase[] = [
  bill('all products known, expiry on every line', 'plain', [known('Blue Pen', 10, 8), known('Tata Salt 1kg', 5, 22)]),
  bill('new supplier', 'plain', [known('Blue Pen', 10, 8)], { supplier: 'Brand New Agencies' }),
  bill('product code on the bill', 'plain', [known('BP Blue 0.5', 10, 8, { code: 'PEN01' })]),
  bill('pens and rulers, no expiry on the bill', 'no expiry', [known('Blue Pen', 10, 8, { expiry: null }), known('Steel Ruler', 5, 20, { expiry: null })]),
  bill('one chair, no expiry', 'no expiry', [known('Plastic Chair', 2, 350, { expiry: null })]),
  bill('groceries, no expiry printed', 'no expiry', [known('Tata Salt 1kg', 20, 22, { expiry: null })]),
  bill('one product the shop does not have', 'new product', [known('Blue Pen', 10, 8), known('Nataraj Pencil', 20, 4)]),
  bill('only new products', 'new product', [known('Haldiram Bhujia 200g', 12, 45), known('Dettol Soap 75g', 24, 32)]),
  bill('ten lines, one new', 'new product', [...PRODUCTS.slice(0, 9).map((x) => known(x.name, 5, x.buy)), known('Camlin Eraser', 40, 3)]),
  bill('plural on the bill', 'name differs', [known('Blue Pens', 10, 8)]),
  bill('short name on the bill', 'name differs', [known('Parle G 80g', 24, 8)]),
  bill('printed in capitals with a dash', 'name differs', [known('MAGGI-NOODLES 70 GM', 24, 12)]),
  bill('spelling on the bill', 'name differs', [known('Colget Toothpaste 100g', 12, 55)]),
  bill('word order on the bill', 'name differs', [known('Tea Red Label 250g', 10, 120)]),
  bill('barcode on the bill', 'barcode', [known('Biscuit 80', 24, 8, { code: '8901719100017' })]),
  bill('supplier name a little different', 'supplier', [known('Blue Pen', 10, 8)], { supplier: 'Kumar Agency' }),
  bill('supplier like two on record', 'supplier', [known('Blue Pen', 10, 8)], { supplier: 'Sri Balaji Trade' }),
  bill('no invoice number (a hand bill)', 'paper', [known('Blue Pen', 10, 8)], { invoiceNumber: null }),
  bill('supplier cannot be read', 'paper', [known('Blue Pen', 10, 8)], { supplier: null }),
  bill('total five rupees off (freight)', 'paper', [known('Blue Pen', 10, 8)], { off: 5 }),
];
