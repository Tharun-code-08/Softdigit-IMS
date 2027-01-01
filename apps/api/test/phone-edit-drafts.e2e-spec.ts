import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { PRICES_INCLUDE_TAX_KEY } from '../src/common/gst/prices-include-tax';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, tomorrowDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Order = {
  id: string; status: string; updatedAt: string; expectedDate: string | null; remarks: string | null; totalValue: string; totalCgst: string; totalSgst: string; totalIgst: string;
  placeOfSupply: string | null; items: { quantity: string; cgstRate: string; igstRate: string }[];
};
type Quote = { id: string; status: string; updatedAt: string; totalValue: string; remarks: string | null; items: { quantity: string; unitPrice: string }[] };
type Po = { id: string; status: string; updatedAt: string; totalValue: number; items: { orderQty: number }[] };
type Preview = { pricesIncludeTax?: boolean; lines: { lineValue: string }[]; totals: { totalValue: string } };
type Terms = { terms: { id: string; name: string }[] };

const num = (v: string | number | null | undefined) => Number(v ?? 0).toFixed(2);
const addDays = (day: string, days: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The phone changes drafts of orders, quotations and purchase orders: what it does not send stays as it was, the preview
 * is what is then saved, and a draft that somebody else confirmed or changed meanwhile is left alone. People who make
 * bills choose payment terms without reading the books.
 */
describe('Phone: changing drafts, and payment terms (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const refusal = (res: Response) => ({ status: res.status, code: (res.body as { error?: { code?: string } }).error?.code });
  const CHANGED = { status: 409, code: 'RECORD_CHANGED' };
  const updatesOf = (entityType: string, entityId: string) => asSystem(() => prisma.auditLog.findMany({ where: { entityType, entityId, action: 'UPDATE' }, orderBy: { createdAt: 'asc' } }));

  /** Somebody bound to one shop, who may make sales documents there and reads nothing of the books. */
  async function clerk(ctx: WorkflowContext, shopId: string) {
    const email = `${uniqueCode('clerk').toLowerCase()}@e2e.local`;
    await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
      const permissions = [...new Set([...(role.permissions as string[]), 'shop:write'])];
      await prisma.systemSetting.upsert({ where: { key: rolePermissionsKey(ctx.companyId) }, create: { key: rolePermissionsKey(ctx.companyId), value: { SALES: permissions } }, update: { value: { SALES: permissions } } });
      await prisma.user.create({ data: { name: 'Clerk', email, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId: role.id, shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, 'E2eUser@123')).accessToken);
  }

  const secondShop = (ctx: WorkflowContext) =>
    asSystem(() => prisma.shop.create({ data: { companyId: ctx.companyId, shopNumber: uniqueCode('S2').slice(0, 20), shopName: 'Second shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${uniqueCode('s2').toLowerCase()}@e2e.local` } }));

  it("changes a draft order with the product's GST, on the order's own price basis, as its preview said", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { gstRate: 18 } }));
    const made = ok<Order>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, customerId: ctx.customerId, orderDate: todayDateString(), expectedDate: tomorrowDateString(), remarks: 'Call first', items: [{ productId: ctx.productId, quantity: 2, unitPrice: 100 }] }),
    );
    expect(num(made.totalValue)).toBe('236.00');

    // The company turns to prices with GST in them: this order keeps its own way.
    await asSystem(() =>
      prisma.companySetting.upsert({
        where: { companyId_key: { companyId: ctx.companyId, key: PRICES_INCLUDE_TAX_KEY } },
        create: { companyId: ctx.companyId, key: PRICES_INCLUDE_TAX_KEY, value: 'true' },
        update: { value: 'true' },
      }),
    );
    const fresh = ok<Preview>(await api.post('/api/v1/sales-orders/preview').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 2, unitPrice: 100 }] }));
    expect([fresh.pricesIncludeTax, num(fresh.totals.totalValue)]).toEqual([true, '200.00']);
    const order =ok<Order>(await api.get(`/api/v1/sales-orders/${made.id}`));
    const unchanged = ok<Preview>(await api.post(`/api/v1/sales-orders/${order.id}/preview`).send({}));
    expect([unchanged.pricesIncludeTax, num(unchanged.totals.totalValue)]).toEqual([false, '236.00']);

    // A line as the phone sends it, without any rate.
    const change = { items: [{ productId: ctx.productId, quantity: 3, unitPrice: 100 }] };
    const preview = ok<Preview>(await api.post(`/api/v1/sales-orders/${order.id}/preview`).send(change));
    expect(num(ok<Order>(await api.get(`/api/v1/sales-orders/${order.id}`)).totalValue)).toBe('236.00');
    const saved = ok<Order>(await api.patch(`/api/v1/sales-orders/${order.id}`).set('If-Unmodified-Since', order.updatedAt).send(change));
    expect([num(saved.totalValue), num(saved.totalCgst), num(saved.totalSgst)]).toEqual(['354.00', '27.00', '27.00']);
    expect(num(preview.totals.totalValue)).toBe(num(saved.totalValue));
    expect(saved).toMatchObject({ remarks: 'Call first' });
    expect(saved.expectedDate?.slice(0, 10)).toBe(tomorrowDateString());

    // The same form again: it was opened with the order of before.
    expect(refusal(await api.patch(`/api/v1/sales-orders/${order.id}`).set('If-Unmodified-Since', order.updatedAt).send({ remarks: 'Late' }))).toEqual(CHANGED);
    // From the order as it is now it goes through, and an emptied date is emptied.
    const again = ok<Order>(await api.patch(`/api/v1/sales-orders/${order.id}`).set('If-Unmodified-Since', saved.updatedAt).send({ expectedDate: null }));
    expect(again).toMatchObject({ expectedDate: null, remarks: 'Call first' });
    expect(num(again.totalValue)).toBe('354.00');
    expect((await api.patch(`/api/v1/sales-orders/${order.id}`).set('If-Unmodified-Since', 'yesterday').send({ remarks: 'x' })).status).toBe(400);
  });

  it('leaves an order alone that was confirmed meanwhile, and one of another shop or company', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const order = ok<Order>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 2, unitPrice: 100 }] }));
    const change = { items: [{ productId: ctx.productId, quantity: 9, unitPrice: 100 }] };

    const elsewhere = await clerk(ctx, (await secondShop(ctx)).id);
    expect((await elsewhere.patch(`/api/v1/sales-orders/${order.id}`).send(change)).status).toBe(403);
    expect((await elsewhere.post(`/api/v1/sales-orders/${order.id}/preview`).send(change)).status).toBe(403);
    const stranger = authed(app, (await seedWorkflowMasterData(app)).token);
    expect((await stranger.patch(`/api/v1/sales-orders/${order.id}`).send(change)).status).toBe(404);
    expect((await stranger.post(`/api/v1/sales-orders/${order.id}/preview`).send(change)).status).toBe(404);

    ok(await api.post(`/api/v1/sales-orders/${order.id}/confirm`));
    expect(refusal(await api.patch(`/api/v1/sales-orders/${order.id}`).set('If-Unmodified-Since', order.updatedAt).send(change))).toEqual(CHANGED);
    // The website sends no time and is told why, as before.
    expect((await api.patch(`/api/v1/sales-orders/${order.id}`).send(change)).status).toBe(400);
    expect((await api.post(`/api/v1/sales-orders/${order.id}/preview`).send(change)).status).toBe(400);
    expect(ok<Order>(await api.get(`/api/v1/sales-orders/${order.id}`))).toMatchObject({ status: 'CONFIRMED', items: [expect.objectContaining({ quantity: '2' })] });
  });

  it('lets only one of two edits of the same order through', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const order = ok<Order>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, unitPrice: 10 }] }));
    const edits = await Promise.all([2, 3].map((quantity) => api.patch(`/api/v1/sales-orders/${order.id}`).set('If-Unmodified-Since', order.updatedAt).send({ items: [{ productId: ctx.productId, quantity, unitPrice: 10 }] })));
    expect(edits.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(ok<Order>(await api.get(`/api/v1/sales-orders/${order.id}`)).items).toHaveLength(1);
  });

  it('supplies an order for another customer where they are', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await asSystem(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: '33AAACH7409R1Z8' } }));
    const code = uniqueCode('FAR');
    const far = ok<{ id: string }>(await api.post('/api/v1/customers').send({ customerCode: code, customerName: `Far ${code}`, email: `${code.toLowerCase()}@e2e.local`, phone: '+919800000001', state: 'Karnataka', shopId: ctx.shopId }));
    const order = ok<Order>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, unitPrice: 100, cgstRate: 9, sgstRate: 9 }] }));
    expect([order.placeOfSupply, num(order.totalCgst), num(order.totalIgst)]).toEqual(['33', '9.00', '0.00']);

    // Only the customer is changed; the lines keep their 18%.
    const moved = ok<Order>(await api.patch(`/api/v1/sales-orders/${order.id}`).send({ customerId: far.id }));
    expect([moved.placeOfSupply, num(moved.totalCgst), num(moved.totalIgst), num(moved.totalValue)]).toEqual(['29', '0.00', '18.00', '118.00']);
  });

  it('changes a draft quotation and one the customer wants cheaper, and writes it down', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const made = ok<{ id: string }>(await api.post('/api/v1/sales-quotations').send({ customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 2, unitPrice: 100 }] }));
    const quote = ok<Quote>(await api.get(`/api/v1/sales-quotations/${made.id}`));
    expect(num(ok<Preview>(await api.post(`/api/v1/sales-quotations/${quote.id}/preview`).send({ remarks: 'x' })).totals.totalValue)).toBe('200.00');

    const change = { items: [{ productId: ctx.productId, quantity: 2, unitPrice: 90 }] };
    expect(num(ok<Preview>(await api.post(`/api/v1/sales-quotations/${quote.id}/preview`).send(change)).totals.totalValue)).toBe('180.00');
    const saved = ok<Quote>(await api.patch(`/api/v1/sales-quotations/${quote.id}`).set('If-Unmodified-Since', quote.updatedAt).send(change));
    expect(num(saved.totalValue)).toBe('180.00');
    expect(refusal(await api.patch(`/api/v1/sales-quotations/${quote.id}`).set('If-Unmodified-Since', quote.updatedAt).send({ remarks: 'Late' }))).toEqual(CHANGED);
    const [line, ...more] = await updatesOf('SALES_QUOTATION', quote.id);
    expect(more).toEqual([]);
    expect(line).toMatchObject({ oldValues: { totalValue: '200' }, newValues: { totalValue: '180', itemCount: 1 } });

    await asSystem(() => prisma.salesQuotationHeader.update({ where: { id: quote.id }, data: { status: 'USER_REQUESTED', customerRequestedTotal: 150 } }));
    const asked = ok<Quote>(await api.get(`/api/v1/sales-quotations/${quote.id}`));
    const lower = ok<Quote>(await api.patch(`/api/v1/sales-quotations/${quote.id}`).set('If-Unmodified-Since', asked.updatedAt).send({ items: [{ productId: ctx.productId, quantity: 2, unitPrice: 75 }] }));
    expect([lower.status, num(lower.totalValue)]).toEqual(['USER_REQUESTED', '150.00']);

    await asSystem(() => prisma.salesQuotationHeader.update({ where: { id: quote.id }, data: { status: 'ACCEPTED' } }));
    expect(refusal(await api.patch(`/api/v1/sales-quotations/${quote.id}`).set('If-Unmodified-Since', lower.updatedAt).send(change))).toEqual(CHANGED);
    expect((await api.patch(`/api/v1/sales-quotations/${quote.id}`).send(change)).status).toBe(400);
    expect((await api.post(`/api/v1/sales-quotations/${quote.id}/preview`).send(change)).status).toBe(400);
    expect(num(ok<Quote>(await api.get(`/api/v1/sales-quotations/${quote.id}`)).totalValue)).toBe('150.00');
  });

  it('changes a draft purchase order more than once, and keeps why one was cancelled', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const body = { poDate: todayDateString(), shopId: ctx.shopId, supplier: 'Draft Supplier', items: [{ productId: ctx.productId, orderQty: 2, rate: 10 }] };
    const made = ok<{ id: string }>(await api.post('/api/v1/purchase-orders').send(body));
    const first = ok<Po>(await api.get(`/api/v1/purchase-orders/${made.id}`));
    const edit = (since: string, orderQty: number) => api.patch(`/api/v1/purchase-orders/${made.id}`).set('If-Unmodified-Since', since).send({ items: [{ productId: ctx.productId, orderQty, rate: 10 }] });

    ok(await edit(first.updatedAt, 3));
    // The database writes the time of a change to the microsecond, the answer gives milliseconds: it still fits.
    const second = ok<Po>(await api.get(`/api/v1/purchase-orders/${made.id}`));
    ok(await edit(second.updatedAt, 4));
    expect(refusal(await edit(first.updatedAt, 5))).toEqual(CHANGED);
    const third = ok<Po>(await api.get(`/api/v1/purchase-orders/${made.id}`));
    expect(third.items.map((item) => item.orderQty)).toEqual([4]);

    expect((await api.post(`/api/v1/purchase-orders/${made.id}/cancel`).send({ reason: 'x' })).status).toBe(400);
    expect(ok<Po>(await api.post(`/api/v1/purchase-orders/${made.id}/cancel`).send({ reason: 'Supplier is out of stock' })).status).toBe('CANCELLED');
    const reasonOf = async (id: string) => ((await updatesOf('PURCHASE_ORDER', id)).at(-1)?.newValues as { reason?: string } | undefined)?.reason;
    expect(await reasonOf(made.id)).toBe('Supplier is out of stock');
    expect(refusal(await edit(third.updatedAt, 5))).toEqual(CHANGED);
    expect((await api.patch(`/api/v1/purchase-orders/${made.id}`).send({ remarks: 'x' })).status).toBe(400);

    // Without a body, as the website and older apps cancel.
    const other = ok<{ id: string }>(await api.post('/api/v1/purchase-orders').send(body));
    expect(ok<Po>(await api.post(`/api/v1/purchase-orders/${other.id}/cancel`)).status).toBe('CANCELLED');
    expect(await reasonOf(other.id)).toBe('cancel');
  });

  it('keeps the lines of a purchase order in the order they were entered, as the GST of each goes by its place', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const lines = (rates: number[]) => rates.map((rate) => ({ productId: ctx.productId, orderQty: 1, rate }));
    const { id } = ok<{ id: string }>(await api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: 'Draft Supplier', items: lines([30, 10, 20]) }));
    type Lines = { id: string; items: { rate: number }[] };
    /** On its page, and in the list, from which the website changes it. */
    const shown = async () => {
      const listed = ok<Lines[]>(await api.get('/api/v1/purchase-orders').query({ shop_id: ctx.shopId })).find((po) => po.id === id);
      return [ok<Lines>(await api.get(`/api/v1/purchase-orders/${id}`)), listed].map((po) => po?.items.map(({ rate }) => rate));
    };
    /** Each has a time of its own. The first is then written once more, which can move it behind the others in the database. */
    const moveFirst = () => asSystem(async () => {
      const kept = await prisma.purchaseOrderItem.findMany({ where: { poHeaderId: id }, orderBy: { createdAt: 'asc' } });
      expect(new Set(kept.map(({ createdAt }) => createdAt.getTime())).size).toBe(kept.length);
      await prisma.purchaseOrderItem.update({ where: { id: kept[0].id }, data: { minStock: 1 } });
    });

    await moveFirst();
    expect(await shown()).toEqual([[30, 10, 20], [30, 10, 20]]);
    ok(await api.patch(`/api/v1/purchase-orders/${id}`).send({ items: lines([20, 30, 10, 40]) }));
    await moveFirst();
    expect(await shown()).toEqual([[20, 30, 10, 40], [20, 30, 10, 40]]);
  });

  it('offers payment terms to those who make bills, and says when an invoice will be due', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const counter = await clerk(ctx, ctx.shopId);
    expect(ok<Terms>(await counter.get('/api/v1/invoices/payment-terms'))).toEqual({ terms: [] });

    await activateBooks(app, ctx);
    expect((await counter.get('/api/v1/accounting/payment-terms')).status).toBe(403);
    const { terms } = ok<Terms>(await counter.get('/api/v1/invoices/payment-terms'));
    expect(ok<Terms>(await counter.get('/api/v1/supplier-bills/payment-terms')).terms).toEqual(terms);
    const named = (name: string) => terms.find((t) => t.name === name)!;
    expect(Object.keys(named('Net 30')).sort()).toEqual(['id', 'name']);

    const today = todayDateString();
    const bill = { shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ description: 'Repair', quantity: 1, unitPrice: 100, gstRate: 18 }] };
    const due = async (body: object) => ok<{ dueDate: string | null }>(await counter.post('/api/v1/invoices/preview').send(body)).dueDate?.slice(0, 10) ?? null;
    expect(await due(bill)).toBeNull();
    expect(await due({ ...bill, paymentTermsTemplateId: named('Net 30').id })).toBe(addDays(today, 30));
    expect(await due({ ...bill, paymentTermsTemplateId: named('Net 30').id, dueDate: addDays(today, 5) })).toBe(addDays(today, 5));
    expect(await asSystem(() => prisma.paymentSchedule.count({ where: { companyId: ctx.companyId } }))).toBe(0);
    const invoice = ok<{ dueDate: string }>(await counter.post('/api/v1/invoices').send({ ...bill, paymentTermsTemplateId: named('Net 30').id }));
    expect(invoice.dueDate.slice(0, 10)).toBe(addDays(today, 30));

    // A walk-in sale is worked out as well once the books are on, by the walk-in customer's terms.
    const { customerId: _, ...walkIn } = bill;
    expect(await due({ ...walkIn, walkIn: true, walkInName: 'Ravi', paymentTermsTemplateId: named('Net 15').id })).toBe(addDays(today, 15));

    // Terms no longer in use are not offered, and refused before saving.
    const net15 = named('Net 15');
    ok(await api.put(`/api/v1/accounting/payment-terms/${net15.id}`).send({ name: 'Net 15', isActive: false, items: [{ portionPercent: 100, creditDays: 15 }] }));
    expect(ok<Terms>(await counter.get('/api/v1/invoices/payment-terms')).terms.map((t) => t.name)).not.toContain('Net 15');
    expect((await counter.post('/api/v1/invoices/preview').send({ ...bill, paymentTermsTemplateId: net15.id })).status).toBe(400);
  });
});
