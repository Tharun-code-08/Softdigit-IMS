import { BadRequestException } from '@nestjs/common';
import { Prisma, TaxPreference, TransactionType } from '@prisma/client';
import { ProductsService } from './products.service';

type Mock = jest.Mock;

function makePlant(overrides: Record<string, unknown> = {}) {
  return {
    id: 'plant-1',
    productId: 'prod-1',
    shopId: 'shop-1',
    storageLocationId: null,
    openingStock: new Prisma.Decimal(2),
    minStockLevel: new Prisma.Decimal(1),
    maxStockLevel: new Prisma.Decimal(10),
    reorderQty: new Prisma.Decimal(3),
    isActive: true,
    createdAt: new Date('2026-05-25T00:00:00.000Z'),
    updatedAt: new Date('2026-05-25T00:00:00.000Z'),
    createdById: 'user-1',
    updatedById: null,
    storageLocation: null,
    ...overrides,
  };
}

function makeProduct(overrides: Record<string, unknown> = {}) {
  return {
    id: 'prod-1',
    productCode: 'SKU1',
    description: 'Widget',
    uom: 'pcs',
    category: 'Pump',
    hsnCode: null,
    materialGroup: null,
    drawingReference: null,
    brand: null,
    taxPreference: TaxPreference.TAXABLE,
    purchasePrice: new Prisma.Decimal(10),
    sellingPrice: new Prisma.Decimal(12),
    isActive: true,
    createdAt: new Date('2026-05-25T00:00:00.000Z'),
    updatedAt: new Date('2026-05-25T00:00:00.000Z'),
    createdById: 'user-1',
    updatedById: null,
    plants: [makePlant()],
    specifications: [],
    ...overrides,
  };
}

function makePrisma() {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ max: null }]),
    product: {
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    storageLocation: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    stockSummary: {
      findMany: jest.fn(),
    },
    stockLedger: {
      groupBy: jest.fn(),
    },
    productPlant: {
      update: jest.fn(),
      create: jest.fn(),
    },
    // Stock movements are dated today in the shop's calendar: no settings found, so India's.
    shop: { findUnique: jest.fn().mockResolvedValue(null) },
  };

  return {
    $transaction: jest.fn(async (callback: unknown) => {
      if (typeof callback === 'function') {
        return (callback as (client: typeof tx) => Promise<unknown>)(tx);
      }
      return callback;
    }),
    shop: {
      findMany: jest.fn(),
    },
    product: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      delete: jest.fn(),
    },
    goodsReceiptItem: {
      count: jest.fn(),
    },
    goodsIssueItem: {
      count: jest.fn(),
    },
    purchaseOrderItem: {
      count: jest.fn(),
    },
    damagedStock: {
      count: jest.fn(),
    },
    stockLedger: {
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    stockSummary: {
      findMany: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
    __tx: tx,
  } as unknown as {
    $transaction: Mock;
    shop: { findMany: Mock };
    product: { findUnique: Mock; findMany: Mock; delete: Mock };
    goodsReceiptItem: { count: Mock };
    goodsIssueItem: { count: Mock };
    purchaseOrderItem: { count: Mock };
    damagedStock: { count: Mock };
    stockLedger: { count: Mock; groupBy: Mock };
    stockSummary: { findMany: Mock };
    auditLog: { create: Mock };
    __tx: typeof tx;
  };
}

function makeUser() {
  return {
    id: 'user-1',
    companyId: 'company-1',
    shopId: 'shop-1',
    shopIds: ['shop-1'],
    role: 'admin',
    permissions: ['product:write'],
  } as never;
}

