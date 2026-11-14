import { randomUUID } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * Proves a company with no published config behaves as it did before the
 * configuration project (#155).
 *
 * The expected responses are not produced by today's code. They were recorded
 * by running this same file at the last commit before the project (see
 * `recordedAt` in the fixture), so a behaviour change in any later commit shows
 * up here. That is why this file may only import helpers that existed then.
 *
 * To re-record, check out that commit, copy this file in, and run it with
 * RECORD_EMPTY_CONFIG_BASELINE=1 and EMPTY_CONFIG_BASELINE_OUT=<path>.
 */
const BASELINE_PATH = join(__dirname, 'fixtures', 'empty-config-baseline.json');
const RECORD = process.env.RECORD_EMPTY_CONFIG_BASELINE === '1';

/**
 * Fields added to responses since the baseline, with the exact value each must
 * have for a company with no config. A client written before them can ignore
 * them. Any other difference fails the suite, including one of these fields
 * holding some other value, such as custom fields showing up for this company.
 */
const ADDED_SINCE_BASELINE: { field: string; value: unknown; on: (row: Record<string, unknown>) => boolean }[] = [
  // Custom fields column (#167). Null until a company defines and fills some.
  { field: 'customFields', value: null, on: () => true },
  // Products gained an owning company (#241).
  { field: 'companyId', value: '<uuid>', on: (row) => 'productCode' in row },
  // Invoices record credit notes applied to them (#209). Zero with no returns.
  { field: 'creditedValue', value: '0', on: (row) => 'invoiceNumber' in row },
  // Invoices can be voided, keeping who, when and why (#403). Null until voided.
  { field: 'voidedAt', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'voidedById', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'voidReason', value: null, on: (row) => 'invoiceNumber' in row },
  // The session user reports their onboarding stage (Google-first onboarding,
  // PR 1). DONE for an existing user with nothing left to set up.
  { field: 'onboardingStage', value: 'DONE', on: (row) => 'permissions' in row && 'isPlatformAdmin' in row },
];

/**
 * Values deliberately changed since the baseline, compared as the value the
 * baseline recorded. Each is scoped to the rows it applies to, so the same
 * field changing anywhere else still fails the suite.
 */
const CHANGED_SINCE_BASELINE: { field: string; now: unknown; was: unknown; on: (row: Record<string, unknown>) => boolean }[] = [
  // Documents carry the tenant's base currency (INR) instead of the column's
  // USD default (#401, accounting roadmap slice 0.4).
  {
    field: 'currency',
    now: 'INR',
    was: 'USD',
    on: (row) => ['poNumber', 'soNumber', 'invoiceNumber', 'receiptNumber'].some((key) => key in row),
  },
];

/** Items added to lists since the baseline; only these exact items are ignored. */
const ITEMS_ADDED_SINCE_BASELINE: { field: string; items: readonly unknown[] }[] = [
  // Accounting permissions granted to OWNER and ADMIN (#404, slice 0.7).
  {
    field: 'permissions',
    items: ['accounting:read', 'accounting:post', 'accounting:approve', 'accounting:close', 'accounting:bank', 'accounting:tax', 'accounting:report'],
  },
];

type Recorded = { status: number; body: unknown };
type Baseline = { recordedAt: string; steps: Record<string, Recorded> };

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const RUN_CODE = /E2E-?[A-Z0-9]+/gi;

/** Replaces what differs between runs (ids, dates, generated codes) and keeps everything else. */
function normalise(value: unknown): unknown {
  if (typeof value === 'string') {
    if (ISO_DATE.test(value)) return '<date>';
    return value.replace(UUID, '<uuid>').replace(RUN_CODE, 'E2E-RUN');
  }
  if (Array.isArray(value)) return value.map(normalise);
  if (value instanceof Date) return '<date>';
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, normalise(item)]),
    );
  }
  return value;
}

function withoutAddedFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAddedFields);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key, item]) => {
          const row = value as Record<string, unknown>;
          return !ADDED_SINCE_BASELINE.some((a) => a.field === key && a.value === item && a.on(row));
        })
        .map(([key, item]) => {
          const row = value as Record<string, unknown>;
          const changed = CHANGED_SINCE_BASELINE.find((c) => c.field === key && c.now === item && c.on(row));
          if (changed) return [key, changed.was];
          const added = ITEMS_ADDED_SINCE_BASELINE.find((a) => a.field === key);
          if (added && Array.isArray(item)) return [key, item.filter((entry) => !added.items.includes(entry))];
          return [key, withoutAddedFields(item)];
        }),
    );
  }
  return value;
}

