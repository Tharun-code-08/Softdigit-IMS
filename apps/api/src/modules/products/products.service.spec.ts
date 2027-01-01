import { BadRequestException } from '@nestjs/common';
import { Prisma, TaxPreference, TransactionType } from '@prisma/client';
import { ProductsService, standardImportProblems } from './products.service';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';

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
    $executeRaw: jest.fn(),
    // The company has no such category of its own; a test gives it one.
    productCategory: { findFirst: jest.fn().mockResolvedValue(null) },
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
    // No business template: the standard import rules (a test switches on the Guest house template).
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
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
    companySetting: { findUnique: Mock };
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
      valuation as never, ledgerPortStub() as never,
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

  it('begins a made code with the prefix of the category, which is looked up once', async () => {
    const prisma = makePrisma();
    prisma.shop.findMany.mockResolvedValue([{ id: 'shop-1', shopNumber: 'S1', shopName: 'Main' }]);
    prisma.__tx.product.findMany.mockResolvedValue([]);
    prisma.__tx.storageLocation.findMany.mockResolvedValue([]);
    prisma.__tx.productCategory.findFirst.mockResolvedValue({ skuPrefix: 'GRC' });
    const stock = { buildStockBalanceMap: jest.fn().mockResolvedValue(new Map()) };
    const series = { resolveEffectiveConfigInTx: jest.fn().mockResolvedValue({ useCategoryPrefix: true }) };
    const service = new ProductsService(prisma as never, stock as never, { assertSkuLimit: jest.fn() } as never, {} as never, series as never, {} as never, { log: jest.fn() } as never, {} as never, ledgerPortStub() as never);
    const row = { description: 'Rice', category: 'Grocery', uom: 'kg', purchasePrice: 1, sellingPrice: 2, openingStock: 0, minStockLevel: 0, shopNumber: 'S1' };

    const { results } = await service.bulkUpsert(makeUser(), { validateOnly: true, rows: [row, { ...row, description: 'Wheat' }] });

    expect(results.map((result) => result.productCode)).toEqual(['GRC001', 'GRC002']);
    expect(prisma.__tx.productCategory.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.__tx.productCategory.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: 'company-1', deletedAt: null, name: { equals: 'Grocery', mode: 'insensitive' } } }),
    );
  });

  it('gives a product that is sent without a code the next one, and keeps a code that is sent', async () => {
    const prisma = makePrisma();
    prisma.__tx.$queryRaw.mockResolvedValue([{ max: 41n }]);
    prisma.__tx.product.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...makeProduct({ id: 'new-1' }), ...data, plants: [] }));
    const series = { resolveEffectiveConfigInTx: jest.fn().mockResolvedValue({ useCategoryPrefix: true }) };
    const service = new ProductsService(prisma as never, {} as never, { assertSkuLimit: jest.fn() } as never, {} as never, series as never, {} as never, { log: jest.fn() } as never, {} as never, ledgerPortStub() as never);
    const body = { description: 'Hand pump', category: 'Pump', uom: 'pcs', purchasePrice: 1, sellingPrice: 2, gstRate: 18, plants: [{ shopId: 'shop-1', openingStock: 0 }] };

    expect(await service.create(makeUser(), body)).toMatchObject({ productCode: 'PUM042' });
    expect(prisma.__tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(await service.create(makeUser(), { ...body, productCode: 'MY-CODE' })).toMatchObject({ productCode: 'MY-CODE' });
    expect(prisma.__tx.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('takes the lock for codes before the one of the product limit, alone and in a list, and none for a preview', async () => {
    const prisma = makePrisma();
    const order: string[] = [];
    prisma.__tx.$executeRaw.mockImplementation(async () => order.push('codes'));
    prisma.shop.findMany.mockResolvedValue([{ id: 'shop-1', shopNumber: 'S1', shopName: 'Main' }]);
    prisma.__tx.product.findMany.mockResolvedValue([]);
    prisma.__tx.storageLocation.findMany.mockResolvedValue([]);
    prisma.__tx.product.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...makeProduct({ id: 'new-1' }), ...data, plants: [] }));
    const stock = { buildStockBalanceMap: jest.fn().mockResolvedValue(new Map()) };
    const subscriptions = { assertSkuLimit: jest.fn(async () => order.push('limit')) };
    const series = { resolveEffectiveConfigInTx: jest.fn().mockResolvedValue({ useCategoryPrefix: true }) };
    const service = new ProductsService(prisma as never, stock as never, subscriptions as never, {} as never, series as never, {} as never, { log: jest.fn() } as never, {} as never, ledgerPortStub() as never);
    const made = async (work: Promise<unknown>) => {
      await work;
      return order.splice(0);
    };
    const row = { description: 'Hand pump', category: 'Pump', uom: 'pcs', purchasePrice: 1, sellingPrice: 2, openingStock: 0, minStockLevel: 0, shopNumber: 'S1' };
    const rows = [{ ...row, productCode: 'MY-CODE' }, row];

    expect(await made(service.create(makeUser(), { description: 'Hand pump', category: 'Pump', uom: 'pcs', purchasePrice: 1, sellingPrice: 2, gstRate: 18, plants: [{ shopId: 'shop-1', openingStock: 0 }] }))).toEqual(['codes', 'limit']);
    expect(await made(service.bulkUpsert(makeUser(), { validateOnly: false, rows }))).toEqual(['codes', 'limit', 'limit']);
    expect(await made(service.bulkUpsert(makeUser(), { validateOnly: true, rows }))).toEqual(['limit', 'limit']);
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
      valuation as never, ledgerPortStub() as never,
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

  it('keeps the name, category, prices, stock and minimum of an existing SKU when those cells are blank (Guest house)', async () => {
    const prisma = makePrisma();
    prisma.companySetting.findUnique.mockResolvedValue({ value: 'guest-house' });
    prisma.shop.findMany.mockResolvedValue([{ id: 'shop-1', shopNumber: 'S1', shopName: 'Main' }]);
    prisma.__tx.product.findMany.mockResolvedValue([makeProduct()]);
    prisma.__tx.storageLocation.findMany.mockResolvedValue([]);
    prisma.__tx.stockSummary.findMany.mockResolvedValue([]);
    prisma.__tx.stockLedger.groupBy.mockResolvedValue([]);
    prisma.__tx.product.update.mockResolvedValue(undefined);
    prisma.__tx.productPlant.update.mockResolvedValue(undefined);
    const stock = { postMovement: jest.fn(), buildStockBalanceMap: jest.fn().mockResolvedValue(new Map([['prod-1:shop-1', 2]])) };
    const valuation = { postInflow: jest.fn(), postOutflow: jest.fn() };
    const service = new ProductsService(prisma as never, stock as never, { assertSkuLimit: jest.fn() } as never, {} as never, {} as never, {} as never, { log: jest.fn() } as never, valuation as never, ledgerPortStub() as never);

    const result = await service.bulkUpsert(makeUser(), {
      validateOnly: false,
      rows: [{ productCode: 'SKU1', description: '', category: '', uom: 'pcs', shopNumber: 'S1' }],
    });

    expect(result).toEqual(expect.objectContaining({ updated: 1, failed: 0 }));
    const data = prisma.__tx.product.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ description: 'Widget', category: 'Pump' });
    expect(Number(data.purchasePrice)).toBe(10);
    expect(Number(data.sellingPrice)).toBe(12);
    const plant = prisma.__tx.productPlant.update.mock.calls[0][0].data;
    expect(Number(plant.openingStock)).toBe(2);
    expect(Number(plant.minStockLevel)).toBe(1);
    // Stock is left as it is: nothing posted in or out.
    expect(valuation.postInflow).not.toHaveBeenCalled();
    expect(valuation.postOutflow).not.toHaveBeenCalled();
  });

  it('creates a new product with blank cells kept blank (text) or zero (numbers) (Guest house)', async () => {
    const prisma = makePrisma();
    prisma.companySetting.findUnique.mockResolvedValue({ value: 'guest-house' });
    prisma.shop.findMany.mockResolvedValue([{ id: 'shop-1', shopNumber: 'S1', shopName: 'Main' }]);
    prisma.__tx.product.findMany.mockResolvedValue([]);
    prisma.__tx.storageLocation.findMany.mockResolvedValue([]);
    prisma.__tx.stockSummary.findMany.mockResolvedValue([]);
    prisma.__tx.stockLedger.groupBy.mockResolvedValue([]);
    prisma.__tx.product.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...makeProduct({ id: 'new-1' }), ...data, plants: [] }));
    const stock = { postMovement: jest.fn(), buildStockBalanceMap: jest.fn().mockResolvedValue(new Map()) };
    const valuation = { postInflow: jest.fn(), postOutflow: jest.fn() };
    const series = { resolveEffectiveConfigInTx: jest.fn().mockResolvedValue({ useCategoryPrefix: true }) };
    const service = new ProductsService(prisma as never, stock as never, { assertSkuLimit: jest.fn() } as never, {} as never, series as never, {} as never, { log: jest.fn() } as never, valuation as never, ledgerPortStub() as never);

    const result = await service.bulkUpsert(makeUser(), {
      validateOnly: false,
      rows: [{ description: 'Masala tea', category: '', uom: 'ml', shopNumber: 'S1' }],
    });

    expect(result).toEqual(expect.objectContaining({ created: 1, failed: 0 }));
    const data = prisma.__tx.product.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ description: 'Masala tea', category: '', uom: 'ml', productCode: 'PRD001' });
    expect(Number(data.purchasePrice)).toBe(0);
    expect(Number(data.sellingPrice)).toBe(0);
    // No GST on the Guest house template: not the rate suggested for tea.
    expect(Number(data.gstRate)).toBe(0);
    expect(valuation.postInflow).not.toHaveBeenCalled();
  });

  it('asks for every cell of a row when the company is not on the Guest house template', async () => {
    const prisma = makePrisma();
    const service = new ProductsService(prisma as never, {} as never, { assertSkuLimit: jest.fn() } as never, {} as never, {} as never, {} as never, { log: jest.fn() } as never, {} as never, ledgerPortStub() as never);
    await expect(service.bulkUpsert(makeUser(), { validateOnly: false, rows: [{ description: '', category: '', uom: 'pcs', shopNumber: 'S1' }] })).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(standardImportProblems([{ description: 'Tea', category: 'Drinks', purchasePrice: 1, sellingPrice: 2, openingStock: 0, minStockLevel: 0 }])).toEqual([]);
    expect(standardImportProblems([{ description: 'T', category: '' }])).toEqual([
      'Row 1: Description is required (at least 2 characters)', 'Row 1: Category is required', 'Row 1: Purchase Price is required',
      'Row 1: Selling Price is required', 'Row 1: Opening Stock is required', 'Row 1: Min Stock Level is required',
    ]);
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
      valuation as never, ledgerPortStub() as never,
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

  it('returns a structured delete-blocking error when product history exists', async () => {
    const prisma = makePrisma();
    const stock = { postMovement: jest.fn() };
    const subscriptions = { assertSkuLimit: jest.fn() };
    const valuation = { postInflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: null } }), postOutflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: null } }) };
    const service = new ProductsService(
      prisma as never,
      stock as never,
      subscriptions as never,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn() } as never,
      valuation as never, ledgerPortStub() as never,
    );

    jest.spyOn(service, 'get').mockResolvedValue(
      makeProduct({ plants: [] }) as never,
    );
    jest.spyOn(service, 'deletionImpact').mockResolvedValue({
      canDelete: false,
      reason: 'Cannot delete because transaction history already exists.',
      suggestedAction: 'deactivate',
      currentStock: 0,
      historyCount: 1,
      history: {
        goodsReceipts: 1,
        goodsIssues: 0,
        purchaseOrders: 0,
        damaged: 0,
        stockLedger: 0,
      },
      plants: [],
    } as never);

    let thrown: unknown;
    try {
      await service.remove(makeUser(), 'prod-1');
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(BadRequestException);
    const response = (thrown as BadRequestException).getResponse();
    expect(response).toMatchObject({
      message: 'Cannot delete because transaction history already exists.',
      error: {
        code: 'PRODUCT_DELETE_BLOCKED',
      },
    });
  });
});
