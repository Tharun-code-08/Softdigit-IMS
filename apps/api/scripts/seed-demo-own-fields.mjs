#!/usr/bin/env node
/**
 * A made-up company that asks for fields of its own: on each of the eight records that can have them one required field
 * of every kind, and every standard field made mandatory that a phone can fill. It is a company by itself, so that the
 * other demo shops stay as easy to use as they are. Its owner is own-fields@softdigit-demo.test, with the password of
 * the other demo logins.
 *
 *   DATABASE_URL=... DEMO_USER_PASSWORD=... node scripts/seed-demo-own-fields.mjs
 *
 * The practice server runs it after every deploy (scripts/practice-server/deploy.sh). The API has to be built: the
 * published settings are put together by its own code (dist/common/config/config-snapshot.js).
 *
 * The company, its owner and its settings are written with Prisma, as sign-up (WelcomeService) and the publishing of
 * settings (ConfigPublishService) write them: a test server has no open sign-up and no platform admin. The records come
 * through the real API.
 *
 * Safe to run again: what is there stays as it is, also when somebody has changed it since.
 *
 * It runs only against an API and a database on this machine, and only on a test server (codes are not really sent).
 * Nothing switches that off.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_URL = (process.env.API_URL ?? 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
const DATABASE_URL = process.env.DATABASE_URL ?? '';
const PASSWORD = process.env.DEMO_USER_PASSWORD ?? '';
/** The API whose packages and code are used. On the practice server this file lies outside of it. */
const API_DIR = process.env.DEMO_API_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..');

function refuse(why) {
  console.error(`[demo-fields] Refusing: ${why}`);
  process.exit(1);
}
const isHere = (url) => {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};
if (process.env.NODE_ENV === 'production') refuse('NODE_ENV is production.');
if (!isHere(API_URL)) refuse('the API is not on this machine.');
if (!isHere(DATABASE_URL)) refuse('DATABASE_URL is missing, or not a database on this machine.');
if (!PASSWORD) refuse('set DEMO_USER_PASSWORD, the password of the other demo logins.');

const require = createRequire(join(API_DIR, 'package.json'));
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const bcrypt = require('bcrypt');
// Times go to the database without their zone, so it has to be UTC (src/prisma/pg-adapter.ts). The rest as in prisma/seed.ts.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL, options: '-c timezone=UTC -c app.allow_unscoped_access=true' }) });

// ---------------------------------------------------------------- the company and what it asks for

const OWNER_EMAIL = 'own-fields@softdigit-demo.test';
const COMPANY = { companyCode: 'DEMO-OWN-FIELDS', companyName: 'Own Fields Trading', address: '5 Mount Road, Chennai 600002' };
// No Indian mobile number begins with a zero, so these belong to nobody.
const SHOP = { shopNumber: 'OWN-01', shopName: 'Own Fields Store', address: '5 Mount Road, Chennai 600002', contactPerson: 'Sanjay Nair', mobile: '+910000000301', email: 'own-fields-store@softdigit-demo.test' };

/** One of each kind, all required. The grade has a default, and one option that is no longer offered. */
const FIELDS = [
  { fieldKey: 'rack_label', label: 'Rack label', fieldType: 'text', validation: { maxLength: 20 } },
  { fieldKey: 'boxes', label: 'Boxes', fieldType: 'number', validation: { min: 1, max: 999 } },
  { fieldKey: 'checked_on', label: 'Checked on', fieldType: 'date' },
  { fieldKey: 'fragile', label: 'Fragile', fieldType: 'boolean' },
  {
    fieldKey: 'grade',
    label: 'Grade',
    fieldType: 'select',
    options: [{ value: 'a', label: 'Grade A' }, { value: 'b', label: 'Grade B' }, { value: 'old', label: 'Old grade', archived: true }],
    defaultValue: 'a',
  },
  {
    fieldKey: 'handling',
    label: 'Handling',
    fieldType: 'multiselect',
    options: [{ value: 'dry', label: 'Keep dry' }, { value: 'cold', label: 'Keep cold' }, { value: 'upright', label: 'This way up' }],
  },
];
/** What the records below are made with. */
const ANSWERS = { rack_label: 'R-12', boxes: 3, checked_on: '2027-01-01', fragile: false, grade: 'b', handling: ['dry', 'upright'] };

