import { Prisma, TaxPreference } from '@prisma/client';
import { ProductsService } from './products.service';

/**
 * GST by category: new products get the suggested rate unless the client sends
 * one, an edit changes the rate only when it sends one, and the bulk action overwrites
 * the company's catalogue (dry run reports only).
 */

const SHOP = 'shop-1';

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    companyId: 'company-1',
    shopId: SHOP,
    tenantShopIds: [SHOP],
    role: 'OWNER',
    permissions: ['product:write'],
    ...overrides,
  } as never;
}

function makeExisting(overrides: Record<string, unknown> = {}) {
  return {
    id: 'prod-1',
    companyId: 'company-1',
    productCode: 'SKU1',
    description: 'Widget',
    uom: 'pcs',
    category: 'Others',
    hsnCode: null,
    materialGroup: null,
    drawingReference: null,
    brand: null,
    taxPreference: TaxPreference.TAXABLE,
    gstRate: new Prisma.Decimal(18),
    purchasePrice: new Prisma.Decimal(10),
    sellingPrice: new Prisma.Decimal(12),
    mrp: null,
    isSerialised: false,
    isActive: true,
    plants: [{ id: 'plant-1', shopId: SHOP }],
    specifications: [],
    ...overrides,
  };
}

function makeHarness(products: unknown[] = [], existing = makeExisting()) {
  const tx = {
    product: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        ...makeExisting(),
        ...data,
        plants: [],
        specifications: [],
      })),
      update: jest.fn().mockResolvedValue(existing),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue(existing),
    },
    storageLocation: { findUnique: jest.fn() },
    productSpecification: { deleteMany: jest.fn(), createMany: jest.fn() },
    productPlant: { update: jest.fn(), create: jest.fn(), delete: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(async (cb: unknown) =>
      typeof cb === 'function' ? (cb as (c: unknown) => Promise<unknown>)(tx) : cb,
    ),
    product: {
      findUnique: jest.fn().mockResolvedValue(existing),
      findMany: jest.fn().mockResolvedValue(products),
    },
    shop: { findMany: jest.fn().mockResolvedValue([{ id: SHOP, companyId: 'company-1' }]) },
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new ProductsService(
    prisma as never,
    {} as never,
    { assertSkuLimit: jest.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    {} as never,
    {} as never,
  );
  // Plant validation is covered elsewhere; these tests are about the rate.
  jest.spyOn(service as never, 'validateAssignments' as never).mockResolvedValue(undefined as never);
  return { service, prisma, tx, audit };
}

function createPayload(overrides: Record<string, unknown> = {}) {
  return {
    productCode: 'SKU9',
    description: 'Cola 500ml',
    uom: 'pcs',
    category: 'Beverages',
    purchasePrice: 20,
    sellingPrice: 40,
    plants: [{ shopId: SHOP, openingStock: 0, minStockLevel: 0 }],
    ...overrides,
  } as never;
}

describe('ProductsService GST by category', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('create', () => {
    it('suggests the rate from the category and name when none is sent', async () => {
      const { service, tx } = makeHarness();
      await service.create(makeUser(), createPayload());
      expect(Number(tx.product.create.mock.calls[0][0].data.gstRate)).toBe(40);
    });

    it('keeps an explicit rate from the client', async () => {
      const { service, tx } = makeHarness();
      await service.create(makeUser(), createPayload({ gstRate: 12 }));
      expect(Number(tx.product.create.mock.calls[0][0].data.gstRate)).toBe(12);
    });

    it('starts at 0% on the Guest house template when no rate is sent', async () => {
      const { service, prisma, tx } = makeHarness();
      prisma.companySetting.findUnique.mockResolvedValue({ value: 'guest-house' });
      await service.create(makeUser(), createPayload());
      expect(Number(tx.product.create.mock.calls[0][0].data.gstRate)).toBe(0);
    });

    it('keeps an explicit rate on the Guest house template', async () => {
      const { service, prisma, tx } = makeHarness();
      prisma.companySetting.findUnique.mockResolvedValue({ value: 'guest-house' });
      await service.create(makeUser(), createPayload({ gstRate: 5 }));
      expect(Number(tx.product.create.mock.calls[0][0].data.gstRate)).toBe(5);
    });

    it('keeps an explicit 0%', async () => {
      const { service, tx } = makeHarness();
      await service.create(makeUser(), createPayload({ gstRate: 0 }));
      expect(Number(tx.product.create.mock.calls[0][0].data.gstRate)).toBe(0);
    });
  });

  describe('update', () => {
    it('keeps the saved rate when the category or name changes without a rate', async () => {
      const { service, tx } = makeHarness();
      await service.update(makeUser(), 'prod-1', { category: 'Fruits & Vegetables' } as never);
      await service.update(makeUser(), 'prod-1', { description: 'Sugar 1kg' } as never);
      expect(tx.product.update.mock.calls[0][0].data.gstRate).toBeUndefined();
      expect(tx.product.update.mock.calls[1][0].data.gstRate).toBeUndefined();
    });

    it('keeps an explicit rate even when the category changes', async () => {
      const { service, tx } = makeHarness();
      await service.update(makeUser(), 'prod-1', { category: 'Fruits & Vegetables', gstRate: 18 } as never);
      expect(Number(tx.product.update.mock.calls[0][0].data.gstRate)).toBe(18);
    });

    it('leaves the rate alone when neither category nor name changes', async () => {
      const { service, tx } = makeHarness();
      await service.update(makeUser(), 'prod-1', { sellingPrice: 15 } as never);
      expect(tx.product.update.mock.calls[0][0].data.gstRate).toBeUndefined();
    });
  });

  describe('applyGstCategoryRules', () => {
    const catalogue = [
      { id: 'p1', productCode: 'A1', description: 'Sugar 1kg', category: 'Grocery', hsnCode: null, gstRate: new Prisma.Decimal(18) },
      { id: 'p2', productCode: 'A2', description: 'Cola 500ml', category: 'Beverages', hsnCode: null, gstRate: new Prisma.Decimal(28) },
      { id: 'p3', productCode: 'A3', description: 'USB-C Charging Cable', category: 'Electronics', hsnCode: null, gstRate: new Prisma.Decimal(18) },
      { id: 'p4', productCode: 'A4', description: 'Raw Sugar', category: 'Grocery', hsnCode: null, gstRate: new Prisma.Decimal(12) },
    ];

    it('dry run reports the changes without saving', async () => {
      const { service, prisma, tx, audit } = makeHarness(catalogue);
      const result = await service.applyGstCategoryRules(makeUser(), { dryRun: true });

      expect(result).toMatchObject({ dryRun: true, total: 4, changed: 3, unchanged: 1 });
      expect(result.changes.map((c) => [c.productCode, c.from, c.to])).toEqual([
        ['A1', 18, 5],
        ['A2', 28, 40],
        ['A4', 12, 5],
      ]);
      expect(result.changes[0].label).toBeTruthy();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.product.updateMany).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('applies the changes in one transaction, grouped by rate, and audits each product', async () => {
      const { service, prisma, tx, audit } = makeHarness(catalogue);
      const result = await service.applyGstCategoryRules(makeUser(), {});

      expect(result).toMatchObject({ dryRun: false, changed: 3 });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.product.updateMany).toHaveBeenCalledTimes(2);
      const calls = tx.product.updateMany.mock.calls.map(([args]) => ({
        ids: args.where.id.in,
        companyId: args.where.companyId,
        rate: Number(args.data.gstRate),
      }));
      expect(calls).toEqual(
        expect.arrayContaining([
          { ids: ['p1', 'p4'], companyId: 'company-1', rate: 5 },
          { ids: ['p2'], companyId: 'company-1', rate: 40 },
        ]),
      );
      expect(audit.log).toHaveBeenCalledTimes(3);
      expect(audit.log.mock.calls[0][0]).toMatchObject({
        companyId: 'company-1',
        entityId: 'p1',
        oldValues: { gstRate: 18 },
        newValues: { gstRate: 5 },
      });
    });

    it('does nothing when every product already has its rate', async () => {
      const { service, prisma } = makeHarness([catalogue[2]]);
      const result = await service.applyGstCategoryRules(makeUser(), {});
      expect(result).toMatchObject({ total: 1, changed: 0, unchanged: 1, changes: [] });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("only reads the caller's company", async () => {
      const { service, prisma } = makeHarness([]);
      await service.applyGstCategoryRules(makeUser(), { dryRun: true });
      expect(prisma.product.findMany.mock.calls[0][0].where).toEqual({ companyId: 'company-1' });
    });

    it("limits a shop-scoped user to their shops' products", async () => {
      const { service, prisma } = makeHarness([]);
      await service.applyGstCategoryRules(makeUser({ role: 'SHOP_USER', tenantShopIds: undefined }), { dryRun: true });
      expect(prisma.product.findMany.mock.calls[0][0].where).toEqual({
        companyId: 'company-1',
        plants: { some: { shopId: { in: [SHOP] } } },
      });
    });

    it('refuses a user without a company', async () => {
      const { service } = makeHarness([]);
      await expect(service.applyGstCategoryRules(makeUser({ companyId: null }), { dryRun: true })).rejects.toThrow(
        'Organisation scope is required',
      );
    });
  });
});