describe('Empty-config regression against the pre-project baseline (e2e)', () => {
  let app: INestApplication;
  let ctx: WorkflowContext;
  let otherShopId: string;
  const recorded: Record<string, Recorded> = {};
  const baseline: Baseline | null =
    !RECORD && existsSync(BASELINE_PATH) ? (JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Baseline) : null;

  type Verb = 'get' | 'post';
  /** Calls the API, records the response, and in compare mode checks it against the baseline. */
  const step = async <T = { id: string }>(name: string, verb: Verb, url: string, body?: object): Promise<T> => {
    const api = authed(app, ctx.token);
    const res = await (verb === 'get' ? api.get(url) : api.post(url).send(body ?? {}));
    const actual: Recorded = { status: res.status, body: normalise(res.body) };
    recorded[name] = actual;
    if (baseline) {
      expect({ name, ...(withoutAddedFields(actual) as object) }).toEqual({ name, ...baseline.steps[name] });
    }
    return unwrap<T>(res.body as never);
  };
  const expectOk = (name: string) => {
    expect({ name, status: recorded[name].status < 300 }).toEqual({ name, status: true });
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    ctx = await seedWorkflowMasterData(app);
    const prisma = app.get(PrismaService);
    const tag = `E2E-${randomUUID().slice(0, 8).toUpperCase()}`;
    const other = await prisma.shop.create({
      data: {
        companyId: ctx.companyId,
        shopNumber: `PL-${tag}`,
        shopName: `Second plant ${tag}`,
        address: 'n/a',
        contactPerson: 'n/a',
        mobile: '0000000000',
        email: `second-${tag.toLowerCase()}@e2e.local`,
      },
    });
    otherShopId = other.id;
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    if (RECORD) {
      const out = process.env.EMPTY_CONFIG_BASELINE_OUT ?? BASELINE_PATH;
      const recordedAt = process.env.EMPTY_CONFIG_BASELINE_COMMIT ?? 'unknown';
      writeFileSync(out, `${JSON.stringify({ recordedAt, steps: recorded }, null, 2)}\n`);
    }
    await app.close();
  });

  it('has a baseline to compare against, and covers every step in it', () => {
    if (!E2E_DB_ENABLED || RECORD) return;
    expect(baseline).not.toBeNull();
    expect(Object.keys(baseline!.steps).length).toBeGreaterThan(20);
  });

  it('master data reads', async () => {
    if (!E2E_DB_ENABLED) return;
    await step('auth me', 'get', '/api/v1/auth/me');
    await step('product detail', 'get', `/api/v1/products/${ctx.productId}`);
    await step('supplier detail', 'get', `/api/v1/suppliers/${ctx.supplierId}`);
    await step('customer detail', 'get', `/api/v1/customers/${ctx.customerId}`);
    await step('product list', 'get', '/api/v1/products');
    await step('supplier list', 'get', '/api/v1/suppliers');
    await step('customer list', 'get', '/api/v1/customers');
    for (const name of ['auth me', 'product detail', 'supplier detail', 'customer detail', 'product list']) {
      expectOk(name);
    }
  });

  it('forms: the same fields are required, with the same validation messages', async () => {
    if (!E2E_DB_ENABLED) return;
    const forms = [
      'products',
      'suppliers',
      'customers',
      'purchase-orders',
      'goods-receipts',
      'sales-orders',
      'goods-issues',
      'invoices',
      'payments',
      'stock-transfers',
    ];
    for (const form of forms) {
      await step(`empty form ${form}`, 'post', `/api/v1/${form}`, {});
      expect({ form, status: recorded[`empty form ${form}`].status }).toEqual({ form, status: 400 });
    }
  });

  it('purchase order to goods receipt', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = todayDateString();
    const po = await step('po create', 'post', '/api/v1/purchase-orders', {
      poDate: today,
      shopId: ctx.shopId,
      supplier: 'Baseline Supplier',
      items: [{ productId: ctx.productId, orderQty: 20, rate: 4 }],
    });
    await step('po confirm', 'post', `/api/v1/purchase-orders/${po.id}/confirm`);
    const gr = await step('gr create', 'post', '/api/v1/goods-receipts', {
      grDate: today,
      shopId: ctx.shopId,
      purchaseOrderId: po.id,
      supplierName: 'Baseline Supplier',
      items: [
        grLineItem({
          productId: ctx.productId,
          storageLocationId: ctx.storageLocationId,
          quantity: 20,
          purchaseRate: 4,
          expiryDate: '2099-01-01',
        }),
      ],
    });
    await step('gr post', 'post', `/api/v1/goods-receipts/${gr.id}/post`);
    await step('gr detail', 'get', `/api/v1/goods-receipts/${gr.id}`);
    const after = await step<{ lifecycleStatus: string }>('po detail', 'get', `/api/v1/purchase-orders/${po.id}`);
    await step('po list', 'get', '/api/v1/purchase-orders');
    await step('inventory after receipt', 'get', `/api/v1/reports/inventory?shop_id=${ctx.shopId}`);
    for (const name of ['po create', 'po confirm', 'gr create', 'gr post', 'gr detail', 'po detail']) expectOk(name);
    expect(after.lifecycleStatus).toBe('FULLY_RECEIVED');
  });

  it('sales order to invoice to payment', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = todayDateString();
    const so = await step('so create', 'post', '/api/v1/sales-orders', {
      shopId: ctx.shopId,
      orderDate: today,
      customerId: ctx.customerId,
      items: [{ productId: ctx.productId, quantity: 3, uom: 'PCS', unitPrice: 20, discountAmount: 1, taxRate: 0.18 }],
    });
    await step('so confirm', 'post', `/api/v1/sales-orders/${so.id}/confirm`);
    const gi = await step('gi create', 'post', '/api/v1/goods-issues', {
      giDate: today,
      shopId: ctx.shopId,
      issueReason: 'Baseline sale',
      items: [{ productId: ctx.productId, quantity: 3, uom: 'PCS' }],
    });
    await step('gi post', 'post', `/api/v1/goods-issues/${gi.id}/post`);
    const invoice = await step('invoice create', 'post', '/api/v1/invoices', {
      salesOrderId: so.id,
      customerId: ctx.customerId,
      shopId: ctx.shopId,
      totalValue: 69.62,
      invoiceDate: today,
      dueDate: '2099-01-01',
    });
    await step('payment create', 'post', '/api/v1/payments', {
      invoiceId: invoice.id,
      amount: 69.62,
      receiptDate: today,
      method: 'CASH',
    });
    await step('invoice detail', 'get', `/api/v1/invoices/${invoice.id}`);
    await step('so detail', 'get', `/api/v1/sales-orders/${so.id}`);
    await step('invoice list', 'get', '/api/v1/invoices');
    await step('payment list', 'get', '/api/v1/payments');
    for (const name of ['so create', 'so confirm', 'gi create', 'gi post', 'invoice create', 'payment create']) {
      expectOk(name);
    }
  });

  it('stock transfer between plants', async () => {
    if (!E2E_DB_ENABLED) return;
    const transfer = await step('transfer create', 'post', '/api/v1/stock-transfers', {
      fromShopId: ctx.shopId,
      toShopId: otherShopId,
      transferDate: todayDateString(),
      items: [{ productId: ctx.productId, quantity: 4, uom: 'PCS' }],
    });
    await step('transfer post', 'post', `/api/v1/stock-transfers/${transfer.id}/post`);
    await step('transfer detail', 'get', `/api/v1/stock-transfers/${transfer.id}`);
    await step('transfer list', 'get', '/api/v1/stock-transfers');
    await step('inventory source plant', 'get', `/api/v1/reports/inventory?shop_id=${ctx.shopId}`);
    await step('inventory target plant', 'get', `/api/v1/reports/inventory?shop_id=${otherShopId}`);
    for (const name of ['transfer create', 'transfer post', 'transfer detail']) expectOk(name);
  });

  it('compared every step the baseline recorded', () => {
    if (!E2E_DB_ENABLED || RECORD) return;
    expect(Object.keys(recorded).sort()).toEqual(Object.keys(baseline!.steps).sort());
  });
});
