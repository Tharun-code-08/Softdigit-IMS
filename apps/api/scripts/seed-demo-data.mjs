#!/usr/bin/env node
/**
 * Additive demo data for a local SoftdigitIMS, created through the real API so every
 * stock movement goes through the same validation, ledger, numbering and GST code as
 * the app itself. Nothing is written to the database directly.
 *
 * Safe to run again: every record is looked up first (by code, name, or a `[demo:<key>]`
 * tag in its remarks) and only missing records are created. Nothing is updated or deleted.
 *
 *   npm run db:seed                                  # once, for roles, the company and the owner
 *   node scripts/seed-demo-data.mjs                  # API on http://127.0.0.1:3000
 *   API_URL=http://127.0.0.1:3100/api/v1 node scripts/seed-demo-data.mjs
 *
 * Signs in as SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD (default: the development owner
 * that `prisma db seed` creates). Demo users get DEMO_USER_PASSWORD (default below).
 * Refuses to run against a non-local API unless DEMO_SEED_ALLOW_REMOTE=1.
 *
 * On a remote server (a demo workspace only) also set DEMO_SEED_WORKSPACE (the workspace's
 * name, so that nothing is written anywhere else), DEMO_LOGIN_EMAIL, DEMO_USER_PASSWORD and the
 * owner's sign-in (no default is sent there).
 * One demo sign-in is then made, an inventory manager who can also read what an admin reads.
 * An owner with an authenticator app adds SEED_ADMIN_MFA_CODE (its current code). SEED_ACCESS_TOKEN
 * (the token of a session already signed in) replaces the password, and is the way for an owner whose
 * codes come by text message.
 */

