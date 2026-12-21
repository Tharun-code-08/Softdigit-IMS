import { BadRequestException } from '@nestjs/common';
import { Prisma, TaxPreference, TransactionType } from '@prisma/client';
import { ProductsService } from './products.service';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';

type Mock = jest.Mock;

/**
 * Editing a product: unchanged values stay unchanged, existing plant
 * assignments (including legacy ones without batch/expiry) stay editable and
 * never re-post opening stock, and expiry dates parse in both accepted forms.
 */

const SHOP = 'shop-1';
const OTHER_SHOP = 'shop-2';

function makePlant(overrides: Record<string, unknown> = {}) {
  return {
    id: 'plant-1',
    productId: 'prod-1',
    shopId: SHOP,
    storageLocationId: null,
    // Legacy assignment: stock was posted, but no batch/expiry was recorded.
    openingStock: new Prisma.Decimal(5),
    minStockLevel: new Prisma.Decimal(1),
    maxStockLevel: new Prisma.Decimal(10),
    reorderQty: new Prisma.Decimal(3),
    batchNumber: null,
    expiryDate: null,
    isActive: true,
    createdAt: new Date('2026-06-13T00:00:00.000Z'),
    updatedAt: new Date('2026-06-13T00:00:00.000Z'),
    createdById: 'user-1',
    updatedById: null,
    storageLocation: null,
    ...overrides,
  };
}

function makeProduct(overrides: Record<string, unknown> = {}) {
  return {
    id: 'prod-1',
    companyId: 'company-1',
    productCode: 'SKU1',
    description: 'Widget',
    uom: 'PCS',
    category: 'Pump',
    hsnCode: '8431',
    materialGroup: 'Steel',
    drawingReference: null,
    brand: 'Bosch',
    taxPreference: TaxPreference.TAXABLE,
    gstRate: new Prisma.Decimal(18),
    purchasePrice: new Prisma.Decimal(10),
    sellingPrice: new Prisma.Decimal(12),
    isActive: true,
    customFields: null,
    imageUrl: null,
    thumbnailUrl: null,
    createdAt: new Date('2026-06-13T00:00:00.000Z'),
    updatedAt: new Date('2026-06-13T00:00:00.000Z'),
    createdById: 'user-1',
    updatedById: null,
    plants: [makePlant()],
    specifications: [],
    ...overrides,
  };
}

/** What the edit form sends back for makeProduct() when nothing was changed. */
function unchangedEditPayload(overrides: Record<string, unknown> = {}) {
  return {
    productCode: 'SKU1',
    description: 'Widget',
    uom: 'pcs',
    category: 'Pump',
    hsnCode: '8431',
    materialGroup: 'Steel',
    drawingReference: null,
    brand: 'Bosch',
    taxPreference: TaxPreference.TAXABLE,
    gstRate: 18,
    purchasePrice: 10,
    sellingPrice: 12,
    isActive: true,
    plants: [
      {
        id: 'plant-1',
        shopId: SHOP,
        openingStock: 5,
        minStockLevel: 1,
        maxStockLevel: 10,
        reorderQty: 3,
        isActive: true,
      },
    ],
    specifications: [],
    ...overrides,
  };
}

function makeUser() {
  return {
    id: 'user-1',
    companyId: 'company-1',
    shopId: SHOP,
    tenantShopIds: [SHOP, OTHER_SHOP],
    role: 'OWNER',
    permissions: ['product:write'],
  } as never;
}

