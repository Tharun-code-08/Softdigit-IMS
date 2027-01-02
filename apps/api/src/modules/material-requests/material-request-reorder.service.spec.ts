import { Prisma } from '@prisma/client';
import { dueForReorder, MaterialRequestReorderService } from './material-request-reorder.service';

jest.mock('../../common/utils/tenant-today', () => ({ shopToday: jest.fn(async () => new Date('2027-01-02T00:00:00Z')) }));

describe('dueForReorder (B3.3b)', () => {
  it('is due at or below the reorder level, only with a reorder quantity', () => {
    expect(dueForReorder(5, 5, 24)).toBe(true);
    expect(dueForReorder(-2, 5, 24)).toBe(true);
    expect(dueForReorder(6, 5, 24)).toBe(false);
    // A minimum level alone only alerts.
    expect(dueForReorder(0, 5, 0)).toBe(false);
    // No minimum: due once stock runs out.
    expect(dueForReorder(0, 0, 10)).toBe(true);
    expect(dueForReorder(1, 0, 10)).toBe(false);
  });
});

describe('what the reorder check asks for', () => {
  const quantity = (value: number) => new Prisma.Decimal(value);
  type Product = { id: string; stock: number; onOrder?: number; requested?: [wanted: number, ordered: number]; shopId?: string };

  /** Every product has a minimum of 10 and a reorder quantity of 20. */
  function checkOf(products: Product[]) {
    const at = (p: Product) => p.shopId ?? 's1';
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue(products.filter((p) => p.onOrder).map((p) => ({ shop_id: at(p), product_id: p.id, on_order: quantity(p.onOrder!), on_draft: null }))),
      materialRequestItem: {
        findMany: jest.fn().mockResolvedValue(products.filter((p) => p.requested).map((p) => ({ productId: p.id, quantity: quantity(p.requested![0]), orderedQuantity: quantity(p.requested![1]), request: { shopId: at(p) } }))),
      },
      materialRequest: { create: jest.fn(async ({ data }: { data: { shopId: string } }) => ({ id: `mr-${data.shopId}`, requestNumber: `MR-${data.shopId}` })) },
    };
    const prisma = {
      productPlant: { findMany: jest.fn().mockResolvedValue(products.map((p) => ({ productId: p.id, shopId: at(p), minStockLevel: quantity(10), reorderQty: quantity(20) }))) },
      $transaction: jest.fn(async (work: (db: typeof tx) => unknown) => work(tx)),
    };
    const stock = { buildStockBalanceMap: jest.fn().mockResolvedValue(new Map(products.map((p) => [`${p.id}:${at(p)}`, p.stock]))) };
    const numbers = { nextConfiguredNumber: jest.fn().mockResolvedValue('MR-1') };
    const audit = { log: jest.fn() };
    const service = new MaterialRequestReorderService(prisma as never, stock as never, numbers as never, audit as never);
    const askedFor = () => tx.materialRequest.create.mock.calls.flatMap(([{ data }]: any[]) => data.items.create.map((line: any) => [line.productId, Number(line.quantity), line.notes]));
    return { service, tx, numbers, audit, askedFor };
  }

  it('leaves out what is ordered, and asks for what stays low even with its order', async () => {
    const { service, askedFor } = checkOf([
      { id: 'enough', stock: 11 },
      { id: 'low', stock: 8 },
      { id: 'ordered', stock: 8, onOrder: 20 },
      { id: 'ordered-too-little', stock: 2, onOrder: 8 },
    ]);
    await expect(service.raise('co-1')).resolves.toEqual({ requests: [{ id: 'mr-s1', requestNumber: 'MR-s1', shopId: 's1', lines: 2 }], checked: 4, skippedOpen: 1 });
    expect(askedFor()).toEqual([
      ['low', 20, 'Stock 8, reorder level 10'],
      ['ordered-too-little', 20, 'Stock 2, 8 on the way, reorder level 10'],
    ]);
  });

  it('leaves out what is asked for, also when all of that line is ordered', async () => {
    const { service, askedFor } = checkOf([
      { id: 'asked', stock: 0, requested: [5, 0] },
      { id: 'line-ordered', stock: 0, requested: [5, 5] },
    ]);
    await expect(service.raise('co-1')).resolves.toEqual({ requests: [], checked: 2, skippedOpen: 2 });
    expect(askedFor()).toEqual([]);
  });

  it('takes no number and writes nothing when everything low is on the way', async () => {
    const { service, tx, numbers, audit } = checkOf([{ id: 'ordered', stock: 0, onOrder: 50 }]);
    await expect(service.raise('co-1')).resolves.toEqual({ requests: [], checked: 1, skippedOpen: 1 });
    expect(numbers.nextConfiguredNumber).not.toHaveBeenCalled();
    expect(tx.materialRequest.create).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('keeps the shops apart', async () => {
    const { service } = checkOf([
      { id: 'rice', stock: 1, onOrder: 50, shopId: 's1' },
      { id: 'rice', stock: 1, shopId: 's2' },
    ]);
    await expect(service.raise('co-1')).resolves.toEqual({ requests: [{ id: 'mr-s2', requestNumber: 'MR-s2', shopId: 's2', lines: 1 }], checked: 2, skippedOpen: 1 });
  });

  it('counts once when the transaction has to run again', async () => {
    const { service, tx } = checkOf([
      { id: 'low', stock: 8 },
      { id: 'ordered', stock: 8, onOrder: 20 },
    ]);
    tx.materialRequest.create.mockRejectedValueOnce(new Error('could not serialize access (40001)'));
    await expect(service.raise('co-1')).resolves.toMatchObject({ requests: [{ lines: 1 }], skippedOpen: 1 });
    expect(tx.materialRequest.create).toHaveBeenCalledTimes(2);
  });
});
