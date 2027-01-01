import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { BUSINESS_TEMPLATE_KEY, GUEST_HOUSE_TEMPLATE } from '../src/common/business-template';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const PASSWORD = 'E2eUser@123';
const today = todayDateString();

/** A guest house gives the Supervisor role; the person works with stock and buying and meets no sales anywhere. */
describe('Guest house supervisor (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const workspace = async (template: string | null) => {
    const ctx = await seedWorkflowMasterData(app);
    if (template) {
      await TenantContext.runWithSystemAccess(() => prisma.companySetting.create({ data: { companyId: ctx.companyId, key: BUSINESS_TEMPLATE_KEY, value: template } }));
    }
    const owner = authed(app, ctx.token);
    return { ctx, owner };
  };

  it('gives the role only in a guest house', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [template, status] of [[GUEST_HOUSE_TEMPLATE, 201], [null, 403]] as const) {
      const { ctx, owner } = await workspace(template);
      const made = await owner.post('/api/v1/users').send({ name: 'Ravi', email: `sup-${uniqueCode('U').toLowerCase()}@e2e.local`, password: PASSWORD, roleId: 'SUPERVISOR', shopId: ctx.shopId });
      expect({ template, status: made.status }).toEqual({ template, status });
      const names = unwrap<{ name: string }[]>((await owner.get('/api/v1/users/roles/list')).body).map((role) => role.name);
      expect(names.includes('SUPERVISOR')).toBe(status === 201);
    }
  });

  it('opens stock and buying, and refuses everything about sales', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, owner } = await workspace(GUEST_HOUSE_TEMPLATE);
    const email = `sup-${uniqueCode('S').toLowerCase()}@e2e.local`;
    await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SUPERVISOR } });
      await prisma.user.create({ data: { name: 'Supervisor', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    const invoice = unwrap<{ id: string }>((await owner.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 500, invoiceDate: today, dueDate: today })).body);
    expect(invoice.id).toBeTruthy();
    const supervisor = authed(app, (await login(app, email, PASSWORD)).accessToken);

    const open = ['/shops', `/shops/${ctx.shopId}`, '/warehouse/inventory', '/reports/inventory', '/reports/low-stock', '/stocktakes', `/stocktakes/approvers?shop_id=${ctx.shopId}`, '/material-requests', '/material-requests/approvers', `/pos/menu/${ctx.shopId}`, `/pos/profiles?shopId=${ctx.shopId}`, `/pos/shifts?shopId=${ctx.shopId}`, '/products', '/suppliers', '/purchase-orders', '/goods-receipts', '/goods-issues', '/stock-transfers', '/damaged-stock'];
    const closed = [
      '/invoices', `/invoices/${invoice.id}`, `/documents/invoice/${invoice.id}/pdf`, `/documents/pos-bill/${invoice.id}/pdf`, '/credit-notes', '/payments', '/sales-orders', '/sales-quotations', '/customers',
      '/supplier-bills', '/supplier-payments', '/pos/day-summary', '/store-closings',
      '/dashboard/summary', '/dashboard/executive', '/alerts',
      '/reports/sales-summary', '/reports/sold-items', '/reports/product-profitability', '/reports/executive-summary', '/reports/shop-summary', '/reports/analytics/overview', '/reports/gst-summary', '/reports/stock-ledger',
      `/finance/suppliers/${ctx.supplierId}`, '/users',
    ];
    const answers = async (paths: string[]) => Object.fromEntries(await Promise.all(paths.map(async (path) => [path, (await supervisor.get(`/api/v1${path}`)).status] as const)));
    const all = (paths: string[], status: number) => Object.fromEntries(paths.map((path) => [path, status]));
    expect(await answers(open)).toEqual(all(open, 200));
    expect(await answers(closed)).toEqual(all(closed, 403));

    // They may raise a request and nothing that sells or changes a store.
    const request = await supervisor.post('/api/v1/material-requests').send({ shopId: ctx.shopId, purpose: 'PURCHASE', items: [{ productId: ctx.productId, quantity: 2 }] });
    expect({ status: request.status, body: request.status < 300 ? null : request.body }).toEqual({ status: 201, body: null });
    expect((await supervisor.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 10, invoiceDate: today })).status).toBe(403);
    expect((await supervisor.patch(`/api/v1/shops/${ctx.shopId}`).send({ shopName: 'Mine' })).status).toBe(403);

    // They order, and somebody else approves.
    const order = await supervisor.post('/api/v1/purchase-orders').send({ supplier: 'E2E Supplier', shopId: ctx.shopId, poDate: today, items: [{ productId: ctx.productId, orderQty: 2, rate: 10 }] });
    expect({ status: order.status, body: order.status < 300 ? null : order.body }).toEqual({ status: 201, body: null });
    expect((await supervisor.post(`/api/v1/purchase-orders/${unwrap<{ id: string }>(order.body).id}/confirm`).send({})).status).toBe(403);

    // The menus follow the same rules.
    const { modules } = unwrap<{ modules: Record<string, { usable: boolean }> }>((await supervisor.get('/api/v1/me/config')).body);
    expect(modules.warehouse.usable).toBe(true);
    for (const key of ['invoices', 'sales', 'customers', 'payments', 'reports']) expect({ key, usable: modules[key].usable }).toEqual({ key, usable: false });
  });

  it('bills a guest at the till and is told no total of the shift', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, owner } = await workspace(GUEST_HOUSE_TEMPLATE);
    const email = `sup-${uniqueCode('T').toLowerCase()}@e2e.local`;
    await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SUPERVISOR } });
      await prisma.user.create({ data: { name: 'Supervisor', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    const supervisor = authed(app, (await login(app, email, PASSWORD)).accessToken);
    const ok = (res: { status: number; body: unknown }) => {
      if (res.status >= 300) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
      return unwrap<Record<string, unknown>>(res.body as never);
    };
    // Any amount of money in an answer about the shift, by the name of its field.
    const figures = (shift: Record<string, unknown>) => Object.keys(shift).filter((key) => /sales|total|expected|variance|refund/i.test(key));
    const thali = { service: { description: 'Veg meals', unitPrice: 80, gstRate: 0, uom: 'NOS' }, quantity: 2 };

    const opened = ok(await supervisor.post('/api/v1/pos/shifts').send({ shopId: ctx.shopId, openingCash: 100 }));
    expect(figures(opened)).toEqual([]);
    const sale = ok(await supervisor.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, walkIn: true, lines: [thali], payments: [{ method: 'CASH', amount: 160 }] }));
    const bill = sale.invoice as { id: string; totalValue: string };
    expect(Number(bill.totalValue)).toBe(160);
    // The bill they just made is closed to them from now on.
    expect((await supervisor.get(`/api/v1/invoices/${bill.id}`)).status).toBe(403);

    const open = unwrap<Record<string, unknown>[]>((await supervisor.get(`/api/v1/pos/shifts?shopId=${ctx.shopId}`)).body);
    expect(open).toHaveLength(1);
    expect(figures(open[0])).toEqual([]);
    expect(figures(ok(await supervisor.get(`/api/v1/pos/shifts/${String(opened.id)}`)))).toEqual([]);

    // 10 short: they are not told, and the Owner sees it.
    const closed = ok(await supervisor.post(`/api/v1/pos/shifts/${String(opened.id)}/close`).send({ actualCash: 250 }));
    expect(closed.status).toBe('CLOSED');
    expect(figures(closed)).toEqual([]);
    expect(unwrap(((await supervisor.get(`/api/v1/pos/shifts?shopId=${ctx.shopId}&status=CLOSED`)).body))).toEqual([]);
    expect((await supervisor.get(`/api/v1/pos/shifts/${String(opened.id)}`)).status).toBe(404);
    const seen = ok(await owner.get(`/api/v1/pos/shifts/${String(opened.id)}`));
    expect([Number(seen.salesTotal), Number(seen.expectedCash), Number(seen.variance), seen.varianceReason]).toEqual([160, 260, -10, 'Counted without seeing the expected cash']);

    // Prices of the menu and the tills are not theirs to change.
    expect((await supervisor.put(`/api/v1/pos/menu/${ctx.shopId}`).send({ items: [], expectedVersion: 0 })).status).toBe(403);
    expect((await supervisor.post('/api/v1/pos/profiles').send({ name: 'Mine', shopId: ctx.shopId })).status).toBe(403);
  });
});