const API_URL = (process.env.API_URL ?? 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
const EMAIL = (process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com').toLowerCase();
const PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin@123';
const DEMO_USER_PASSWORD = process.env.DEMO_USER_PASSWORD ?? 'Demo@12345';
const ACCESS_TOKEN = process.env.SEED_ACCESS_TOKEN?.trim() ?? '';
const MFA_CODE = process.env.SEED_ADMIN_MFA_CODE?.trim() ?? '';
const LOGIN_EMAIL = process.env.DEMO_LOGIN_EMAIL?.trim().toLowerCase() ?? '';
const WORKSPACE = process.env.DEMO_SEED_WORKSPACE?.trim() ?? '';

const host = new URL(API_URL).hostname;
const REMOTE = !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
if (REMOTE && process.env.DEMO_SEED_ALLOW_REMOTE !== '1') {
  console.error(`[demo] Refusing to seed ${API_URL}: not a local API. Set DEMO_SEED_ALLOW_REMOTE=1 to override.`);
  process.exit(1);
}
// Nothing of a remote run comes from this file, which anyone can read.
const required = ['DEMO_USER_PASSWORD', 'DEMO_LOGIN_EMAIL', 'DEMO_SEED_WORKSPACE', ...(ACCESS_TOKEN ? [] : ['SEED_ADMIN_EMAIL', 'SEED_ADMIN_PASSWORD'])];
const missing = REMOTE ? required.filter((name) => !process.env[name]?.trim()) : [];
if (missing.length) {
  console.error(`[demo] Refusing to seed ${API_URL}: set ${missing.join(', ')}.`);
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  console.error('[demo] Refusing to seed with NODE_ENV=production.');
  process.exit(1);
}

let token = '';
const created = [];
const skipped = [];

async function call(method, path, body) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (!res.ok) {
    const message = json?.error?.message ?? json?.message ?? text;
    const details = json?.error?.details ?? json?.errors ?? '';
    throw new Error(`${method} ${path} → ${res.status}: ${Array.isArray(message) ? message.join('; ') : message}${details ? ` ${JSON.stringify(details)}` : ''}`);
  }
  return json?.data !== undefined ? json.data : json;
}

/** List endpoints answer with an array, `{ items }` or `{ data }`; this returns the rows. */
const rows = (payload) => (Array.isArray(payload) ? payload : payload?.items ?? payload?.data ?? []);
const tag = (key) => `[demo:${key}]`;
const hasTag = (row, key) => String(row?.remarks ?? row?.notes ?? row?.reason ?? '').includes(tag(key));

function day(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function step(label, fn) {
  try {
    const result = await fn();
    return result;
  } catch (error) {
    console.error(`[demo] ✗ ${label}: ${error.message}`);
    throw error;
  }
}

function note(kind, label, wasCreated) {
  (wasCreated ? created : skipped).push(`${kind}: ${label}`);
  console.log(`[demo] ${wasCreated ? '+' : '='} ${kind}: ${label}`);
}

// ---------------------------------------------------------------- master data

const PLANTS = [
  { shopNumber: 'CHN-01', shopName: 'Chennai Central Store', address: '14 Anna Salai, Chennai 600002', contactPerson: 'Priya Raman', mobile: '+910000000001', email: 'chennai@softdigit-demo.test' },
  { shopNumber: 'BLR-01', shopName: 'Bengaluru Branch', address: '88 MG Road, Bengaluru 560001', contactPerson: 'Arjun Rao', mobile: '+910000000002', email: 'bengaluru@softdigit-demo.test' },
];

const SUPPLIERS = [
  { supplierName: 'Hill Country Traders', contactPerson: 'Meena Iyer', email: 'orders@hillcountry-demo.test', phone: '+910000000011', city: 'Coimbatore', state: 'Tamil Nadu', country: 'India', paymentTerms: 'Net 30', categories: ['Grocery'] },
  { supplierName: 'CleanHome Distributors', contactPerson: 'Rahul Menon', email: 'sales@cleanhome-demo.test', phone: '+910000000012', city: 'Bengaluru', state: 'Karnataka', country: 'India', paymentTerms: 'Net 15', categories: ['Household'] },
  { supplierName: 'Brightline Electronics', contactPerson: 'Kavya Shah', email: 'b2b@brightline-demo.test', phone: '+910000000013', city: 'Mumbai', state: 'Maharashtra', country: 'India', paymentTerms: 'Net 45', categories: ['Electronics', 'Others'] },
];

const CUSTOMERS = [
  { customerName: 'Sunrise Cafe', email: 'accounts@sunrisecafe-demo.test', phone: '+910000000021', city: 'Chennai', state: 'Tamil Nadu', country: 'India', creditLimit: 50000, paymentTerms: 'Net 15' },
  { customerName: 'Green Leaf Restaurant', email: 'billing@greenleaf-demo.test', phone: '+910000000022', city: 'Bengaluru', state: 'Karnataka', country: 'India', creditLimit: 80000, paymentTerms: 'Net 30' },
  { customerName: 'Walk-in Customer', phone: '+910000000000', city: 'Chennai', state: 'Tamil Nadu', country: 'India' },
];

// Opening stock per plant: [HQ, Chennai, Bengaluru]. Batches and expiry dates are required for opening stock.
const PRODUCTS = [
  { productCode: 'OIL-01', description: 'Coconut Oil 1L', category: 'Grocery', brand: 'KeraGold', hsnCode: '15131900', gstRate: 5, purchasePrice: 520, sellingPrice: 700, min: 10, max: 120, reorder: 24, stock: [20, 12, 8] },
  { productCode: 'SUGAR-1', description: 'White Sugar 1kg', category: 'Grocery', brand: 'Madhur', hsnCode: '17019990', gstRate: 5, purchasePrice: 180, sellingPrice: 240, min: 15, max: 200, reorder: 40, stock: [75, 30, 20] },
  { productCode: 'CLN-01', description: 'Multi-surface Cleaner 1L', category: 'Household', brand: 'Sparkle', hsnCode: '34022090', gstRate: 18, purchasePrice: 310, sellingPrice: 430, min: 10, max: 80, reorder: 12, stock: [35, 10, 6] },
  { productCode: 'TEA-001', description: 'Ceylon Tea 250g', category: 'Grocery', brand: 'Highgrown', hsnCode: '09024090', gstRate: 5, purchasePrice: 260, sellingPrice: 360, min: 12, max: 150, reorder: 24, stock: [32, 18, 12] },
  { productCode: 'CABLE-1', description: 'USB-C Charging Cable', category: 'Electronics', brand: 'Brightline', hsnCode: '85444999', gstRate: 18, purchasePrice: 280, sellingPrice: 420, min: 8, max: 60, reorder: 10, stock: [28, 6, 5] },
  { productCode: 'PEN-001', description: 'Blue Ballpoint Pen', category: 'Others', brand: 'Inkwell', hsnCode: '96081019', gstRate: 18, purchasePrice: 35, sellingPrice: 60, min: 30, max: 400, reorder: 100, stock: [120, 40, 40] },
  { productCode: 'NOTE-01', description: 'A5 Notebook', category: 'Others', brand: 'Inkwell', hsnCode: '48202000', gstRate: 12, purchasePrice: 105, sellingPrice: 150, min: 20, max: 200, reorder: 40, stock: [60, 25, 15] },
  { productCode: 'BIS-001', description: 'Butter Biscuits 200g', category: 'Grocery', brand: 'Crumbly', hsnCode: '19053100', gstRate: 18, purchasePrice: 40, sellingPrice: 60, min: 25, max: 300, reorder: 60, stock: [75, 30, 20] },
  { productCode: 'MILK-01', description: 'Full Cream Milk Powder 400g', category: 'Beverages', brand: 'DairyBest', hsnCode: '04022110', gstRate: 5, purchasePrice: 210, sellingPrice: 285, min: 12, max: 120, reorder: 24, stock: [45, 15, 10] },
  { productCode: 'JUICE-1', description: 'Mango Juice 1L', category: 'Beverages', brand: 'Orchard', hsnCode: '20098990', gstRate: 12, purchasePrice: 95, sellingPrice: 140, min: 18, max: 150, reorder: 36, stock: [40, 20, 12] },
  { productCode: 'BAT-001', description: 'AA Batteries (4 pack)', category: 'Electronics', brand: 'Voltix', hsnCode: '85061000', gstRate: 18, purchasePrice: 150, sellingPrice: 220, min: 10, max: 100, reorder: 20, stock: [24, 8, 6] },
  { productCode: 'RINSE-1', description: 'Dishwash Liquid 500ml', category: 'Household', brand: 'Sparkle', hsnCode: '34022010', gstRate: 18, purchasePrice: 85, sellingPrice: 120, min: 15, max: 120, reorder: 30, stock: [9, 14, 10] },
];

async function login() {
  if (ACCESS_TOKEN) {
    token = ACCESS_TOKEN;
  } else {
    let result = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD });
    if (result?.mfaRequired) {
      if (!MFA_CODE) throw new Error(`${EMAIL} uses two-step verification: set SEED_ADMIN_MFA_CODE (authenticator app) or SEED_ACCESS_TOKEN.`);
      result = await call('POST', '/auth/mfa/login/verify', { challengeToken: result.challengeToken, code: MFA_CODE, method: 'totp' });
    }
    if (!result?.accessToken) throw new Error(`Sign-in did not return a session. Response keys: ${Object.keys(result ?? {}).join(', ')}`);
    token = result.accessToken;
  }
  const me = await call('GET', '/auth/me');
  const workspace = me.workspaces?.find((w) => w.active)?.companyName ?? '';
  if (WORKSPACE && workspace !== WORKSPACE) throw new Error(`Signed in to "${workspace}", not "${WORKSPACE}". Nothing was written.`);
  console.log(`[demo] Signed in as ${me.email} (${me.role ?? 'unknown role'}) in ${workspace || 'no workspace'}`);
}

