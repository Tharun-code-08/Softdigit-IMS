import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Attribute = { id: string; name: string; values: { id: string; value: string; code: string }[] };
type Variant = { id: string; productCode: string; description: string; sellingPrice: string; stock?: number; variantValues: { attribute: { name: string }; value: { value: string; sortOrder?: number } }[] };
type Variants = { created?: number; isTemplate: boolean; template: { id: string } | null; values: { attribute: { name: string }; value: { value: string } }[]; variants: Variant[] };

/** B3.2a: attributes, a template and the variants generated from it. */
describe('Item variants (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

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

  it('generates a size × colour matrix from a template, once, with its details, plants and units', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const size = ok<Attribute>(await api.post('/api/v1/product-attributes').send({ name: 'Size', values: [{ value: 'S' }, { value: 'M' }, { value: 'L' }] }));
    const colour = ok<Attribute>(await api.post('/api/v1/product-attributes').send({ name: 'Colour', values: [{ value: 'Red' }, { value: 'Navy blue', code: 'NV' }] }));
    expect(colour.values.map((v) => v.code)).toEqual(['RED', 'NV']);
    expect((await api.post('/api/v1/product-attributes').send({ name: 'Size', values: [] })).status).toBe(400);
    // The template comes in boxes of 12; its variants will too.
    const { units } = ok<{ units: { id: string; code: string }[] }>(await api.post('/api/v1/uoms/standard'));
    ok(await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: units.find((u) => u.code === 'BOX')!.id, factor: 12 }] }));

    const sizes = size.values.filter((v) => v.value !== 'L').map((v) => v.id);
    const generated = ok<Variants>(await api.post(`/api/v1/products/${ctx.productId}/variants/generate`).send({ attributes: [{ attributeId: size.id, valueIds: sizes }, { attributeId: colour.id, valueIds: colour.values.map((v) => v.id) }] }));
    expect(generated.created).toBe(4);
    expect(generated.isTemplate).toBe(true);
    expect(generated.variants.map((v) => v.productCode.split('-').slice(-2).join('-')).sort()).toEqual(['M-NV', 'M-RED', 'S-NV', 'S-RED']);
    const sRed = generated.variants.find((v) => v.productCode.endsWith('-S-RED'))!;
    expect(sRed.description).toMatch(/\((S, Red|Red, S)\)$/);
    expect(sRed.sellingPrice).toBe('19.99');

    // Each variant is an ordinary product of the template's plants, in boxes too, pointing back at it.
    const variant = ok<Variants>(await api.get(`/api/v1/products/${sRed.id}/variants`));
    expect(variant).toMatchObject({ isTemplate: false, template: { id: ctx.productId } });
    expect(variant.values.map((v) => `${v.attribute.name}=${v.value.value}`).sort()).toEqual(['Colour=Red', 'Size=S']);
    const asCompany = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    const row = await asCompany(() => prisma.product.findUniqueOrThrow({ where: { id: sRed.id }, select: { plants: { select: { shopId: true } }, units: { select: { factor: true } } } }));
    expect(row.plants.map((p) => p.shopId)).toEqual([ctx.shopId]);
    expect(row.units.map((u) => u.factor.toString())).toEqual(['12']);

    // Adding L makes only the two L variants; running it again makes none.
    const all = size.values.map((v) => v.id);
    const more = ok<Variants>(await api.post(`/api/v1/products/${ctx.productId}/variants/generate`).send({ attributes: [{ attributeId: size.id, valueIds: all }, { attributeId: colour.id, valueIds: colour.values.map((v) => v.id) }] }));
    expect(more.created).toBe(2);
    expect(more.variants).toHaveLength(6);
    expect(ok<Variants>(await api.post(`/api/v1/products/${ctx.productId}/variants/generate`).send({ attributes: [{ attributeId: size.id, valueIds: all }, { attributeId: colour.id, valueIds: colour.values.map((v) => v.id) }] })).created).toBe(0);

    // Other attributes, a variant's own variants, and a used value or attribute are refused.
    expect((await api.post(`/api/v1/products/${ctx.productId}/variants/generate`).send({ attributes: [{ attributeId: size.id, valueIds: all }] })).status).toBe(400);
    expect((await api.post(`/api/v1/products/${sRed.id}/variants/generate`).send({ attributes: [{ attributeId: size.id, valueIds: all }] })).status).toBe(400);
    expect((await api.delete(`/api/v1/product-attributes/values/${size.values[0].id}`)).status).toBe(400);
    expect((await api.delete(`/api/v1/product-attributes/${colour.id}`)).status).toBe(400);
    // An unused value can go.
    const extra = ok<Attribute>(await api.post(`/api/v1/product-attributes/${size.id}/values`).send({ values: [{ value: 'XL' }] }));
    ok(await api.delete(`/api/v1/product-attributes/values/${extra.values.find((v) => v.value === 'XL')!.id}`));
  });

  it("gives the grid each variant's stock, and lists can leave variants out (B3.2b)", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const size = ok<Attribute>(await api.post('/api/v1/product-attributes').send({ name: 'Size', values: [{ value: 'S' }, { value: 'M' }] }));
    const { variants } = ok<Variants>(await api.post(`/api/v1/products/${ctx.productId}/variants/generate`).send({ attributes: [{ attributeId: size.id, valueIds: size.values.map((v) => v.id) }] }));
    const small = variants.find((v) => v.productCode.endsWith('-S'))!;
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Variant Supplier',
        items: [grLineItem({ productId: small.id, storageLocationId: ctx.storageLocationId, quantity: 7, purchaseRate: 5 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));

    const grid = ok<Variants>(await api.get(`/api/v1/products/${ctx.productId}/variants?shop_id=${ctx.shopId}`));
    expect(Object.fromEntries(grid.variants.map((v) => [v.productCode.split('-').pop(), v.stock]))).toEqual({ S: 7, M: 0 });
    expect(grid.variants[0].variantValues[0].value.sortOrder).toEqual(expect.any(Number));
    // Across the person's shops too.
    expect(ok<Variants>(await api.get(`/api/v1/products/${ctx.productId}/variants`)).variants.find((v) => v.id === small.id)!.stock).toBe(7);
    expect((await api.get(`/api/v1/products/${ctx.productId}/variants?shop_id=not-a-uuid`)).status).toBe(400);

    // The till lists the template and leaves its variants out; a plain list (and a search) keeps them.
    const codes = async (query: string) => ok<{ productCode: string }[]>(await api.get(`/api/v1/products?shop_id=${ctx.shopId}&limit=50${query}`)).map((p) => p.productCode).sort();
    const template = (await codes('')).find((c) => !c.endsWith('-S') && !c.endsWith('-M'))!;
    expect(await codes('&hide_variants=true')).toEqual([template]);
    expect(await codes('')).toEqual([template, `${template}-M`, `${template}-S`].sort());
  });

  it('totals the variants sold under their template in the template sales report (B3.2c)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const size = ok<Attribute>(await api.post('/api/v1/product-attributes').send({ name: 'Size', values: [{ value: 'S' }, { value: 'M' }] }));
    const { variants } = ok<Variants>(await api.post(`/api/v1/products/${ctx.productId}/variants/generate`).send({ attributes: [{ attributeId: size.id, valueIds: size.values.map((v) => v.id) }] }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Variant Supplier',
        items: variants.map((v) => grLineItem({ productId: v.id, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 5 })),
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    // A till sale of 2 S and 1 M (the first call says the total the payment must match).
    const lines = variants.map((v) => ({ productId: v.id, quantity: v.productCode.endsWith('-S') ? 2 : 1 }));
    const probe = await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: 0.01 }] });
    const total = Number(JSON.stringify(probe.body).match(/invoice total \(([\d.]+)\)/)?.[1]);
    ok(await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines, payments: [{ method: 'CASH', amount: total }] }));

    type Report = { data: { groupBy: string; items: { dimension: string; units_sold: string }[]; pagination: { totalCount: number } } };
    const report = async (type: string) => ok<Report>(await api.get(`/api/v1/reports/enterprise?type=${type}&shop_id=${ctx.shopId}`)).data;
    const byTemplate = await report('template-sales');
    expect(byTemplate.groupBy).toBe('template');
    expect(byTemplate.pagination.totalCount).toBe(1);
    expect(byTemplate.items).toHaveLength(1);
    expect(byTemplate.items[0].dimension).not.toMatch(/-S |-M /);
    expect(Number(byTemplate.items[0].units_sold)).toBe(3);
    const byProduct = await report('product-sales');
    expect(byProduct.pagination.totalCount).toBe(2);
    expect(byProduct.items.map((i) => Number(i.units_sold)).sort()).toEqual([1, 2]);
  });

  it("keeps each company's attributes and variants to itself", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    const size = ok<Attribute>(await apiA.post('/api/v1/product-attributes').send({ name: 'Size', values: [{ value: 'S' }] }));
    expect(ok<Attribute[]>(await apiB.get('/api/v1/product-attributes'))).toEqual([]);
    expect((await apiB.post(`/api/v1/products/${b.productId}/variants/generate`).send({ attributes: [{ attributeId: size.id, valueIds: size.values.map((v) => v.id) }] })).status).toBe(400);
    expect((await apiB.get(`/api/v1/products/${a.productId}/variants`)).status).toBe(404);
    const rows = await prisma.$queryRaw<{ relname: string; protected: boolean }[]>`SELECT relname, (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname IN ('product_attributes', 'product_attribute_values', 'product_variant_values') ORDER BY relname`;
    expect(rows.every((r) => r.protected)).toBe(true);
    expect(rows).toHaveLength(3);
  });
});
