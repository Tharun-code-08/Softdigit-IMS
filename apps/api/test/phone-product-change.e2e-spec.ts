import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { signStepUpPass } from '../src/common/auth/step-up';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

type Plant = { shopId: string; minStockLevel: number; maxStockLevel: number | null; reorderQty: number | null };
type Product = { id: string; productCode: string; description: string; sellingPrice: number; brand: string | null; plants: Plant[] };
type Refusal = { code: string; message: string; details?: { path: string; message: string }[] };

/** What the phone app needs to change a product and to add one by scanning, over real HTTP. */
describe('Phone app: changing a product (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  let website: ReturnType<typeof authed>;
  let otherShop: string;
  jest.setTimeout(180_000);

  const system = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);
  const ok = <T>(res: request.Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const refusal = (res: request.Response) => ({ status: res.status, ...(res.body as { error: Refusal }).error });

  /** A product of the website's form, kept in both shops unless told otherwise. */
  const addProduct = async (more: object = {}) =>
    ok<Product>(
      await website.post('/api/v1/products').send({
        description: 'Blue pen',
        uom: 'pcs',
        category: 'General',
        purchasePrice: 5,
        sellingPrice: 10,
        gstRate: 18,
        plants: [ctx.shopId, otherShop].map((shopId) => ({ shopId, openingStock: 0, minStockLevel: 5, maxStockLevel: 50, reorderQty: 20 })),
        ...more,
      }),
    );
  const read = async (id: string) => ok<Product>(await website.get(`/api/v1/products/${id}`));
  const levelsOf = (product: Product, shopId: string) => {
    const { minStockLevel, maxStockLevel, reorderQty } = product.plants.find((plant) => plant.shopId === shopId)!;
    return { minStockLevel, maxStockLevel, reorderQty };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
    website = authed(app, ctx.token);
    const tag = uniqueCode('PPC');
    otherShop = ok<{ id: string }>(
      await website.post('/api/v1/shops').send({ shopNumber: tag.slice(0, 20), shopName: `Town ${tag}`, address: 'Town Street', contactPerson: 'Town lead', mobile: '+919000000005', email: `town-${tag.toLowerCase()}@e2e.local` }),
    ).id;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('asks a phone to confirm it is you before a price changes, and nobody else', async () => {
    if (!E2E_DB_ENABLED) return;
    const product = await addProduct();
    const deviceId = `change-${uniqueCode('D')}`;
    const headers = { 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel' };
    const http = () => request(app.getHttpServer());
    const { accessToken } = ok<{ accessToken: string }>(await http().post('/api/v1/auth/mobile/login').set(headers).send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }));
    const pass = signStepUpPass(app.get(ConfigService), ctx.user.id, deviceId).token;
    const change = (body: object, extra: Record<string, string> = {}) =>
      http().patch(`/api/v1/products/${product.id}`).set({ ...headers, Authorization: `Bearer ${accessToken}`, ...extra }).send(body);

    ok(await change({ description: 'Black pen', brand: 'Cello' }));
    for (const body of [{ sellingPrice: 12 }, { purchasePrice: 6 }, { mrp: 15 }, { description: 'Red pen', mrp: null }]) {
      expect({ body, ...refusal(await change(body)) }).toMatchObject({ body, status: 403, code: 'STEP_UP_REQUIRED' });
    }
    expect(await read(product.id)).toMatchObject({ description: 'Black pen', brand: 'Cello', sellingPrice: 10 });

    ok(await change({ sellingPrice: 12, mrp: 15 }, { 'X-Step-Up': pass }));
    expect(await read(product.id)).toMatchObject({ sellingPrice: 12, mrp: 15 });
    ok(await website.patch(`/api/v1/products/${product.id}`).send({ sellingPrice: 13 }));
  });

  it('sets the levels of one shop and leaves the others alone', async () => {
    if (!E2E_DB_ENABLED) return;
    const product = await addProduct({ description: 'Notebook' });
    const levels = (shopId: string, body: object, api = website) => api.patch(`/api/v1/products/${product.id}/shops/${shopId}/levels`).send(body);

    expect(ok<Plant>(await levels(ctx.shopId, { minStockLevel: 8, maxStockLevel: null }))).toMatchObject({ shopId: ctx.shopId, minStockLevel: 8, maxStockLevel: null, reorderQty: 20 });
    const saved = await read(product.id);
    expect(levelsOf(saved, ctx.shopId)).toEqual({ minStockLevel: 8, maxStockLevel: null, reorderQty: 20 });
    expect(levelsOf(saved, otherShop)).toEqual({ minStockLevel: 5, maxStockLevel: 50, reorderQty: 20 });
    const entry = await system(() => prisma.auditLog.findFirst({ where: { entityId: product.id, action: 'UPDATE_PRODUCT' }, orderBy: { createdAt: 'desc' } }));
    expect(entry).toMatchObject({ oldValues: { minStockLevel: 5, maxStockLevel: 50 }, newValues: { minStockLevel: 8, maxStockLevel: null } });

    expect(refusal(await levels(otherShop, { minStockLevel: 51 }))).toMatchObject({
      status: 400,
      message: 'Max stock level must be greater than or equal to min stock level',
      details: [{ path: 'maxStockLevel' }],
    });
    const here = await addProduct({ description: 'Eraser', plants: [{ shopId: ctx.shopId, openingStock: 0 }] });
    expect(refusal(await website.patch(`/api/v1/products/${here.id}/shops/${otherShop}/levels`).send({ minStockLevel: 1 }))).toMatchObject({ status: 404, message: 'This product is not kept in this shop' });

    // Somebody of the other shop, in a company whose warehouse staff may edit products.
    const email = `levels-${uniqueCode('U').toLowerCase()}@e2e.local`;
    await system(async () => {
      await prisma.systemSetting.create({ data: { key: rolePermissionsKey(ctx.companyId), value: { WAREHOUSE_STAFF: ['company:read', 'shop:read', 'product:read', 'product:write'] } } });
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } });
      await prisma.user.create({ data: { name: 'Branch staff', email, passwordHash: await bcrypt.hash('E2eStaff@12345', 4), roleId: role.id, shopId: otherShop, isActive: true } });
    });
    const staff = authed(app, (await login(app, email, 'E2eStaff@12345')).accessToken);
    expect((await levels(ctx.shopId, { minStockLevel: 1 }, staff)).status).toBe(403);
    expect(ok<Plant>(await levels(otherShop, { reorderQty: 30 }, staff)).reorderQty).toBe(30);
  });

  it('gives a product without a code the next one of its category, also when two are added at once', async () => {
    if (!E2E_DB_ENABLED) return;
    ok(await website.post('/api/v1/product-categories').send({ name: 'Writing things', skuPrefix: 'PEN' }));
    const category = 'writing things';
    expect((await addProduct({ description: 'பேனா', category })).productCode).toBe('PEN001');
    const both = await Promise.all([addProduct({ description: 'Pencil', category }), addProduct({ description: 'Marker', category })]);
    expect(both.map((product) => product.productCode).sort()).toEqual(['PEN002', 'PEN003']);
    // No category of that name: its first letters, as before.
    expect((await addProduct({ category: 'Toys' })).productCode).toBe('TOY001');

    const key = randomUUID();
    const send = async () => ok<Product>(await website.post('/api/v1/products').set('X-Idempotency-Key', key).send({ description: 'Chalk', uom: 'pcs', category, purchasePrice: 1, sellingPrice: 2, plants: [{ shopId: ctx.shopId, openingStock: 0 }] }));
    const first = await send();
    expect(await send()).toMatchObject({ id: first.id, productCode: 'PEN004' });
    expect((await website.post('/api/v1/products').send({ productCode: '', description: 'Chalk', uom: 'pcs', category, purchasePrice: 1, sellingPrice: 2, plants: [{ shopId: ctx.shopId, openingStock: 0 }] })).status).toBe(400);
  });

  it('finds a product by its barcode and brand, and the scan says what the phone needs to know', async () => {
    if (!E2E_DB_ENABLED) return;
    const product = await addProduct({ description: 'Glue stick', brand: 'Fevicol', mrp: 25, expiryTracking: 'NONE' });
    const barcode = `890${String(Date.now()).slice(-10)}`;
    ok(await website.post(`/api/v1/barcodes/products/${product.id}`).send({ barcodeValue: barcode }));
    const found = async (search: string) => ok<Product[]>(await website.get('/api/v1/products').query({ search })).map((row) => row.id);
    expect(await found(barcode)).toEqual([product.id]);
    expect(await found(barcode.slice(0, 9))).toEqual([product.id]);
    expect(await found('fevicol')).toEqual([product.id]);
    // The end of a barcode is a number like any other: it finds nothing.
    expect(await found(barcode.slice(5))).toEqual([]);

    const scan = ok<{ found: boolean; product: Record<string, unknown> }>(await website.get('/api/v1/barcodes/lookup').query({ code: barcode }));
    expect(scan).toMatchObject({ found: true, product: { id: product.id, isTemplate: false, expiryTracking: 'NONE', thumbnailUrl: null } });
    expect(Number(scan.product.mrp)).toBe(25);
  });
});