async function ensurePlants() {
  const existing = rows(await call('GET', '/shops?take=100'));
  const hq = existing.find((s) => s.shopNumber === 'HQ-001') ?? existing[0];
  if (!hq) throw new Error('No plant found. Run `npm run db:seed` first.');
  const plants = [hq];
  for (const plant of PLANTS) {
    let shop = existing.find((s) => s.shopNumber === plant.shopNumber);
    if (!shop) shop = await step(`plant ${plant.shopNumber}`, () => call('POST', '/shops', { ...plant, companyId: hq.companyId ?? undefined }));
    note('plant', `${plant.shopNumber} ${plant.shopName}`, !existing.includes(shop));
    plants.push(shop);
  }
  return plants;
}

async function ensureLocations(plants) {
  const byPlant = new Map();
  for (const plant of plants) {
    const list = rows(await call('GET', `/storage-locations?shop_id=${plant.id}`));
    const wanted = [{ code: 'MAIN', name: 'Main storage', description: 'Default receiving area' }, { code: 'BACK', name: 'Back room', description: 'Overflow shelves' }];
    const mine = [];
    for (const loc of wanted) {
      let found = list.find((l) => l.code === loc.code);
      if (!found) found = await step(`storage ${plant.shopNumber}/${loc.code}`, () => call('POST', '/storage-locations', { ...loc, shopId: plant.id, isActive: true }));
      note('storage area', `${plant.shopNumber}/${loc.code}`, !list.includes(found));
      mine.push(found);
    }
    byPlant.set(plant.id, mine);
  }
  return byPlant;
}

