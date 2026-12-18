#!/usr/bin/env node
/**
 * Guest house product catalog + opening stock, created through the real API so
 * every stock movement goes through the same validation, ledger, numbering and
 * batch handling as the app itself. Signs in as the guest-house owner created
 * by scripts/seed-guest-house.mjs.
 *
 * Idempotent: each product is looked up by its code first and only created when
 * missing. Safe to run again.
 *
 *   node scripts/seed-guest-house-stock.mjs
 *   API_URL=http://127.0.0.1:3100/api/v1 node scripts/seed-guest-house-stock.mjs
 */

const API_URL = (process.env.API_URL ?? 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
const EMAIL = (process.env.GH_OWNER_EMAIL ?? 'guesthouse@softdigit.local').toLowerCase();
const PASSWORD = process.env.GH_OWNER_PASSWORD ?? 'Guest@123';
const SHOP_NUMBER = process.env.GH_SHOP_NUMBER ?? 'GH-001';

const host = new URL(API_URL).hostname;
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`[gh-stock] Refusing to seed ${API_URL}: not a local API.`);
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  console.error('[gh-stock] Refusing to seed with NODE_ENV=production.');
  process.exit(1);
}

let token = '';

const catalog = [
  // code, Tamil description, group, uom, opening stock, purchase ₹, selling ₹
  ['HOM-005', 'கம்பி நார்', 'வீட்டு உபயோகப் பொருட்கள்', 'pcs', 20, 35, 50],
  ['PUL-010', 'துவரம் பருப்பு', 'பருப்பு மற்றும் பயறு வகைகள்', 'kg', 25, 110, 140],
  ['DRY-002', 'மில்க் பவுடர்', 'பால் பொருட்கள்', 'kg', 10, 320, 390],
  ['DRY-001', 'பால்', 'பால் பொருட்கள்', 'l', 15, 44, 54],
  ['VEG-001', 'காய்கறிகள்', 'காய்கறிகள்', 'kg', 30, 30, 45],
  ['HOM-003', 'சிலிண்டர்', 'வீட்டு உபயோகப் பொருட்கள்', 'nos', 4, 850, 905],
  ['HOM-002', 'சபீனா', 'வீட்டு உபயோகப் பொருட்கள்', 'pkt', 10, 25, 35],
  ['HOM-001', 'விம் சோப்', 'வீட்டு உபயோகப் பொருட்கள்', 'pcs', 12, 18, 25],
  ['OGR-011', 'காபி தூள்', 'இதர மளிகைப் பொருட்கள்', 'kg', 8, 380, 460],
  ['OGR-010', 'டீ தூள்', 'இதர மளிகைப் பொருட்கள்', 'kg', 8, 260, 320],
  ['OGR-009', 'பன்', 'இதர மளிகைப் பொருட்கள்', 'pcs', 20, 40, 50],
  ['OGR-008', 'பிஸ்கட்', 'இதர மளிகைப் பொருட்கள்', 'pkt', 15, 30, 40],
  ['OGR-007', 'ஊறுகாய்', 'இதர மளிகைப் பொருட்கள்', 'pkt', 6, 90, 120],
  ['OGR-006', 'அப்பளம்', 'இதர மளிகைப் பொருட்கள்', 'pkt', 10, 80, 105],
  ['OGR-005', 'எண்ணெய்', 'இதர மளிகைப் பொருட்கள்', 'l', 20, 150, 180],
  ['OGR-004', 'தூள் உப்பு', 'இதர மளிகைப் பொருட்கள்', 'kg', 10, 14, 20],
  ['OGR-003', 'கல் உப்பு', 'இதர மளிகைப் பொருட்கள்', 'kg', 10, 10, 16],
  ['OGR-002', 'சர்க்கரை', 'இதர மளிகைப் பொருட்கள்', 'kg', 25, 40, 48],
  ['OGR-001', 'வெல்லம்', 'இதர மளிகைப் பொருட்கள்', 'kg', 12, 60, 80],
  ['RCF-010', 'சேமியா', 'அரிசி மற்றும் மாவு வகைகள்', 'pkt', 10, 55, 70],
  ['RCF-009', 'அவல்', 'அரிசி மற்றும் மாவு வகைகள்', 'kg', 8, 70, 90],
  ['RCF-008', 'கடலை மாவு', 'அரிசி மற்றும் மாவு வகைகள்', 'kg', 10, 120, 150],
  ['RCF-007', 'ரவை', 'அரிசி மற்றும் மாவு வகைகள்', 'kg', 10, 50, 65],
  ['RCF-006', 'மைதா மாவு', 'அரிசி மற்றும் மாவு வகைகள்', 'kg', 12, 50, 65],
  ['RCF-005', 'கோதுமை மாவு', 'அரிசி மற்றும் மாவு வகைகள்', 'kg', 15, 45, 60],
];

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
    throw new Error(`${method} ${path} → ${res.status}: ${Array.isArray(message) ? message.join('; ') : message}`);
  }
  return json?.data !== undefined ? json.data : json;
}

