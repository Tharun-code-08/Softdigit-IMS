import { Prisma } from '@prisma/client';
import { STANDARD_UOMS, toStockQuantity, unitCode, UnitsService } from './units.service';

const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1' } as any;
const PCS = { id: 'pcs', code: 'PCS', wholeNumber: true, isActive: true };
const BOX = { id: 'box', code: 'BOX', wholeNumber: true, isActive: true };
const GMS = { id: 'gms', code: 'GMS', wholeNumber: false, isActive: true };
const OLD = { id: 'old', code: 'CASE', wholeNumber: true, isActive: false };

function setup(stockUnit = 'pcs', current: string[] = []) {
  const tx = { productUom: { deleteMany: jest.fn(), createMany: jest.fn() } };
  const prisma: any = {
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
    product: { findFirst: jest.fn().mockResolvedValue({ id: 'p1', uom: stockUnit }) },
    uom: { findMany: jest.fn().mockResolvedValue([PCS, BOX, GMS, OLD]) },
    productUom: { findMany: jest.fn().mockImplementation(({ select }: any) => (select?.uomId ? current.map((uomId) => ({ uomId })) : [])) },
    productBarcode: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn((work: any) => work(tx)),
  };
  return { service: new UnitsService(prisma), prisma, tx };
}

describe('UnitsService (B3.1a)', () => {
  it('keeps a box of 12 pieces, with the purchase and sales defaults', async () => {
    const { service, tx } = setup();
    await service.saveProductUnits(user, 'p1', { units: [{ uomId: 'box', factor: 12, isPurchaseDefault: true, isSalesDefault: false }] });
    expect(tx.productUom.deleteMany).toHaveBeenCalledWith({ where: { productId: 'p1' } });
    const [row] = tx.productUom.createMany.mock.calls[0][0].data;
    expect(row).toMatchObject({ companyId: 'c1', productId: 'p1', uomId: 'box', isPurchaseDefault: true, isSalesDefault: false });
    expect(row.factor.toString()).toBe('12');
  });

  it('refuses a unit twice, two defaults, the stock unit itself, and another company’s unit', async () => {
    const { service } = setup();
    await expect(service.saveProductUnits(user, 'p1', { units: [{ uomId: 'box', factor: 12 }, { uomId: 'box', factor: 6 }] })).rejects.toThrow('listed twice');
    await expect(service.saveProductUnits(user, 'p1', { units: [{ uomId: 'box', factor: 12, isSalesDefault: true }, { uomId: 'gms', factor: 1, isSalesDefault: true }] })).rejects.toThrow('one unit can be the sales default');
    await expect(service.saveProductUnits(user, 'p1', { units: [{ uomId: 'pcs', factor: 1 }] })).rejects.toThrow('PCS is the product’s stock unit');
    await expect(service.saveProductUnits(user, 'p1', { units: [{ uomId: 'elsewhere', factor: 2 }] })).rejects.toThrow('one of this company’s units');
  });

  it('keeps a whole-number stock unit whole, but lets a kilogram product be sold by the gram', async () => {
    await expect(setup('PCS').service.saveProductUnits(user, 'p1', { units: [{ uomId: 'box', factor: 2.5 }] })).rejects.toThrow('counted in whole numbers');
    const { service, tx } = setup('KGS');
    await service.saveProductUnits(user, 'p1', { units: [{ uomId: 'gms', factor: 0.001 }] });
    expect(tx.productUom.createMany.mock.calls[0][0].data[0].factor.toString()).toBe('0.001');
  });

  it('refuses a switched-off unit unless the product already has it', async () => {
    await expect(setup().service.saveProductUnits(user, 'p1', { units: [{ uomId: 'old', factor: 24 }] })).rejects.toThrow('CASE is switched off');
    const { service, tx } = setup('PCS', ['old']);
    await service.saveProductUnits(user, 'p1', { units: [{ uomId: 'old', factor: 24 }] });
    expect(tx.productUom.createMany).toHaveBeenCalled();
  });

  it('keeps a unit that has barcodes on it (B3.1d)', async () => {
    const { service, prisma, tx } = setup('PCS', ['box']);
    prisma.productBarcode.findMany.mockResolvedValue([{ uomId: 'box', uom: { code: 'BOX' } }]);
    await expect(service.saveProductUnits(user, 'p1', { units: [] })).rejects.toThrow('BOX has barcodes on it');
    expect(tx.productUom.deleteMany).not.toHaveBeenCalled();
    await service.saveProductUnits(user, 'p1', { units: [{ uomId: 'box', factor: 24 }] });
    expect(tx.productUom.createMany).toHaveBeenCalled();
  });

  it("refuses another company's product", async () => {
    const { service, prisma } = setup();
    prisma.product.findFirst.mockResolvedValue(null);
    await expect(service.productUnits(user, 'p1')).rejects.toThrow('Product not found');
    expect(prisma.product.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', companyId: 'c1' } }));
  });

  it('gives documents each product’s factors, its stock unit holding 1', async () => {
    const db: any = { product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', uom: 'pcs', units: [{ factor: new Prisma.Decimal(12), uom: { code: 'BOX' } }] }]) } };
    const factors = await new UnitsService({} as any).factors(db, ['p1', 'p1']);
    expect(db.product.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['p1'] } });
    expect(factors.get('p1')?.get('PCS')?.toString()).toBe('1');
    expect(factors.get('p1')?.get('BOX')?.toString()).toBe('12');
  });

  it('converts to stock quantity at the ledger’s 3 decimals, and keeps codes in upper case', () => {
    expect(toStockQuantity(2, 12).toString()).toBe('24');
    expect(toStockQuantity('250', '0.001').toString()).toBe('0.25');
    expect(toStockQuantity(1, '0.3333335').toString()).toBe('0.333');
    expect(unitCode(' box ')).toBe('BOX');
    expect(STANDARD_UOMS.every((u) => u.code === unitCode(u.code) && u.code.length <= 20)).toBe(true);
  });
});
