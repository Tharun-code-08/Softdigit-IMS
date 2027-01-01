import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import { ProductLevelsDto } from './dto/product-levels.dto';
import { ProductsService } from './products.service';

const SHOP = 'shop-1';
const user = { id: 'user-1', companyId: 'company-1', shopId: SHOP, tenantShopIds: [SHOP, 'shop-2'], role: 'OWNER' } as never;

const decimal = (value: number | null) => (value === null ? null : new Prisma.Decimal(value));

function setup(found = true) {
  const plant = {
    id: 'plant-1',
    productId: 'prod-1',
    shopId: SHOP,
    openingStock: new Prisma.Decimal(0),
    minStockLevel: new Prisma.Decimal(5),
    maxStockLevel: decimal(20),
    reorderQty: decimal(10),
    batchNumber: null,
    expiryDate: null,
    isActive: true,
    storageLocation: null,
  };
  const tx = {
    productPlant: {
      findFirst: jest.fn().mockResolvedValue(found ? { ...plant, product: { productCode: 'SKU1' } } : null),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...plant, ...data })),
    },
  };
  const prisma = { $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new ProductsService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, audit as never, {} as never, ledgerPortStub() as never);
  return { service, tx, audit };
}

describe('the stock levels of one shop', () => {
  it('changes what is sent, leaves the rest, and records old and new values with the shop', async () => {
    const { service, tx, audit } = setup();
    expect(await service.setShopLevels(user, 'prod-1', SHOP, { minStockLevel: 8, maxStockLevel: null })).toMatchObject({ minStockLevel: 8, maxStockLevel: null, reorderQty: 10 });
    expect(tx.productPlant.findFirst.mock.calls[0][0].where).toEqual({ productId: 'prod-1', shopId: SHOP, isActive: true, product: { companyId: 'company-1' } });
    expect(tx.productPlant.update.mock.calls[0][0]).toMatchObject({ where: { id: 'plant-1' } });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'prod-1',
        oldValues: { minStockLevel: 5, maxStockLevel: 20 },
        newValues: { minStockLevel: 8, maxStockLevel: null },
        metadata: expect.objectContaining({ shopId: SHOP, productCode: 'SKU1' }),
      }),
      tx,
    );
  });

  it('writes nothing when nothing differs', async () => {
    const { service, tx, audit } = setup();
    expect(await service.setShopLevels(user, 'prod-1', SHOP, { minStockLevel: 5 })).toMatchObject({ minStockLevel: 5, maxStockLevel: 20 });
    expect(tx.productPlant.update).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('holds the minimum that is sent against the maximum that is kept, and names the field', async () => {
    const { service, tx } = setup();
    const refused = await service.setShopLevels(user, 'prod-1', SHOP, { minStockLevel: 21 }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as BadRequestException).getResponse()).toMatchObject({
      message: 'Max stock level must be greater than or equal to min stock level',
      details: [{ path: 'maxStockLevel' }],
    });
    expect(tx.productPlant.update).not.toHaveBeenCalled();
  });

  it('refuses a shop that does not keep the product, and a shop that is not theirs', async () => {
    await expect(setup(false).service.setShopLevels(user, 'prod-1', SHOP, { minStockLevel: 1 })).rejects.toThrow(new NotFoundException('This product is not kept in this shop'));
    await expect(setup().service.setShopLevels(user, 'prod-1', 'shop-9', { minStockLevel: 1 })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('takes null for the maximum and the reorder quantity only', async () => {
    const wrong = async (body: object) => (await validate(plainToInstance(ProductLevelsDto, body))).map((error) => error.property);
    expect(await wrong({})).toEqual([]);
    expect(await wrong({ minStockLevel: 0, maxStockLevel: null, reorderQty: null })).toEqual([]);
    expect(await wrong({ minStockLevel: null })).toEqual(['minStockLevel']);
    expect(await wrong({ minStockLevel: -1, maxStockLevel: 1.2345, reorderQty: 'many' })).toEqual(['minStockLevel', 'maxStockLevel', 'reorderQty']);
  });
});