async function ensureSuppliers() {
  const out = new Map();
  for (const supplier of SUPPLIERS) {
    const list = rows(await call('GET', `/suppliers?search=${encodeURIComponent(supplier.supplierName)}`));
    let found = list.find((s) => s.supplierName === supplier.supplierName);
    const isNew = !found;
    if (!found) found = await step(`supplier ${supplier.supplierName}`, () => call('POST', '/suppliers', supplier));
    note('supplier', supplier.supplierName, isNew);
    out.set(supplier.supplierName, found);
  }
  return out;
}

async function ensureCustomers(hq) {
  const out = new Map();
  for (const customer of CUSTOMERS) {
    const list = rows(await call('GET', `/customers?search=${encodeURIComponent(customer.customerName)}`));
    let found = list.find((c) => c.customerName === customer.customerName);
    const isNew = !found;
    if (!found) found = await step(`customer ${customer.customerName}`, () => call('POST', '/customers', { ...customer, shopId: hq.id }));
    note('customer', customer.customerName, isNew);
    out.set(customer.customerName, found);
  }
  return out;
}

async function ensureProducts(plants, locations) {
  const out = new Map();
  for (const p of PRODUCTS) {
    const list = rows(await call('GET', `/products?search=${encodeURIComponent(p.productCode)}&company_catalog=true&limit=50`));
    let found = list.find((row) => row.productCode === p.productCode);
    const isNew = !found;
    if (!found) {
      const payload = {
        productCode: p.productCode,
        description: p.description,
        category: p.category,
        brand: p.brand,
        hsnCode: p.hsnCode,
        materialGroup: p.category.toUpperCase(),
        uom: 'unit',
        taxPreference: 'TAXABLE',
        gstRate: p.gstRate,
        purchasePrice: p.purchasePrice,
        sellingPrice: p.sellingPrice,
        isActive: true,
        plants: plants.map((plant, i) => ({
          shopId: plant.id,
          storageLocationId: locations.get(plant.id)[0].id,
          openingStock: p.stock[i],
          batchNumber: p.stock[i] > 0 ? `${p.productCode}-OPEN` : undefined,
          expiryDate: p.stock[i] > 0 ? day(365) : undefined,
          minStockLevel: p.min,
          maxStockLevel: p.max,
          reorderQty: p.reorder,
          isActive: true,
        })),
        specifications: [{ label: 'Pack size', value: p.description.replace(/^.*?(\d.*)$/, '$1') || 'Single' }],
      };
      found = await step(`product ${p.productCode}`, () => call('POST', '/products', payload));
    }
    note('product', `${p.productCode} ${p.description}`, isNew);
    out.set(p.productCode, found);
  }
  return out;
}

/** A well-formed EAN-13 in India's range (890), for scanning on a phone. */
function ean13(serial) {
  const digits = `890${String(serial).padStart(9, '0')}`;
  const sum = [...digits].reduce((total, d, i) => total + Number(d) * (i % 2 ? 3 : 1), 0);
  return `${digits}${(10 - (sum % 10)) % 10}`;
}

async function ensureBarcodes(products) {
  for (const [i, p] of PRODUCTS.entries()) {
    const product = products.get(p.productCode);
    const have = rows(await call('GET', `/barcodes/products/${product.id}`));
    const isNew = !have.some((row) => row.barcodeType === 'EAN13');
    if (isNew) {
      await step(`barcode ${p.productCode}`, () => call('POST', `/barcodes/products/${product.id}`, { barcodeValue: ean13(100001 + i), barcodeType: 'EAN13', isPrimary: true }));
    }
    note('barcode', p.productCode, isNew);
  }
}

// ---------------------------------------------------------------- documents

