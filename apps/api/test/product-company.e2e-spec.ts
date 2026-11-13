import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * products.company_id (#241). Expand step: set on every create. Contract step:
 * required, product codes unique per company, and products (with their barcodes
 * and specifications) under RLS.
 */
describe('Product owning company (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(90_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const asTenant = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  const createViaApi = (t: WorkflowContext, productCode: string) =>
    authed(app, t.token).post('/api/v1/products').send({
      productCode,
      description: `Shared code ${productCode}`,
      uom: 'PCS',
      category: 'e2e',
      purchasePrice: 10,
      sellingPrice: 20,
      plants: [{ shopId: t.shopId, openingStock: 0, minStockLevel: 0 }],
    });

  it('products created through the API belong to the creating company', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const row = await prisma.product.findUniqueOrThrow({ where: { id: a.productId }, select: { companyId: true } });
    expect(row.companyId).toBe(a.companyId);
  });

  it('two companies can each create the same product code; one company cannot use it twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const code = `SHARED-${randomUUID().slice(0, 8).toUpperCase()}`;

    const inA = unwrap<{ id: string }>((await createViaApi(a, code).expect(201)).body);
    const inB = unwrap<{ id: string }>((await createViaApi(b, code).expect(201)).body);
    expect(inA.id).not.toBe(inB.id);

    // Within one company the code is still unique.
    const again = await createViaApi(a, code);
    expect(again.status).toBe(409);
  });

  it('company_id is required: a product without an owner cannot be stored', async () => {
    if (!E2E_DB_ENABLED) return;
    await expect(
      prisma.$executeRaw`
        INSERT INTO products (id, product_code, description, uom, category, purchase_price, selling_price, updated_at)
        VALUES (gen_random_uuid(), ${`ORPHAN-${randomUUID().slice(0, 8)}`}, 'orphan', 'PCS', 'e2e', 1, 2, now())`,
    ).rejects.toThrow(/company_id|null value/i);
  });

  it("RLS hides another company's products, barcodes and specifications, and refuses writes into them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const barcode = `BC${Date.now()}`;
    // In B: a barcode and a specification on its product (system access, as test setup).
    await prisma.productBarcode.create({ data: { productId: b.productId, barcode, companyId: b.companyId } });
    await prisma.productSpecification.create({ data: { productId: b.productId, label: 'Colour', value: 'Blue' } });

    // B sees its own rows.
    expect(await asTenant(b.companyId, () => prisma.product.count({ where: { id: b.productId } }))).toBe(1);
    expect(await asTenant(b.companyId, () => prisma.productBarcode.count({ where: { productId: b.productId } }))).toBe(1);
    expect(await asTenant(b.companyId, () => prisma.productSpecification.count({ where: { productId: b.productId } }))).toBe(1);

    // A sees none of them, even by id or by code.
    const bProduct = await prisma.product.findUniqueOrThrow({ where: { id: b.productId }, select: { productCode: true } });
    expect(await asTenant(a.companyId, () => prisma.product.count({ where: { id: b.productId } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.product.count({ where: { productCode: bProduct.productCode } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.productBarcode.count({ where: { barcode } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.productSpecification.count({ where: { productId: b.productId } }))).toBe(0);

    // A cannot change B's product or attach rows to it.
    const updated = await asTenant(a.companyId, () =>
      prisma.product.updateMany({ where: { id: b.productId }, data: { description: 'hijacked' } }),
    );
    expect(updated.count).toBe(0);
    await expect(
      asTenant(a.companyId, () => prisma.productSpecification.create({ data: { productId: b.productId, label: 'x', value: 'y' } })),
    ).rejects.toThrow();
    // Nor create a product owned by B.
    await expect(
      asTenant(a.companyId, () =>
        prisma.product.create({
          data: {
            companyId: b.companyId,
            productCode: `FORGED-${randomUUID().slice(0, 8)}`,
            description: 'forged',
            uom: 'PCS',
            category: 'e2e',
            purchasePrice: new Prisma.Decimal(1),
            sellingPrice: new Prisma.Decimal(2),
          },
        }),
      ),
    ).rejects.toThrow();
    expect((await prisma.product.findUniqueOrThrow({ where: { id: b.productId } })).description).not.toBe('hijacked');
  });

  it('the products_backfill_company_id() helper is gone with the contract step', async () => {
    if (!E2E_DB_ENABLED) return;
    const [row] = await prisma.$queryRaw<{ exists: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'products_backfill_company_id') AS exists`;
    expect(row.exists).toBe(false);
  });
});