describe('ProductsService bulk workflow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('validates a new SKU upload without committing changes', async () => {
    const prisma = makePrisma();
    prisma.shop.findMany.mockResolvedValue([{ id: 'shop-1', shopNumber: 'S1', shopName: 'Main' }]);
    prisma.__tx.product.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    prisma.__tx.storageLocation.findMany.mockResolvedValue([]);
    prisma.__tx.stockSummary.findMany.mockResolvedValue([]);
    prisma.__tx.stockLedger.groupBy.mockResolvedValue([]);

    const stock = {
      postMovement: jest.fn(),
      buildStockBalanceMap: jest.fn().mockResolvedValue(new Map()),
    };
    const subscriptions = { assertSkuLimit: jest.fn().mockResolvedValue(undefined) };
    const series = {
      resolveEffectiveConfigInTx: jest.fn().mockResolvedValue({ useCategoryPrefix: true }),
    };
    const valuation = { postInflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: null } }), postOutflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: null } }) };
    const service = new ProductsService(
      prisma as never,
      stock as never,
      subscriptions as never,
      {} as never,
      series as never,
      {} as never,
      { log: jest.fn() } as never,
      valuation as never, { post: jest.fn().mockResolvedValue(null) } as never,
    );

    const result = await service.bulkUpsert(makeUser(), {
      validateOnly: true,
      rows: [
        {
          description: 'Bulk created widget',
          category: 'Pump',
          uom: 'pcs',
          purchasePrice: 10,
          sellingPrice: 12,
          openingStock: 5,
          batchNumber: 'BATCH-001',
          expiryDate: '2027-12-31',
          minStockLevel: 1,
          shopNumber: 'S1',
        },
      ],
    });

    expect(result).toEqual(
      expect.objectContaining({
        validateOnly: true,
        validated: 1,
        failed: 0,
      }),
    );
    expect(result.results[0]).toEqual(
      expect.objectContaining({
        status: 'validated',
        action: 'create',
        productCode: 'PUM001',
      }),
    );
    expect(prisma.__tx.product.create).not.toHaveBeenCalled();
    expect(stock.postMovement).not.toHaveBeenCalled();
    expect(valuation.postInflow).not.toHaveBeenCalled();
  });

  it("refuses to update another tenant's product that shares the SKU", async () => {
    const prisma = makePrisma();
    prisma.shop.findMany.mockResolvedValue([{ id: 'shop-1', shopNumber: 'S1', shopName: 'Main' }]);
    // SKU1 exists, but only in a shop of another company.
    prisma.__tx.product.findMany.mockResolvedValue([
      makeProduct({ plants: [makePlant({ shopId: 'other-tenant-shop' })] }),
    ]);
    prisma.__tx.storageLocation.findMany.mockResolvedValue([]);
    prisma.__tx.stockSummary.findMany.mockResolvedValue([]);
    prisma.__tx.stockLedger.groupBy.mockResolvedValue([]);
    const stock = { postMovement: jest.fn(), buildStockBalanceMap: jest.fn().mockResolvedValue(new Map()) };
    const valuation = { postInflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: null } }), postOutflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: null } }) };
    const service = new ProductsService(
      prisma as never,
      stock as never,
      { assertSkuLimit: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn() } as never,
      valuation as never, { post: jest.fn().mockResolvedValue(null) } as never,
    );

    const result = await service.bulkUpsert(makeUser(), {
      validateOnly: false,
      rows: [
        {
          productCode: 'SKU1',
          description: 'Hijacked',
          category: 'Pump',
          uom: 'pcs',
          purchasePrice: 1,
          sellingPrice: 0.01,
          openingStock: 0,
          minStockLevel: 0,
          shopNumber: 'S1',
        },
      ],
    });

    expect(result).toEqual(expect.objectContaining({ updated: 0, created: 0, failed: 1 }));
    expect(result.results[0].message).toBe('Product code SKU1 is not available');
    expect(prisma.__tx.product.update).not.toHaveBeenCalled();
    expect(prisma.__tx.product.create).not.toHaveBeenCalled();
    expect(stock.postMovement).not.toHaveBeenCalled();
    expect(valuation.postInflow).not.toHaveBeenCalled();
  });

  it('updates an existing SKU and synchronizes stock during commit mode', async () => {
    const prisma = makePrisma();
    prisma.shop.findMany.mockResolvedValue([{ id: 'shop-1', shopNumber: 'S1', shopName: 'Main' }]);
    prisma.__tx.product.findMany.mockResolvedValue([makeProduct()]);
    prisma.__tx.storageLocation.findMany.mockResolvedValue([]);
    prisma.__tx.stockSummary.findMany.mockResolvedValue([]);
    prisma.__tx.stockLedger.groupBy.mockResolvedValue([
      {
        productId: 'prod-1',
        shopId: 'shop-1',
        _sum: { inQty: new Prisma.Decimal(2), outQty: new Prisma.Decimal(0) },
      },
    ]);
    prisma.__tx.product.update.mockResolvedValue(undefined);
    prisma.__tx.productPlant.update.mockResolvedValue(undefined);

    const stock = {
      postMovement: jest.fn().mockResolvedValue(undefined),
      buildStockBalanceMap: jest.fn().mockResolvedValue(
        new Map([['prod-1:shop-1', 2]]),
      ),
    };
    const subscriptions = { assertSkuLimit: jest.fn().mockResolvedValue(undefined) };
    const valuation = { postInflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: null } }), postOutflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: null } }) };
    const service = new ProductsService(
      prisma as never,
      stock as never,
      subscriptions as never,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn() } as never,
      valuation as never, { post: jest.fn().mockResolvedValue(null) } as never,
    );

    const result = await service.bulkUpsert(makeUser(), {
      validateOnly: false,
      rows: [
        {
          productCode: 'SKU1',
          description: 'Updated widget',
          category: 'Pump',
          uom: 'pcs',
          purchasePrice: 10,
          sellingPrice: 13,
          openingStock: 5,
          batchNumber: 'BATCH-002',
          expiryDate: '2027-06-30',
          minStockLevel: 2,
          shopNumber: 'S1',
        },
      ],
    });

    expect(result).toEqual(
      expect.objectContaining({
        updated: 1,
        failed: 0,
      }),
    );
    expect(prisma.__tx.product.update).toHaveBeenCalled();
    expect(prisma.__tx.productPlant.update).toHaveBeenCalled();
    // Synced-up stock enters at the row's purchase price, so it carries a value.
    expect(valuation.postInflow).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: TransactionType.OPENING,
        productId: 'prod-1',
        shopId: 'shop-1',
        qty: 3,
        unitCost: new Prisma.Decimal(10),
      }),
    );
    expect(valuation.postOutflow).not.toHaveBeenCalled();
  });

  describe('deleting a used product archives it', () => {
    function archiveHarness(options: { plants?: Array<{ shopId: string; shopNumber: string; currentStock: number }>; archived?: boolean; postFails?: boolean } = {}) {
      const prisma = makePrisma();
      (prisma as unknown as { serialNumber: unknown }).serialNumber = { findMany: jest.fn().mockResolvedValue([]) };
      // Write-offs are dated today in the store's calendar: no settings found, so India's.
      (prisma.shop as unknown as { findUnique: jest.Mock }).findUnique = jest.fn().mockResolvedValue(null);
      const audit = { log: jest.fn() };
      let n = 0;
      const damaged = {
        create: jest.fn(async () => ({ id: `dm-${++n}` })),
        post: jest.fn(async (_user: unknown, id: string) => {
          if (options.postFails) throw new BadRequestException('Insufficient stock for posting');
          return { id, damageNumber: `DM-0000${id.slice(-1)}`, status: 'POSTED' };
        }),
      };
      const service = new ProductsService(
        prisma as never,
        { postMovement: jest.fn() } as never,
        { assertSkuLimit: jest.fn() } as never,
        {} as never,
        {} as never,
        {} as never,
        audit as never,
        {} as never,
        { post: jest.fn() } as never,
        damaged as never,
      );
      jest.spyOn(service, 'get').mockResolvedValue(makeProduct({ plants: [] }) as never);
      const plants = options.plants ?? [];
      const stock = plants.reduce((sum, plant) => sum + plant.currentStock, 0);
      jest.spyOn(service, 'deletionImpact').mockResolvedValue({
        canDelete: false,
        action: 'archive',
        archived: options.archived ?? false,
        reason: 'Deleting archives this product.',
        currentStock: stock,
        historyCount: 3,
        plants,
      } as never);
      return { service, prisma, damaged, audit };
    }
    it('archives a product with history and no stock, without writing anything off', async () => {
      const { service, damaged, audit } = archiveHarness();
      const result = await service.remove(makeUser(), 'prod-1');
      expect(result).toEqual({ ok: true, archived: true, writtenOff: [] });
      expect(damaged.create).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ archived: true }) }), expect.anything());
    });

    it('writes off the stock in each store, then archives the product', async () => {
      const { service, prisma, damaged } = archiveHarness({
        plants: [
          { shopId: 'shop-1', shopNumber: 'HQ-001', currentStock: 21 },
          { shopId: 'shop-2', shopNumber: 'BLR-01', currentStock: 0 },
          { shopId: 'shop-3', shopNumber: 'CHN-01', currentStock: 8 },
        ],
      });
      const result = await service.remove(makeUser(), 'prod-1');
      expect(damaged.create).toHaveBeenCalledTimes(2);
      expect(damaged.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ shopId: 'shop-1', productId: 'prod-1', damagedQuantity: 21, reason: 'Product deleted (archived)' }));
      expect(damaged.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ shopId: 'shop-3', damagedQuantity: 8 }));
      expect(damaged.post).toHaveBeenCalledTimes(2);
      expect(result).toEqual({
        ok: true,
        archived: true,
        writtenOff: [
          { shopId: 'shop-1', shopNumber: 'HQ-001', quantity: 21, damageNumber: 'DM-00001' },
          { shopId: 'shop-3', shopNumber: 'CHN-01', quantity: 8, damageNumber: 'DM-00002' },
        ],
      });
      const update = (prisma as unknown as { $transaction: jest.Mock }).$transaction;
      expect(update).toHaveBeenCalled();
    });

    it('leaves the product as it was when a write-off fails, so the delete can be retried', async () => {
      const { service, prisma } = archiveHarness({ plants: [{ shopId: 'shop-1', shopNumber: 'HQ-001', currentStock: 5 }], postFails: true });
      await expect(service.remove(makeUser(), 'prod-1')).rejects.toBeInstanceOf(BadRequestException);
      expect((prisma as unknown as { $transaction: jest.Mock }).$transaction).not.toHaveBeenCalled();
    });

    it('refuses to delete a product that is already archived', async () => {
      const { service, damaged } = archiveHarness({ archived: true });
      await expect(service.remove(makeUser(), 'prod-1')).rejects.toThrow('already been deleted');
      expect(damaged.create).not.toHaveBeenCalled();
    });
  });
});