async function findTagged(path, key) {
  const list = rows(await call('GET', path));
  return list.find((row) => hasTag(row, key));
}

const invoiceDetails = new Map();
/** Invoice lists do not include remarks, so the tag is read from each invoice's detail (cached). */
async function findTaggedInvoice(shopId, key) {
  for (const row of rows(await call('GET', `/invoices?shop_id=${shopId}`))) {
    if (!invoiceDetails.has(row.id)) invoiceDetails.set(row.id, await call('GET', `/invoices/${row.id}`));
    if (hasTag(invoiceDetails.get(row.id), key)) return invoiceDetails.get(row.id);
  }
  return undefined;
}

const line = (product, quantity, extra = {}) => ({ productId: product.id, quantity, uom: product.uom ?? 'unit', ...extra });

async function ensurePurchaseOrderAndReceipt(hq, locations, products, suppliers) {
  const key = 'po-hill-country';
  let po = await findTagged(`/purchase-orders?shop_id=${hq.id}&limit=50`, key);
  const isNew = !po;
  if (!po) {
    po = await step('purchase order', () => call('POST', '/purchase-orders', {
      poDate: day(-6),
      shopId: hq.id,
      supplier: suppliers.get('Hill Country Traders').supplierName,
      remarks: `Weekly grocery restock ${tag(key)}`,
      items: [
        { productId: products.get('OIL-01').id, orderQty: 24, rate: 500 },
        { productId: products.get('TEA-001').id, orderQty: 30, rate: 250 },
        { productId: products.get('SUGAR-1').id, orderQty: 50, rate: 175 },
      ],
    }));
  }
  note('purchase order', `${po.poNumber} (Hill Country Traders)`, isNew);
  const status = po.lifecycleStatus ?? po.status;
  if (!['CONFIRMED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CLOSED'].includes(status)) {
    po = await step('confirm purchase order', () => call('POST', `/purchase-orders/${po.id}/confirm`, {}));
    console.log(`[demo]   confirmed ${po.poNumber ?? ''}`);
  }

  const grKey = 'gr-hill-country';
  let gr = await findTagged(`/goods-receipts?shop_id=${hq.id}&take=100`, grKey);
  const grNew = !gr;
  if (!gr) {
    const main = locations.get(hq.id)[0];
    gr = await step('goods receipt against PO', () => call('POST', '/goods-receipts', {
      grDate: day(-4),
      shopId: hq.id,
      purchaseOrderId: po.id,
      receiptType: 'PARTIAL',
      receiptSource: 'PURCHASE_ORDER',
      supplierName: 'Hill Country Traders',
      supplierRef: 'HCT-INV-4471',
      remarks: `First delivery of the weekly restock ${tag(grKey)}`,
      items: [
        { productId: products.get('OIL-01').id, quantity: 24, uom: 'unit', purchaseRate: 500, batchNumber: 'OIL-B2611', expiryDate: day(300), storageLocationId: main.id },
        { productId: products.get('TEA-001').id, quantity: 20, uom: 'unit', purchaseRate: 250, batchNumber: 'TEA-B2611', expiryDate: day(420), storageLocationId: main.id },
      ],
    }));
  }
  if (gr.status !== 'POSTED') gr = await step('post goods receipt', () => call('POST', `/goods-receipts/${gr.id}/post`, {}));
  note('goods receipt', `${gr.grNumber} posted against ${po.poNumber}`, grNew);

  // A second order that is still waiting for delivery: it shows as a pending purchase order.
  const pendingKey = 'po-cleanhome-pending';
  let pending = await findTagged(`/purchase-orders?shop_id=${hq.id}&limit=50`, pendingKey);
  const pendingNew = !pending;
  if (!pending) {
    pending = await step('pending purchase order', () => call('POST', '/purchase-orders', {
      poDate: day(-1),
      shopId: hq.id,
      supplier: 'CleanHome Distributors',
      remarks: `Cleaning supplies, awaiting delivery ${tag(pendingKey)}`,
      items: [
        { productId: products.get('CLN-01').id, orderQty: 24, rate: 300 },
        { productId: products.get('RINSE-1').id, orderQty: 36, rate: 80 },
      ],
    }));
    const st = pending.lifecycleStatus ?? pending.status;
    if (!['CONFIRMED', 'PARTIALLY_RECEIVED'].includes(st)) pending = await call('POST', `/purchase-orders/${pending.id}/confirm`, {});
  }
  note('purchase order', `${pending.poNumber} (CleanHome, awaiting delivery)`, pendingNew);

  // A receipt saved as a draft: it must not change stock until it is posted.
  const draftKey = 'gr-brightline-draft';
  let draft = await findTagged(`/goods-receipts?shop_id=${hq.id}&take=100`, draftKey);
  const draftNew = !draft;
  if (!draft) {
    draft = await step('draft goods receipt', () => call('POST', '/goods-receipts', {
      grDate: day(0),
      shopId: hq.id,
      receiptType: 'FULL',
      receiptSource: 'OUTSIDE',
      inwardShift: 'DAY_SHIFT',
      supplierName: 'Brightline Electronics',
      supplierRef: 'BL-DC-118',
      remarks: `Walk-in delivery, still being checked ${tag(draftKey)}`,
      items: [{ productId: products.get('CABLE-1').id, quantity: 10, uom: 'unit', purchaseRate: 275, batchNumber: 'CBL-B2611', expiryDate: day(720), storageLocationId: locations.get(hq.id)[1].id }],
    }));
  }
  note('goods receipt', `${draft.grNumber} (draft, stock unchanged)`, draftNew);
  return gr;
}