const rows = (payload) => (Array.isArray(payload) ? payload : payload?.items ?? payload?.data ?? []);

function day(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function login() {
  const result = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD });
  if (!result?.accessToken) throw new Error(`Sign-in failed for ${EMAIL} (two-step verification on?).`);
  token = result.accessToken;
  console.log(`[gh-stock] Signed in as ${EMAIL} (${result.user?.role ?? 'unknown role'})`);
}

async function ensurePlantAndStorage() {
  const shops = rows(await call('GET', '/shops?take=100'));
  const shop = shops.find((s) => s.shopNumber === SHOP_NUMBER) ?? shops[0];
  if (!shop) throw new Error(`No plant found. Run scripts/seed-guest-house.mjs first.`);
  const locations = rows(await call('GET', `/storage-locations?shop_id=${shop.id}`));
  let main = locations.find((l) => l.code === 'MAIN');
  if (!main) {
    main = await call('POST', '/storage-locations', { code: 'MAIN', name: 'Main store', shopId: shop.id, isActive: true });
  }
  console.log(`[gh-stock] Plant ${shop.shopNumber} — ${shop.shopName}, storage ${main.code}`);
  return { shop, main };
}

async function ensureProducts(shop, main) {
  let createdCount = 0;
  const stockReport = [];
  for (const [code, description, category, uom, stock, purchase, selling] of catalog) {
    const list = rows(await call('GET', `/products?search=${encodeURIComponent(code)}&company_catalog=true&limit=50`));
    let found = list.find((row) => row.productCode === code);
    if (!found) {
      const payload = {
        productCode: code,
        description,
        category,
        materialGroup: category.toUpperCase(),
        uom,
        taxPreference: 'TAXABLE',
        gstRate: 5,
        purchasePrice: purchase,
        sellingPrice: selling,
        isActive: true,
        plants: [
          {
            shopId: shop.id,
            storageLocationId: main.id,
            openingStock: stock,
            batchNumber: `${code}-OPEN`,
            expiryDate: stock > 0 ? day(365) : undefined,
            minStockLevel: Math.max(2, Math.round(stock * 0.2)),
            maxStockLevel: stock * 4,
            reorderQty: Math.max(2, Math.round(stock * 0.3)),
            isActive: true,
          },
        ],
      };
      found = await call('POST', '/products', payload);
      createdCount += 1;
    }
    const avail = found.stockByShop?.[shop.id] ?? found.totalStock ?? found.currentStock ?? 0;
    stockReport.push(`${found.productCode} ${description} — avail ${avail}`);
    console.log(`[gh-stock] ${found.productCode} ${description} (${uom}) — avail ${Number(avail)}`);
  }
  console.log(`[gh-stock] Catalog ready: ${createdCount} created, ${catalog.length - createdCount} already present.`);
  void stockReport;
}

const run = main().catch((err) => {
  console.error(`[gh-stock] ✗ ${err.message}`);
  process.exitCode = 1;
});

async function main() {
  await login();
  const { shop, main } = await ensurePlantAndStorage();
  await ensureProducts(shop, main);
  console.log('[gh-stock] Done. Open Goods Issues → New Issue at http://127.0.0.1:5200 to see the stock.');
  void main;
}

await run;