/**
 * The eight records with own fields, each with the standard fields that are made mandatory. A contract or a quote request
 * on purchase orders is left out: an order that needs one is made on the website only.
 */
const MODULES = {
  products: ['hsnCode', 'materialGroup', 'drawingReference', 'brand'],
  customers: [],
  suppliers: [],
  'purchase-orders': ['remarks', 'lineDescription', 'lineCategory'],
  sales: ['expectedDate', 'remarks'],
  invoices: ['dueDate', 'remarks'],
  'goods-receipts': [],
  'goods-issues': [],
};

// ---------------------------------------------------------------- talking to the server

let token = '';
async function call(method, path, body) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
  if (!res.ok) {
    const { message = text.slice(0, 300), details } = json.error ?? json;
    throw new Error(`${method} ${path} -> ${res.status}: ${Array.isArray(message) ? message.join('; ') : message}${details ? ` ${JSON.stringify(details)}` : ''}`);
  }
  return json.data ?? json;
}

/** As in seed-demo-hr.mjs: neither the API nor the database may be those of a real server. */
async function assertTestServer() {
  const { testMode } = await call('GET', '/auth/mobile/sign-in-options');
  if (testMode !== true) throw new Error('This is no test server: codes are really sent. Nothing was written.');
  const reallySent = await prisma.phoneVerification.count({ where: { provider: { notIn: ['dummy', 'none', 'whatsapp-test'] } } });
  if (reallySent) throw new Error('This is the database of a real server: codes were really sent from it. Nothing was written.');
}

// ---------------------------------------------------------------- the company

/** The company with its shop, its owner and its settings, all or nothing. */
async function makeCompany() {
  const { compileSnapshot } = require(join(API_DIR, 'dist/common/config/config-snapshot.js'));
  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  return prisma.$transaction(
    async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { name: 'OWNER' }, select: { id: true } });
      const now = new Date();
      const company = await tx.company.create({
        data: { ...COMPANY, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY', complimentary: true, subscriptionEndsAt: new Date(Date.UTC(now.getUTCFullYear() + 10, 0, 1)) },
        select: { id: true },
      });
      const shop = await tx.shop.create({ data: { ...SHOP, companyId: company.id }, select: { id: true } });
      await tx.storageLocation.create({ data: { shopId: shop.id, code: 'MAIN', name: 'Main store' } });
      // The database makes the membership from the shop (sync_company_membership).
      const owner = await tx.user.create({ data: { name: 'Sanjay Nair', email: OWNER_EMAIL, passwordHash, roleId: role.id, shopId: shop.id }, select: { id: true } });

      const drafts = Object.entries(MODULES)
        .filter(([, mandatoryFields]) => mandatoryFields.length)
        .map(([moduleKey, mandatoryFields]) => ({ shopId: null, moduleKey, enabled: null, config: { mandatoryFields } }));
      await tx.tenantModuleConfig.createMany({ data: drafts.map((draft) => ({ ...draft, companyId: company.id, updatedBy: owner.id })) });
      const fields = Object.keys(MODULES).flatMap((moduleKey) =>
        FIELDS.map((field, index) => ({ moduleKey, required: true, searchable: false, readRoles: [], writeRoles: [], sortOrder: index + 1, ...field })),
      );
      await tx.customFieldDefinition.createMany({ data: fields.map((field) => ({ ...field, companyId: company.id })) });

      const { snapshot, issues } = compileSnapshot(drafts, new Set([shop.id]), 1, fields);
      if (issues.length) throw new Error(`The settings are refused: ${issues.map(({ path, message }) => `${path}: ${message}`).join('; ')}`);
      await tx.configVersion.create({
        data: { companyId: company.id, version: snapshot.version, schemaVersion: snapshot.schemaVersion, snapshot, changeNote: 'Demo: own fields', publishedBy: owner.id },
      });
      return company.id;
    },
    { timeout: 30_000 },
  );
}