function makeHarness(existing = makeProduct()) {
  const tx = {
    product: {
      create: jest.fn(),
      update: jest.fn().mockResolvedValue(existing),
      findUniqueOrThrow: jest.fn().mockResolvedValue(existing),
      // The books' category lookup: products answer with no category, so the stock line stays unmapped.
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))),
    },
    storageLocation: { findUnique: jest.fn() },
    productSpecification: { deleteMany: jest.fn(), createMany: jest.fn() },
    productPlant: { update: jest.fn(), create: jest.fn(), delete: jest.fn() },
    goodsReceiptItem: { count: jest.fn().mockResolvedValue(0) },
    goodsIssueItem: { count: jest.fn().mockResolvedValue(0) },
    purchaseOrderItem: { count: jest.fn().mockResolvedValue(0) },
    damagedStock: { count: jest.fn().mockResolvedValue(0) },
    stockLedger: { count: jest.fn().mockResolvedValue(0) },
    stockSummary: { findUnique: jest.fn().mockResolvedValue(null) },
    // Opening stock is dated today in the shop's calendar: no settings, so India's.
    shop: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const prisma = {
    $transaction: jest.fn(async (cb: unknown) =>
      typeof cb === 'function' ? (cb as (c: unknown) => Promise<unknown>)(tx) : cb,
    ),
    product: {
      findUnique: jest.fn().mockResolvedValue(existing),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    hsnCode: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const valuation = {
    postInflow: jest.fn().mockResolvedValue({ movement: { id: 'm1', value: new Prisma.Decimal(30) } }),
    postOutflow: jest.fn(),
  };
  const ledger = ledgerPortStub();
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const stock = { buildStockBalanceMap: jest.fn().mockResolvedValue(new Map()) };
  const service = new ProductsService(
    prisma as never,
    stock as never,
    { assertSkuLimit: jest.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    valuation as never,
    ledger as never,
  );
  return { service, prisma, tx, valuation, ledger, audit } as {
    service: ProductsService;
    prisma: typeof prisma & { $transaction: Mock };
    tx: typeof tx;
    valuation: { postInflow: Mock; postOutflow: Mock };
    ledger: ReturnType<typeof ledgerPortStub>;
    audit: { log: Mock };
  };
}

describe('ProductsService.update (edit product)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('saves an unchanged legacy product without re-posting stock or clearing anything', async () => {
    const { service, tx, valuation, audit } = makeHarness();

    await service.update(makeUser(), 'prod-1', unchangedEditPayload() as never);

    const data = tx.product.update.mock.calls[0][0].data;
    expect(data).toMatchObject({
      productCode: 'SKU1',
      description: 'Widget',
      uom: 'pcs',
      category: 'Pump',
      hsnCode: '8431',
      materialGroup: 'Steel',
      drawingReference: null,
      brand: 'Bosch',
      taxPreference: TaxPreference.TAXABLE,
      isActive: true,
    });
    expect(Number(data.purchasePrice)).toBe(10);
    expect(Number(data.sellingPrice)).toBe(12);
    expect(Number(data.gstRate)).toBe(18);

    // The existing assignment is updated in place, keeping its thresholds.
    expect(tx.productPlant.create).not.toHaveBeenCalled();
    expect(tx.productPlant.delete).not.toHaveBeenCalled();
    expect(tx.productPlant.update).toHaveBeenCalledTimes(1);
    const plantUpdate = tx.productPlant.update.mock.calls[0][0];
    expect(plantUpdate.where).toEqual({ id: 'plant-1' });
    expect(plantUpdate.data).not.toHaveProperty('openingStock');
    expect(plantUpdate.data).toMatchObject({ batchNumber: null, expiryDate: null, isActive: true });
    expect(Number(plantUpdate.data.minStockLevel)).toBe(1);
    expect(Number(plantUpdate.data.maxStockLevel)).toBe(10);
    expect(Number(plantUpdate.data.reorderQty)).toBe(3);

    // No ledger movement, and PCS -> pcs is canonicalisation, not an audited edit.
    expect(valuation.postInflow).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('records a real change in the audit log and persists it', async () => {
    const { service, tx, audit } = makeHarness();

    await service.update(makeUser(), 'prod-1', unchangedEditPayload({ sellingPrice: 15, uom: 'kg' }) as never);

    expect(Number(tx.product.update.mock.calls[0][0].data.sellingPrice)).toBe(15);
    const [params] = audit.log.mock.calls[0];
    expect(params.metadata.changedFields.sort()).toEqual(['sellingPrice', 'uom']);
  });

  it('clears optional text fields sent as null and keeps the ones left out', async () => {
    const { service, tx } = makeHarness();

    await service.update(makeUser(), 'prod-1', {
      materialGroup: null,
      brand: '',
      hsnCode: undefined,
    } as never);

    const data = tx.product.update.mock.calls[0][0].data;
    expect(data.materialGroup).toBeNull();
    expect(data.brand).toBeNull();
    expect(data.hsnCode).toBeUndefined();
    expect(data.drawingReference).toBeUndefined();
  });

  it('rejects a plant row whose id belongs to a different plant (it would re-post opening stock)', async () => {
    const { service, prisma } = makeHarness();

    await expect(
      service.update(
        makeUser(),
        'prod-1',
        unchangedEditPayload({
          plants: [{ id: 'plant-1', shopId: OTHER_SHOP, openingStock: 5, minStockLevel: 1 }],
        }) as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('requires batch and expiry for a plant added during the edit only when expiry dates are mandatory', async () => {
    const { service, valuation } = makeHarness();
    const added = { shopId: OTHER_SHOP, openingStock: 4, minStockLevel: 0 };

    await expect(
      service.update(
        makeUser(),
        'prod-1',
        unchangedEditPayload({ expiryTracking: 'MANDATORY', plants: [...unchangedEditPayload().plants, added] }) as never,
      ),
    ).rejects.toThrow('give the batch number and expiry date');

    // A product whose expiry dates are optional (the default) posts the opening stock without them.
    await service.update(makeUser(), 'prod-1', unchangedEditPayload({ plants: [...unchangedEditPayload().plants, added] }) as never);
    expect(valuation.postInflow).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ qty: 4, remarks: 'Opening stock' }));
  });

  it.each([
    ['plain date', '2027-12-31'],
    ['ISO timestamp', '2027-12-31T00:00:00.000Z'],
  ])('posts opening stock once for a new plant with an expiry given as a %s', async (_label, expiryDate) => {
    const { service, tx, valuation } = makeHarness();
    const added = {
      shopId: OTHER_SHOP,
      openingStock: 4,
      batchNumber: 'B-7',
      expiryDate,
      minStockLevel: 0,
    };

    await service.update(
      makeUser(),
      'prod-1',
      unchangedEditPayload({ plants: [...unchangedEditPayload().plants, added] }) as never,
    );

    expect(tx.productPlant.create).toHaveBeenCalledTimes(1);
    const created = tx.productPlant.create.mock.calls[0][0].data;
    expect(created).toMatchObject({ shopId: OTHER_SHOP, batchNumber: 'B-7' });
    expect(created.expiryDate).toEqual(new Date('2027-12-31T00:00:00.000Z'));
    expect(valuation.postInflow).toHaveBeenCalledTimes(1);
    expect(valuation.postInflow).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        type: TransactionType.OPENING,
        shopId: OTHER_SHOP,
        qty: 4,
        remarks: 'Opening stock | batch:B-7 | expiry:2027-12-31',
      }),
    );
  });

  it('stores an edited expiry on an existing plant from either date form', async () => {
    const { service, tx } = makeHarness();

    await service.update(
      makeUser(),
      'prod-1',
      unchangedEditPayload({
        plants: [{ ...unchangedEditPayload().plants[0], batchNumber: 'LEG-1', expiryDate: '2028-01-15T00:00:00.000Z' }],
      }) as never,
    );

    expect(tx.productPlant.update.mock.calls[0][0].data).toMatchObject({
      batchNumber: 'LEG-1',
      expiryDate: new Date('2028-01-15T00:00:00.000Z'),
    });
  });
});

describe('ProductsService.create opening batch', () => {
  it('requires batch and expiry for opening stock of a product whose expiry dates are mandatory, even when a plant row carries an id', async () => {
    const { service, tx } = makeHarness();

    await expect(
      service.create(makeUser(), {
        productCode: 'SKU2',
        description: 'Gadget',
        uom: 'pcs',
        category: 'Pump',
        purchasePrice: 1,
        sellingPrice: 2,
        expiryTracking: 'MANDATORY',
        plants: [{ id: 'plant-x', shopId: SHOP, openingStock: 3, minStockLevel: 0 }],
      } as never),
    ).rejects.toThrow('give the batch number and expiry date');
    expect(tx.product.create).not.toHaveBeenCalled();
  });
});

describe('ProductsService.list sorting', () => {
  it('orders by the requested column with an id tie-break', async () => {
    const { service, prisma } = makeHarness();
    prisma.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));

    await service.list(makeUser(), { sort_by: 'sellingPrice', sort_dir: 'desc' });
    expect(prisma.product.findMany.mock.calls[0][0].orderBy).toEqual([{ sellingPrice: 'desc' }, { id: 'asc' }]);

    await service.list(makeUser(), {});
    expect(prisma.product.findMany.mock.calls[1][0].orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
  });
});
