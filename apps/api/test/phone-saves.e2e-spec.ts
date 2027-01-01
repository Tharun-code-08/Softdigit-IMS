import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

type Row = { id: string };
type Saved = { saved: boolean; kind?: string; id?: string };
type Refusal = { code: string; message: string; details?: { path: string; message: string }[] };

/**
 * What the phone app relies on over real HTTP: a send again under one key makes one record, the server says whether a
 * save with a key happened, refusals name the field, and the rules that are the phone app's alone leave others as they were.
 */
describe('Phone app: saving safely (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: WorkflowContext;
  let other: WorkflowContext;
  jest.setTimeout(180_000);

  const http = () => request(app.getHttpServer());
  const system = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);
  const ok = <T>(res: request.Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const refusal = (res: request.Response) => (res.body as { error: Refusal }).error;

  async function phoneSession(email: string) {
    const headers = { 'X-Client': 'mobile-app', 'X-Device-Id': `saves-${uniqueCode('D')}`, 'X-Device-Name': 'Pixel' };
    const { accessToken } = ok<{ accessToken: string }>(await http().post('/api/v1/auth/mobile/login').set(headers).send({ email, password: WORKFLOW_OWNER_PASSWORD }));
    const auth = { ...headers, Authorization: `Bearer ${accessToken}` };
    return {
      get: (path: string) => http().get(path).set(auth),
      post: (path: string, key?: string) => http().post(path).set({ ...auth, ...(key ? { 'X-Idempotency-Key': key } : {}) }),
    };
  }
  type Phone = Awaited<ReturnType<typeof phoneSession>>;
  let phone: Phone;

  /** Sends one create twice, then asks what the key made. */
  async function once(path: string, body: object, kind: string): Promise<string> {
    const key = randomUUID();
    const first = ok<Row>(await phone.post(path, key).send(body));
    const again = ok<Row>(await phone.post(path, key).send(body));
    expect(again.id).toBe(first.id);
    expect(ok<Saved>(await phone.get(`/api/v1/saves/${key}`))).toEqual({ saved: true, kind, id: first.id });
    return first.id;
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    a = await seedWorkflowMasterData(app);
    other = await seedWorkflowMasterData(app);
    phone = await phoneSession(a.user.email);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('a customer, a product and a day of the store are made once per key', async () => {
    if (!E2E_DB_ENABLED) return;
    const name = `Once ${uniqueCode('C')}`;
    await once('/api/v1/customers', { customerName: name, shopId: a.shopId }, 'customer');
    expect(await system(() => prisma.customer.count({ where: { shopId: a.shopId, customerName: name } }))).toBe(1);

    const code = uniqueCode('PH');
    await once('/api/v1/products', { productCode: code, description: code, uom: 'PCS', category: 'e2e', purchasePrice: 10, sellingPrice: 15, gstRate: 0, plants: [{ shopId: a.shopId, openingStock: 0 }] }, 'product');
    expect(await system(() => prisma.product.count({ where: { companyId: a.companyId, productCode: code } }))).toBe(1);

    await once('/api/v1/store-closings', { shopId: a.shopId }, 'store-day');
  });

  it('a customer return is made once per key', async () => {
    if (!E2E_DB_ENABLED) return;
    await once('/api/v1/returns/customer', { shopId: a.shopId, customerId: a.customerId, items: [{ productId: a.productId, quantity: 1, unitPrice: 10 }] }, 'customer-return');
    expect(await system(() => prisma.customerReturn.count({ where: { shopId: a.shopId } }))).toBe(1);
  });

  it('a damage report and a stock count are made once per key', async () => {
    if (!E2E_DB_ENABLED) return;
    const code = uniqueCode('DM');
    const product = ok<Row>(await authed(app, a.token).post('/api/v1/products').send({ productCode: code, description: code, uom: 'PCS', category: 'e2e', purchasePrice: 10, sellingPrice: 15, gstRate: 0, plants: [{ shopId: a.shopId, openingStock: 5 }] }));
    await once('/api/v1/damaged-stock', { damageDate: todayDateString(), shopId: a.shopId, productId: product.id, damagedQuantity: 1, reason: 'broken' }, 'damage-report');
    expect(await system(() => prisma.damagedStock.count({ where: { shopId: a.shopId, productId: product.id } }))).toBe(1);

    const approver = await system(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
      return prisma.user.create({ data: { name: 'Count approver', email: `count-${uniqueCode('A').toLowerCase()}@e2e.local`, passwordHash: await bcrypt.hash(WORKFLOW_OWNER_PASSWORD, 4), roleId: role.id, shopId: a.shopId, isActive: true } });
    });
    await once('/api/v1/stocktakes', { approvalAssigneeId: approver.id, productIds: [product.id], countType: 'PRODUCT' }, 'stock-count');
  });

  it('one person’s key tells another nothing, and an unused key reads the same', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = randomUUID();
    ok<Row>(await phone.post('/api/v1/customers', key).send({ customerName: `Mine ${uniqueCode('M')}`, shopId: a.shopId }));
    const theirs = await phoneSession(other.user.email);
    expect(ok<Saved>(await theirs.get(`/api/v1/saves/${key}`))).toEqual({ saved: false });
    expect(ok<Saved>(await phone.get(`/api/v1/saves/${randomUUID()}`))).toEqual({ saved: false });
  });

  it('two sends of one order at once make one order; other contents under its key are refused from the phone', async () => {
    if (!E2E_DB_ENABLED) return;
    const body = { shopId: a.shopId, poDate: todayDateString(), supplierId: a.supplierId, supplier: 'E2E Supplier', items: [{ productId: a.productId, orderQty: 2, rate: 10 }] };
    const key = randomUUID();
    const [one, two] = (await Promise.all([1, 2].map(() => phone.post('/api/v1/purchase-orders', key).send(body)))).map((res) => ok<Row>(res));
    expect(two.id).toBe(one.id);
    expect(ok<Saved>(await phone.get(`/api/v1/saves/${key}`))).toEqual({ saved: true, kind: 'purchase-order', id: one.id });
    const changed = { ...body, items: [{ productId: a.productId, orderQty: 3, rate: 10 }] };
    const refused = await phone.post('/api/v1/purchase-orders', key).send(changed);
    expect(refused.status).toBe(409);
    expect(refusal(refused).code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('other contents under an invoice’s key are refused from the phone and answered as before elsewhere', async () => {
    if (!E2E_DB_ENABLED) return;
    const body = { shopId: a.shopId, customerId: a.customerId, totalValue: 500, invoiceDate: todayDateString(), dueDate: todayDateString() };
    const key = randomUUID();
    const invoice = ok<Row>(await phone.post('/api/v1/invoices', key).send(body));
    expect((await phone.post('/api/v1/invoices', key).send({ ...body, totalValue: 600 })).status).toBe(409);
    const web = ok<Row>(await authed(app, a.token).post('/api/v1/invoices').set('X-Idempotency-Key', key).send({ ...body, totalValue: 600 }));
    expect(web.id).toBe(invoice.id);
  });

  it('refusals name the field for the phone app only', async () => {
    if (!E2E_DB_ENABLED) return;
    const fromPhone = await phone.post('/api/v1/customers').send({ shopId: a.shopId });
    const fromWeb = await authed(app, a.token).post('/api/v1/customers').send({ shopId: a.shopId });
    expect([fromPhone.status, fromWeb.status]).toEqual([400, 400]);
    expect(refusal(fromPhone).details?.map((d) => d.path)).toContain('customerName');
    expect(refusal(fromWeb).details).toBeUndefined();
    expect(refusal(fromPhone).message).toBe(refusal(fromWeb).message);
    expect(refusal(fromPhone).code).toBe(refusal(fromWeb).code);
  });

  it('lists the GST rates and filters customers by shop, with the shop’s name', async () => {
    if (!E2E_DB_ENABLED) return;
    const { rates } = ok<{ rates: number[] }>(await phone.get('/api/v1/products/gst-rates'));
    expect(rates).toEqual(expect.arrayContaining([0, 0.25, 3, 18, 40]));

    type Listed = { shopId: string; shop: { shopName: string } };
    const rows = ok<Listed[]>(await phone.get(`/api/v1/customers?shop_id=${a.shopId}`));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.shopId === a.shopId && Boolean(row.shop.shopName))).toBe(true);
    // Another company's shop holds nothing this person may see.
    expect(ok<Listed[]>(await phone.get(`/api/v1/customers?shop_id=${other.shopId}`))).toEqual([]);
  });
});