async function ensureGoodsIssue(hq, products) {
  const key = 'gi-office-use';
  let gi = await findTagged(`/goods-issues?shop_id=${hq.id}&take=100`, key);
  const isNew = !gi;
  if (!gi) {
    gi = await step('goods issue', () => call('POST', '/goods-issues', {
      giDate: day(-2),
      shopId: hq.id,
      issueReason: 'Internal use',
      remarks: `Stationery for the billing counter ${tag(key)}`,
      items: [line(products.get('PEN-001'), 10), line(products.get('NOTE-01'), 4)],
    }));
  }
  if (gi.status !== 'POSTED') gi = await step('post goods issue', () => call('POST', `/goods-issues/${gi.id}/post`, {}));
  note('goods issue', `${gi.giNumber} posted`, isNew);
}

async function ensureTransfer(hq, chennai, locations, products) {
  const key = 'st-hq-to-chennai';
  let st = await findTagged('/stock-transfers?take=100', key);
  const isNew = !st;
  if (!st) {
    st = await step('stock transfer', () => call('POST', '/stock-transfers', {
      fromShopId: hq.id,
      toShopId: chennai.id,
      fromStorageLocationId: locations.get(hq.id)[0].id,
      toStorageLocationId: locations.get(chennai.id)[0].id,
      transferDate: day(-1),
      notes: `Top up Chennai before the weekend ${tag(key)}`,
      items: [line(products.get('SUGAR-1'), 10), line(products.get('BIS-001'), 12)],
    }));
  }
  if (!['POSTED', 'COMPLETED', 'RECEIVED'].includes(st.status)) {
    st = await step('post stock transfer', () => call('POST', `/stock-transfers/${st.id}/post`, {}));
  }
  note('stock transfer', `${st.transferNumber ?? st.id} HQ → Chennai (${st.status})`, isNew);
}

async function ensurePosSales(hq, products, customers) {
  const sales = [
    { key: 'pos-walkin-1', customer: 'Walk-in Customer', lines: [['TEA-001', 2], ['SUGAR-1', 3], ['BIS-001', 4]], method: 'CASH' },
    { key: 'pos-walkin-2', customer: 'Walk-in Customer', lines: [['CABLE-1', 1], ['BAT-001', 2]], method: 'UPI' },
    { key: 'pos-sunrise-1', customer: 'Sunrise Cafe', lines: [['MILK-01', 4], ['JUICE-1', 6], ['OIL-01', 2]], method: 'CARD' },
  ];
  const results = [];
  for (const sale of sales) {
    const existing = await findTaggedInvoice(hq.id, sale.key);
    if (existing) { note('POS sale', `${existing.invoiceNumber} (${sale.method})`, false); results.push(existing); continue; }
    const lines = sale.lines.map(([code, quantity]) => ({ productId: products.get(code).id, quantity }));
    const basket = { shopId: hq.id, customerId: customers.get(sale.customer).id, lines };
    // The server works out the total: prices may or may not include GST, depending on the company's setting.
    const preview = await step(`POS total ${sale.key}`, () => call('POST', '/pos/sales/preview', basket));
    const result = await step(`POS sale ${sale.key}`, () => call('POST', '/pos/sales', {
      ...basket,
      payments: [{ method: sale.method, amount: Number(preview.totals.totalValue) }],
      remarks: `Counter sale ${tag(sale.key)}`,
    }));
    const invoice = result?.invoice ?? result;
    note('POS sale', `${invoice?.invoiceNumber ?? 'sale'} (${sale.method})`, true);
    results.push(invoice);
  }
  return results;
}

