import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Uom = { id: string; code: string; name: string; wholeNumber: boolean; isActive: boolean };
type ProductUnits = { productId: string; stockUnit: string; units: { uomId: string; factor: string; isPurchaseDefault: boolean; isSalesDefault: boolean; uom: Uom }[] };

/** B3.1a: a company's units of measure, and the other units a product is bought or sold in. */
describe('Units of measure (e2e)', () => {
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

  it('adds the standard units and those in use, and keeps a product’s box of 12 pieces', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    expect(ok<Uom[]>(await api.get('/api/v1/uoms'))).toEqual([]);
    const added = ok<{ added: number; units: Uom[] }>(await api.post('/api/v1/uoms/standard'));
    const codes = added.units.map((u) => u.code);
    // The fixture product is kept in PCS (a standard unit); the standard set comes once.
    expect(codes).toEqual(expect.arrayContaining(['PCS', 'BOX', 'KGS', 'GMS']));
    expect(ok<{ added: number }>(await api.post('/api/v1/uoms/standard')).added).toBe(0);
    const custom = ok<Uom>(await api.post('/api/v1/uoms').send({ code: 'tray', name: 'Tray of 30', wholeNumber: true }));
    expect(custom.code).toBe('TRAY');
    expect((await api.post('/api/v1/uoms').send({ code: 'TRAY', name: 'Again' })).status).toBe(400);

    const box = added.units.find((u) => u.code === 'BOX')!;
    const units = ok<ProductUnits>(await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: box.id, factor: 12, isPurchaseDefault: true }, { uomId: custom.id, factor: 30, isSalesDefault: true }] }));
    expect(units.stockUnit).toBe('PCS');
    expect(units.units.map((u) => [u.uom.code, u.factor, u.isPurchaseDefault, u.isSalesDefault])).toEqual([
      ['BOX', '12', true, false],
      ['TRAY', '30', false, true],
    ]);
    // Pieces are whole, so half a box of pieces can't be; and the stock unit isn't another unit.
    expect((await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: box.id, factor: 12.5 }] })).status).toBe(400);
    const pcs = added.units.find((u) => u.code === 'PCS')!;
    expect((await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: pcs.id, factor: 1 }] })).status).toBe(400);
    // A unit a product uses can be switched off but not deleted from under it.
    ok(await api.patch(`/api/v1/uoms/${custom.id}`).send({ isActive: false }));
    expect(ok<ProductUnits>(await api.get(`/api/v1/products/${ctx.productId}/units`)).units).toHaveLength(2);
    // Replacing the set with none clears it.
    expect(ok<ProductUnits>(await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [] })).units).toEqual([]);
  });

  it("keeps each company's units and product units to itself", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    const { units } = ok<{ units: Uom[] }>(await apiA.post('/api/v1/uoms/standard'));
    const box = units.find((u) => u.code === 'BOX')!;
    ok(await apiA.put(`/api/v1/products/${a.productId}/units`).send({ units: [{ uomId: box.id, factor: 6 }] }));
    expect(ok<Uom[]>(await apiB.get('/api/v1/uoms'))).toEqual([]);
    expect((await apiB.get(`/api/v1/products/${a.productId}/units`)).status).toBe(404);
    expect((await apiB.patch(`/api/v1/uoms/${box.id}`).send({ name: 'Taken' })).status).toBe(404);
    // B's product can't use A's unit.
    expect((await apiB.put(`/api/v1/products/${b.productId}/units`).send({ units: [{ uomId: box.id, factor: 6 }] })).status).toBe(400);
    const asB = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    expect(await asB(() => prisma.uom.findUnique({ where: { id: box.id } }))).toBeNull();
    expect(await asB(() => prisma.productUom.findMany({ where: { productId: a.productId } }))).toEqual([]);
    const rows = await prisma.$queryRaw<{ relname: string; protected: boolean }[]>`SELECT relname, (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname IN ('uoms', 'product_uoms') ORDER BY relname`;
    expect(rows).toEqual([
      { relname: 'product_uoms', protected: true },
      { relname: 'uoms', protected: true },
    ]);
  });

  it('puts barcodes on a unit: scanning one is a box, a box barcode is never primary, and the unit stays while it has one (B3.1d)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { units } = ok<{ units: Uom[] }>(await api.post('/api/v1/uoms/standard'));
    const box = units.find((u) => u.code === 'BOX')!;
    const ctn = units.find((u) => u.code === 'CTN')!;
    ok(await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: box.id, factor: 12 }] }));

    const code = `BOX${Date.now()}`;
    const attached = ok<{ uomId: string; isPrimary: boolean }>(await api.post(`/api/v1/barcodes/products/${ctx.productId}`).send({ barcodeValue: code, uomId: box.id, isPrimary: true }));
    expect(attached).toMatchObject({ uomId: box.id, isPrimary: false });
    // A unit the product doesn't come in is refused.
    expect((await api.post(`/api/v1/barcodes/products/${ctx.productId}`).send({ barcodeValue: `${code}X`, uomId: ctn.id })).status).toBe(400);

    const scanned = ok<{ found: boolean; unit: { code: string; factor: number } | null; product: { id: string } }>(await api.get('/api/v1/barcodes/lookup').query({ code }));
    expect(scanned).toMatchObject({ found: true, unit: { code: 'BOX', factor: 12 }, product: { id: ctx.productId } });

    const generated = ok<{ barcode: string; uomId: string }>(await api.post(`/api/v1/barcodes/products/${ctx.productId}/generate`).send({ uomId: box.id }));
    expect(generated.barcode).toMatch(/-BOX$/);
    expect(ok<{ id: string }>(await api.post(`/api/v1/barcodes/products/${ctx.productId}/generate`).send({ uomId: box.id }))).toMatchObject({ barcode: generated.barcode });
    // The piece's own internal barcode is still the product code, with no unit.
    const piece = ok<{ barcode: string; uomId: string | null }>(await api.post(`/api/v1/barcodes/products/${ctx.productId}/generate`).send({}));
    expect(piece.uomId).toBeNull();
    expect(ok<{ unit: unknown }>(await api.get('/api/v1/barcodes/lookup').query({ code: piece.barcode })).unit).toBeNull();

    const list = ok<{ barcode: string; uom: { code: string } | null }[]>(await api.get(`/api/v1/barcodes/products/${ctx.productId}`));
    expect(list.filter((b) => b.uom?.code === 'BOX').map((b) => b.barcode).sort()).toEqual([code, generated.barcode].sort());

    const removing = await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [] });
    expect(removing.status).toBe(400);
    expect(JSON.stringify(removing.body)).toContain('BOX has barcodes on it');
  });
});