// ---------------------------------------------------------------- its records

/** One of each master record, and stock to sell, so that a phone has something to choose from. */
async function makeRecords(companyId) {
  const shop = await prisma.shop.findFirstOrThrow({ where: { companyId }, orderBy: { createdAt: 'asc' }, select: { id: true, storageLocations: { select: { id: true }, take: 1 } } });
  const customFields = ANSWERS;

  const product =
    (await prisma.product.findFirst({ where: { companyId, productCode: 'FAN-01' }, select: { id: true } })) ??
    (await call('POST', '/products', {
      productCode: 'FAN-01', description: 'Table Fan 400mm', uom: 'PCS', category: 'Electronics', purchasePrice: 1200, sellingPrice: 1650, gstRate: 18,
      hsnCode: '84145190', brand: 'Breeze', materialGroup: 'Small appliances', drawingReference: 'TF-400',
      plants: [{ shopId: shop.id, openingStock: 0, minStockLevel: 2 }],
      customFields,
    }));
  if (!(await prisma.customer.count({ where: { shopId: shop.id, customerName: 'Lotus Lodge' } }))) {
    await call('POST', '/customers', { customerName: 'Lotus Lodge', phone: '+910000000302', email: 'accounts@lotuslodge-demo.test', city: 'Chennai', state: 'Tamil Nadu', country: 'India', shopId: shop.id, customFields });
  }
  if (!(await prisma.supplier.count({ where: { companyId, supplierName: 'Breeze Appliances' } }))) {
    await call('POST', '/suppliers', { supplierName: 'Breeze Appliances', phone: '+910000000303', email: 'sales@breeze-demo.test', city: 'Chennai', state: 'Tamil Nadu', country: 'India', customFields });
  }
  const draft = await prisma.goodsReceiptHeader.findFirst({ where: { shopId: shop.id, supplierName: 'Breeze Appliances', status: 'DRAFT' }, select: { id: true } });
  const receipt =
    draft ??
    (await call('POST', '/goods-receipts', {
      grDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
      shopId: shop.id,
      supplierName: 'Breeze Appliances',
      items: [{ productId: product.id, storageLocationId: shop.storageLocations[0].id, quantity: 12, uom: 'PCS', purchaseRate: 1200, expiryDate: '2035-12-31' }],
      customFields,
    }));
  await call('POST', `/goods-receipts/${receipt.id}/post`);
}

async function main() {
  await assertTestServer();
  const there = await prisma.company.findUnique({ where: { companyCode: COMPANY.companyCode }, select: { id: true } });
  const companyId = there?.id ?? (await makeCompany());
  if (!there) console.log(`[demo-fields] + ${COMPANY.companyName}, with its own fields`);

  // The receipt is the last thing that is made, so with it everything is there. Nobody signs in then: the password may be another by now.
  if (await prisma.goodsReceiptHeader.count({ where: { shop: { companyId }, status: 'POSTED' } })) {
    console.log('[demo-fields] = everything is there');
    return;
  }
  const session = await call('POST', '/auth/login', { email: OWNER_EMAIL, password: PASSWORD });
  if (!session.accessToken) throw new Error(`${OWNER_EMAIL} needs a second step to sign in.`);
  token = session.accessToken;
  const me = await call('GET', '/auth/me');
  if (me.companyId !== companyId) throw new Error('The API and the database are not of the same server.');
  await makeRecords(companyId);
  console.log(`[demo-fields] Done. ${OWNER_EMAIL} signs in with the demo password.`);
}

main()
  .catch((error) => {
    console.error(`[demo-fields] Stopped: ${error.message}`);
    console.error('[demo-fields] Run it again after fixing the cause: it goes on where it stopped.');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