async function ensureCreditSaleAndPayment(hq, products, customers) {
  const key = 'inv-greenleaf';
  let invoice = await findTaggedInvoice(hq.id, key);
  const isNew = !invoice;
  if (!invoice) {
    invoice = await step('credit invoice', () => call('POST', '/invoices', {
      customerId: customers.get('Green Leaf Restaurant').id,
      shopId: hq.id,
      invoiceDate: day(-3),
      dueDate: day(27),
      remarks: `Monthly supplies on credit ${tag(key)}`,
      items: [
        { productId: products.get('OIL-01').id, quantity: 6, unitPrice: 700, gstRate: 5 },
        { productId: products.get('CLN-01').id, quantity: 4, unitPrice: 430, gstRate: 18 },
      ],
    }));
  }
  note('invoice', `${invoice.invoiceNumber} Green Leaf Restaurant`, isNew);

  const payKey = 'pay-greenleaf-part';
  const payments = rows(await call('GET', `/payments?invoice_id=${invoice.id}`));
  // Payment lists carry no remarks; the bank reference identifies the demo receipt.
  const paid = payments.find((p) => hasTag(p, payKey) || (p.reference === 'NEFT-GL-55821' && p.invoiceId === invoice.id));
  if (!paid) {
    const payment = await step('customer payment', () => call('POST', '/payments', {
      invoiceId: invoice.id,
      amount: 3000,
      method: 'BANK_TRANSFER',
      reference: 'NEFT-GL-55821',
      receiptDate: day(-1),
      remarks: `Part payment ${tag(payKey)}`,
    }));
    note('payment', `${payment.receiptNumber ?? 'receipt'} ₹3,000 from Green Leaf Restaurant`, true);
  } else {
    note('payment', `${paid.receiptNumber} from Green Leaf Restaurant`, false);
  }
  return invoice;
}

async function ensureReturns(hq, products, customers, posInvoices, receipt) {
  // Customer brings back one biscuit pack from the first walk-in sale.
  const crKey = 'cr-walkin-biscuits';
  const customerReturns = rows(await call('GET', '/returns/customer').catch(() => []));
  let cr = customerReturns.find((r) => hasTag(r, crKey));
  const crNew = !cr;
  if (!cr && posInvoices[0]?.id) {
    cr = await step('customer return', () => call('POST', '/returns/customer', {
      shopId: hq.id,
      returnDate: day(0),
      customerId: customers.get('Walk-in Customer').id,
      invoiceId: posInvoices[0].id,
      reason: 'Packet torn',
      remarks: `Returned at the counter ${tag(crKey)}`,
      items: [{ productId: products.get('BIS-001').id, quantity: 1, unitPrice: 60, condition: 'DAMAGED' }],
    }));
  }
  if (cr && cr.status !== 'POSTED') cr = await step('post customer return', () => call('POST', `/returns/customer/${cr.id}/post`, {}));
  if (cr) note('customer return', `${cr.returnNumber ?? cr.id}`, crNew);

  // Two tea packs from the PO receipt go back to the supplier.
  const srKey = 'sr-tea-damaged';
  const supplierReturns = rows(await call('GET', '/returns/supplier').catch(() => []));
  let sr = supplierReturns.find((r) => hasTag(r, srKey));
  const srNew = !sr;
  if (!sr) {
    const full = await call('GET', `/goods-receipts/${receipt.id}`);
    const teaLine = (full.items ?? []).find((item) => item.productId === products.get('TEA-001').id);
    if (teaLine) {
      sr = await step('supplier return', () => call('POST', '/returns/supplier', {
        shopId: hq.id,
        returnDate: day(0),
        goodsReceiptId: receipt.id,
        supplierRef: 'HCT-RMA-102',
        remarks: `Crushed cartons on arrival ${tag(srKey)}`,
        items: [{ goodsReceiptItemId: teaLine.id, returnQty: 2, reasonCode: 'DAMAGED' }],
      }));
    }
  }
  // Left as a draft on purpose: submitting emails the supplier, and stock leaves only
  // once the supplier acknowledges the return. Submit it from Buying → Return items.
  if (sr) note('supplier return', `${sr.returnNumber ?? sr.id} (draft, not yet sent to the supplier)`, srNew);
}

async function ensureUsers(plants) {
  const roles = rows(await call('GET', '/users/roles/list'));
  const roleId = (name) => roles.find((r) => r.name === name)?.id;
  const users = rows(await call('GET', '/users'));
  // With a given sign-in only that one is made: every login made here has the same password.
  const wanted = LOGIN_EMAIL
    ? [{ name: 'Meera Manager', email: LOGIN_EMAIL, role: 'INVENTORY_MANAGER', shop: plants[0] }]
    : [
        { name: 'Meera Manager', email: 'manager@softdigit-demo.test', role: 'INVENTORY_MANAGER', shop: plants[0] },
        { name: 'Sam Staff', email: 'staff.chennai@softdigit-demo.test', role: 'WAREHOUSE_STAFF', shop: plants[1] },
        { name: 'Bala Staff', email: 'staff.bengaluru@softdigit-demo.test', role: 'SALES', shop: plants[2] },
      ];
  for (const u of wanted) {
    const exists = users.find((row) => String(row.email).toLowerCase() === u.email);
    if (!exists) {
      if (!roleId(u.role)) { console.warn(`[demo] ! role ${u.role} not found; skipping ${u.email}`); continue; }
      await step(`user ${u.email}`, () => call('POST', '/users', { name: u.name, email: u.email, password: DEMO_USER_PASSWORD, roleId: roleId(u.role), shopId: u.shop.id, isActive: true }));
    }
    note('user', `${u.email} (${u.role} at ${u.shop.shopNumber})`, !exists);
  }
}

/**
 * So that the given sign-in can show the screens of an admin, this workspace's inventory managers
 * may also read what an admin reads and approve purchase orders. The role keeps its sign-in rule.
 */
async function widenManagerRole() {
  const roles = rows(await call('GET', '/users/roles/list'));
  const of = (name) => roles.find((r) => r.name === name)?.permissions ?? [];
  const held = of('INVENTORY_MANAGER');
  const wanted = [...of('ADMIN').filter((p) => /:(read|view)$/.test(p)), 'purchase_order:approve'];
  const extra = wanted.filter((p) => !held.includes(p));
  if (extra.length) {
    await step('manager permissions', () => call('PATCH', '/users/roles/INVENTORY_MANAGER/permissions', { permissions: [...held, ...extra] }));
  }
  note('role', 'INVENTORY_MANAGER with read access', extra.length > 0);
}

async function main() {
  console.log(`[demo] Seeding ${API_URL}`);
  await login();
  const plants = await ensurePlants();
  // The sign-ins first, so that they exist even if a later step stops.
  await ensureUsers(plants);
  if (LOGIN_EMAIL) await widenManagerRole();
  const [hq, chennai] = plants;
  const locations = await ensureLocations(plants);
  const suppliers = await ensureSuppliers();
  const customers = await ensureCustomers(hq);
  const products = await ensureProducts(plants, locations);
  await ensureBarcodes(products);
  const receipt = await ensurePurchaseOrderAndReceipt(hq, locations, products, suppliers);
  await ensureGoodsIssue(hq, products);
  await ensureTransfer(hq, chennai, locations, products);
  const posInvoices = await ensurePosSales(hq, products, customers);
  await ensureCreditSaleAndPayment(hq, products, customers);
  await ensureReturns(hq, products, customers, posInvoices, receipt);
  console.log(`[demo] Done: ${created.length} created, ${skipped.length} already there.`);
}

main().catch((error) => {
  console.error(`[demo] Stopped: ${error.message}`);
  console.error(`[demo] ${created.length} records were created before the stop; run again after fixing the cause (existing records are skipped).`);
  process.exit(1);
});
