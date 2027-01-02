import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DocumentStatus, Prisma, RoleName, TransactionType } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { DocumentAlreadyPostedException } from '../../common/exceptions/domain.exceptions';
import { StockTransfersService } from './stock-transfers.service';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import { withBatchedBalances } from '../stock/batched-reads.testing';

const orgAdmin: RequestUser = {
  id: 'user-admin',
  email: 'admin@example.com',
  role: RoleName.ADMIN,
  shopId: 'shop-1',
  companyId: 'co-1',
  tenantShopIds: ['shop-1', 'shop-2'],
  permissions: [],
};

function buildTx(overrides: Record<string, unknown> = {}) {
  return {
    stockTransferHeader: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
    },
    shop: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'shop-1', companyId: 'co-1' },
        { id: 'shop-2', companyId: 'co-1' },
      ]),
      findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }),
    },
    product: {
      findUnique: jest.fn(),
      // Products on the transfer belong to the plant's company unless a test says otherwise.
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))),
    },
    productPlant: { createMany: jest.fn() },
    stockSummary: {
      findUnique: jest.fn().mockResolvedValue({ currentStock: new Prisma.Decimal(10) }),
      findMany: jest.fn(async ({ where }: { where: { shopId: { in: string[] }; productId: { in: string[] } } }) =>
        where.shopId.in.flatMap((shopId) => where.productId.in.map((productId) => ({ shopId, productId, currentStock: new Prisma.Decimal(10) }))),
      ),
    },
    storageLocation: { findUnique: jest.fn() },
    idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
    ...overrides,
  };
}

function makeService(tx: ReturnType<typeof buildTx>) {
  const prisma = {
    stockTransferHeader: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  } as any;

  const stock = withBatchedBalances({
    postMovementOnce: jest.fn(),
    resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(10)),
  }) as any;
  const numbers = {
    nextShopScopedNumber: jest.fn().mockResolvedValue('ST-202605-00001'),
  } as any;
  const audit = { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() } as any;

  const valuation = {
    postOutflow: jest.fn().mockResolvedValue({ movement: { value: new Prisma.Decimal('10.01') }, totalCost: new Prisma.Decimal('10.01'), unitCost: new Prisma.Decimal('5.005'), replayed: false }),
    postInflow: jest.fn().mockResolvedValue({ movement: { value: new Prisma.Decimal('10.01') } }),
  } as any;

  const service = new StockTransfersService(prisma, stock, numbers, audit, valuation, ledgerPortStub() as never, { resolve: jest.fn().mockResolvedValue(null), refresh: jest.fn() } as any);
  return { service, prisma, tx, stock, audit, numbers, valuation };
}

describe('StockTransfersService', () => {
  it('lists stock transfers with serialized item counts', async () => {
    const tx = buildTx();
    const { service, prisma } = makeService(tx);
    const createdAt = new Date('2026-05-26T10:00:00.000Z');
    prisma.stockTransferHeader.findMany.mockResolvedValue([
      {
        id: 'st-1',
        transferNumber: 'ST-202605-00001',
        transferDate: new Date('2026-05-26T00:00:00.000Z'),
        fromShopId: 'shop-1',
        toShopId: 'shop-2',
        fromStorageLocationId: null,
        toStorageLocationId: null,
        status: DocumentStatus.DRAFT,
        notes: null,
        postedAt: null,
        createdAt,
        updatedAt: createdAt,
        fromShop: { id: 'shop-1', shopName: 'Main Plant', shopNumber: 'HQ-001' },
        toShop: { id: 'shop-2', shopName: 'Branch', shopNumber: 'BR-001' },
        _count: { items: 2 },
      },
    ]);

    const result = await service.list(orgAdmin, { take: 100 });

    expect(result.data).toEqual([
      expect.objectContaining({
        id: 'st-1',
        transferNumber: 'ST-202605-00001',
        transferDate: '2026-05-26',
        itemCount: 2,
      }),
    ]);
  });

  it('creates a draft stock transfer with shop-scoped number', async () => {
    const tx = buildTx();
    const { service, tx: transaction, numbers } = makeService(tx);
    transaction.stockTransferHeader.create.mockResolvedValue({
      id: 'st-1',
      transferNumber: 'ST-202605-00001',
      status: DocumentStatus.DRAFT,
      items: [],
    });

    await service.create(orgAdmin, {
      fromShopId: 'shop-1',
      toShopId: 'shop-2',
      transferDate: '2026-05-26',
      items: [{ productId: 'prod-1', quantity: 2, uom: 'pcs' }],
    });

    expect(numbers.nextShopScopedNumber).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        shopId: 'shop-1',
        docType: 'ST',
        basePrefix: 'ST',
      }),
    );
    expect(transaction.stockTransferHeader.create).toHaveBeenCalled();
  });

  it('posts a draft transfer with OUT and IN stock movements', async () => {
    const tx = buildTx();
    const { service, tx: transaction, audit, valuation } = makeService(tx);
    const header = {
      id: 'st-1',
      transferNumber: 'ST-202605-00001',
      transferDate: new Date('2026-05-26T00:00:00.000Z'),
      fromShopId: 'shop-1',
      toShopId: 'shop-2',
      status: DocumentStatus.DRAFT,
    };

    jest.spyOn(service, 'get').mockResolvedValue(header as never);
    transaction.stockTransferHeader.findUnique.mockResolvedValue({
      ...header,
      items: [
        {
          id: 'line-1',
          productId: 'prod-1',
          quantity: new Prisma.Decimal(2),
        },
      ],
    });
    transaction.stockTransferHeader.findUniqueOrThrow.mockResolvedValue({
      ...header,
      status: DocumentStatus.POSTED,
      items: [
        {
          id: 'line-1',
          productId: 'prod-1',
          quantity: new Prisma.Decimal(2),
          product: { productCode: 'SKU-1' },
        },
      ],
      fromShop: { id: 'shop-1', shopName: 'Main Plant' },
      toShop: { id: 'shop-2', shopName: 'Branch' },
      fromStorageLocation: null,
      toStorageLocation: null,
    });

    const posted = await service.post(orgAdmin, 'st-1');

    expect(posted.status).toBe(DocumentStatus.POSTED);
    expect(valuation.postOutflow).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        type: TransactionType.STOCK_TRANSFER_OUT,
        shopId: 'shop-1',
        productId: 'prod-1',
        qty: new Prisma.Decimal(2),
      }),
    );
    // The destination receives exactly the value that left the source:
    // 10.01 / 2, not the 2-decimal unit rate.
    expect(valuation.postInflow).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        type: TransactionType.STOCK_TRANSFER_IN,
        shopId: 'shop-2',
        productId: 'prod-1',
        qty: new Prisma.Decimal(2),
        unitCost: new Prisma.Decimal('5.005'),
      }),
    );
    expect(audit.logTenant).toHaveBeenCalledTimes(1);
  });
});

const createDto = {
  fromShopId: 'shop-1',
  toShopId: 'shop-2',
  transferDate: '2026-05-26',
  items: [{ productId: 'prod-1', quantity: 2, uom: 'pcs' }],
};

describe('StockTransfersService create: drafts, idempotency, tenancy', () => {
  it('saving a draft transfer does not touch the stock ledger', async () => {
    const tx = buildTx();
    tx.stockTransferHeader.create.mockResolvedValue({ id: 'st-1', status: DocumentStatus.DRAFT, items: [] });
    const { service, valuation, stock } = makeService(tx);

    const created = await service.create(orgAdmin, createDto);

    expect(created.status).toBe(DocumentStatus.DRAFT);
    expect(valuation.postOutflow).not.toHaveBeenCalled();
    expect(valuation.postInflow).not.toHaveBeenCalled();
    expect(stock.postMovementOnce).not.toHaveBeenCalled();
  });

  it('runs create in a serializable transaction and stores the replay record with a payload fingerprint', async () => {
    const tx = buildTx();
    tx.stockTransferHeader.create.mockResolvedValue({ id: 'st-1', status: DocumentStatus.DRAFT, items: [] });
    const { service, prisma } = makeService(tx);

    await service.create(orgAdmin, { ...createDto, idempotencyKey: 'create-key-1' });

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: 'Serializable' }));
    expect(tx.idempotencyKey.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: 'company:co-1:st:create:create-key-1' },
        create: expect.objectContaining({ result: { stId: 'st-1', fingerprint: expect.any(String) } }),
      }),
    );
  });

  it('replays the same key and payload: returns the first transfer, creates nothing', async () => {
    const first = buildTx();
    first.stockTransferHeader.create.mockResolvedValue({ id: 'st-1', status: DocumentStatus.DRAFT, items: [] });
    await makeService(first).service.create(orgAdmin, { ...createDto, idempotencyKey: 'create-key-1' });
    const stored = first.idempotencyKey.upsert.mock.calls[0][0].create.result;

    const retry = buildTx();
    retry.idempotencyKey.findUnique.mockResolvedValue({ result: stored, expiresAt: null });
    retry.stockTransferHeader.findUnique.mockResolvedValue({ id: 'st-1', fromShopId: 'shop-1', toShopId: 'shop-2', status: DocumentStatus.DRAFT });
    const { service, numbers } = makeService(retry);

    await expect(service.create(orgAdmin, { ...createDto, idempotencyKey: 'create-key-1' })).resolves.toMatchObject({ id: 'st-1' });
    expect(retry.stockTransferHeader.create).not.toHaveBeenCalled();
    expect(numbers.nextShopScopedNumber).not.toHaveBeenCalled();
  });

  it('refuses a key reused for a different payload (409)', async () => {
    const tx = buildTx();
    tx.idempotencyKey.findUnique.mockResolvedValue({ result: { stId: 'st-1', fingerprint: 'fingerprint-of-another-payload' }, expiresAt: null });
    const { service } = makeService(tx);

    await expect(service.create(orgAdmin, { ...createDto, idempotencyKey: 'create-key-1' })).rejects.toBeInstanceOf(ConflictException);
    expect(tx.stockTransferHeader.create).not.toHaveBeenCalled();
  });

  it('fails closed when the replay store is unavailable instead of creating a possible duplicate', async () => {
    const tx = buildTx();
    tx.idempotencyKey.findUnique.mockRejectedValue(new Error('Replay store unavailable'));
    const { service } = makeService(tx);

    await expect(service.create(orgAdmin, { ...createDto, idempotencyKey: 'create-key-1' })).rejects.toThrow('Replay store unavailable');
    expect(tx.stockTransferHeader.create).not.toHaveBeenCalled();
  });

  it('rejects a line whose product belongs to another company', async () => {
    const tx = buildTx();
    tx.product.findMany.mockResolvedValue([]);
    const { service } = makeService(tx);

    await expect(service.create(orgAdmin, createDto)).rejects.toThrow('One or more products do not belong to this organisation');
    expect(tx.stockTransferHeader.create).not.toHaveBeenCalled();
  });

  it('rejects an inactive storage location', async () => {
    const tx = buildTx();
    tx.storageLocation.findUnique.mockResolvedValue({ id: 'loc-1', shopId: 'shop-1', isActive: false });
    const { service } = makeService(tx);

    await expect(service.create(orgAdmin, { ...createDto, fromStorageLocationId: 'loc-1' })).rejects.toThrow('Invalid from storage location');
  });

  it('another company and a shop-restricted user cannot move stock out of a plant they do not hold (403)', async () => {
    const { service, prisma } = makeService(buildTx());
    const otherCompanyAdmin: RequestUser = { ...orgAdmin, id: 'user-b', shopId: 'shop-9', companyId: 'co-2', tenantShopIds: ['shop-9'] };
    const shopUser: RequestUser = { ...orgAdmin, id: 'user-shop', role: RoleName.SHOP_USER, shopId: 'shop-2' };

    await expect(service.create(otherCompanyAdmin, createDto)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create(shopUser, createDto)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

/**
 * Stateful stand-in for a SERIALIZABLE transfer post. A transaction that updates
 * the header row holds its lock until it ends; a concurrent transaction that
 * then writes the same row fails with a serialization error (40001) once the
 * first commits, which runSerializableTxWithRetry retries.
 */
function statefulTransfer() {
  const state = {
    status: DocumentStatus.DRAFT as DocumentStatus,
    ledger: [] as Array<{ idempotencyKey: string }>,
    idempotency: new Map<string, unknown>(),
  };
  let rowLock: { owner: number; released: Promise<void>; release: () => void } | null = null;
  let nextTransactionId = 0;
  const header = {
    id: 'st-1',
    transferNumber: 'ST-202605-00001',
    transferDate: new Date('2026-05-26T00:00:00.000Z'),
    fromShopId: 'shop-1',
    toShopId: 'shop-2',
  };
  const items = [{ id: 'line-1', productId: 'prod-1', quantity: new Prisma.Decimal(2), product: { productCode: 'SKU-1' } }];
  const document = () => ({ ...header, status: state.status, items, fromShop: { id: 'shop-1' }, toShop: { id: 'shop-2' } });
  const idempotencyFind = jest.fn(async ({ where }: { where: { key: string } }) =>
    state.idempotency.has(where.key) ? { result: state.idempotency.get(where.key), expiresAt: null } : null,
  );

  function makeTx(undo: Array<() => void>, transactionId: number) {
    const snapshotStatus = state.status;
    const insertLedger = (key: string) => {
      if (state.ledger.some((row) => row.idempotencyKey === key)) throw new Error('unique violation on stock_ledger.idempotency_key');
      const row = { idempotencyKey: key };
      state.ledger.push(row);
      undo.push(() => {
        state.ledger = state.ledger.filter((existing) => existing !== row);
      });
      return { id: key, value: new Prisma.Decimal('10.01') };
    };
    return {
      ...buildTx(),
      stockTransferHeader: {
        // Serializable snapshot: the status as of the transaction's start.
        findUnique: jest.fn(async () => ({ ...document(), status: snapshotStatus })),
        findUniqueOrThrow: jest.fn(async () => document()),
        updateMany: jest.fn(async ({ where, data }: { where: { status?: DocumentStatus }; data: { status?: DocumentStatus } }) => {
          if (rowLock && rowLock.owner !== transactionId) {
            await rowLock.released;
            throw new Error('40001 could not serialize access due to concurrent update');
          }
          if (where.status && state.status !== where.status) return { count: 0 };
          let release!: () => void;
          const released = new Promise<void>((resolve) => {
            release = resolve;
          });
          rowLock = { owner: transactionId, released, release };
          const previous = state.status;
          state.status = data.status ?? previous;
          undo.push(() => {
            state.status = previous;
          });
          return { count: 1 };
        }),
      },
      idempotencyKey: {
        findUnique: idempotencyFind,
        upsert: jest.fn(async ({ where, create }: { where: { key: string }; create: { result: unknown } }) => {
          state.idempotency.set(where.key, create.result);
          undo.push(() => state.idempotency.delete(where.key));
          return {};
        }),
      },
      insertLedger,
    };
  }

  const prisma = {
    stockTransferHeader: { findUnique: jest.fn(async () => document()) },
    idempotencyKey: { findUnique: idempotencyFind },
    $transaction: jest.fn(async (work: (tx: ReturnType<typeof makeTx>) => Promise<unknown>) => {
      const transactionId = ++nextTransactionId;
      const undo: Array<() => void> = [];
      try {
        return await work(makeTx(undo, transactionId));
      } catch (error) {
        undo.reverse().forEach((revert) => revert());
        throw error;
      } finally {
        if (rowLock?.owner === transactionId) {
          const held = rowLock;
          rowLock = null;
          held.release();
        }
      }
    }),
  } as any;
  const valuation = {
    postOutflow: jest.fn(async (tx: ReturnType<typeof makeTx>, input: { idempotencyKey: string }) => {
      const movement = tx.insertLedger(input.idempotencyKey);
      return { movement, totalCost: new Prisma.Decimal('10.01'), unitCost: new Prisma.Decimal('5.005'), replayed: false };
    }),
    postInflow: jest.fn(async (tx: ReturnType<typeof makeTx>, input: { idempotencyKey: string }) => ({
      movement: tx.insertLedger(input.idempotencyKey),
    })),
  } as any;
  const stock = withBatchedBalances({ resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(10)) }) as any;
  const audit = { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() } as any;
  const service = new StockTransfersService(prisma, stock, { nextShopScopedNumber: jest.fn() } as any, audit, valuation, ledgerPortStub() as never, { resolve: jest.fn().mockResolvedValue(null), refresh: jest.fn() } as any);
  return { service, state, prisma };
}

describe('StockTransfersService post: ledger-only movement, concurrency, idempotency, tenancy', () => {
  it('posts one OUT and one IN ledger row per line', async () => {
    const { service, state } = statefulTransfer();

    await expect(service.post(orgAdmin, 'st-1')).resolves.toMatchObject({ status: DocumentStatus.POSTED });
    expect(state.ledger.map((row) => row.idempotencyKey)).toEqual(['st:out:st-1:line-1', 'st:in:st-1:line-1']);
  });

  it('two concurrent posts: one posts, the other gets 409 after its serialization retry, one ledger effect', async () => {
    const { service, state } = statefulTransfer();

    const results = await Promise.allSettled([service.post(orgAdmin, 'st-1'), service.post(orgAdmin, 'st-1')]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected[0].reason).toBeInstanceOf(DocumentAlreadyPostedException);
    expect(state.ledger).toHaveLength(2);
  });

  it('two concurrent posts with the same idempotency key both return the posted transfer, one ledger effect', async () => {
    const { service, state } = statefulTransfer();

    const results = await Promise.all([service.post(orgAdmin, 'st-1', 'post-key'), service.post(orgAdmin, 'st-1', 'post-key')]);

    expect(results.map((r) => r.status)).toEqual([DocumentStatus.POSTED, DocumentStatus.POSTED]);
    expect(state.ledger).toHaveLength(2);
  });

  it('a retried post with the same key returns the transfer; without the key it is a 409', async () => {
    const { service, state } = statefulTransfer();
    await service.post(orgAdmin, 'st-1', 'post-key');

    await expect(service.post(orgAdmin, 'st-1', 'post-key')).resolves.toMatchObject({ id: 'st-1', status: DocumentStatus.POSTED });
    await expect(service.post(orgAdmin, 'st-1')).rejects.toBeInstanceOf(DocumentAlreadyPostedException);
    expect(state.ledger).toHaveLength(2);
  });

  it('another company cannot read or post the transfer; a source-shop user cannot post into another shop', async () => {
    const { service, state, prisma } = statefulTransfer();
    const otherCompanyAdmin: RequestUser = { ...orgAdmin, id: 'user-b', shopId: 'shop-9', companyId: 'co-2', tenantShopIds: ['shop-9'] };
    const sourceShopUser: RequestUser = { ...orgAdmin, id: 'user-shop', role: RoleName.SHOP_USER, shopId: 'shop-1' };

    await expect(service.get(otherCompanyAdmin, 'st-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.post(otherCompanyAdmin, 'st-1')).rejects.toBeInstanceOf(ForbiddenException);
    // May read it (one side is theirs) but not post it (the other side is not).
    await expect(service.get(sourceShopUser, 'st-1')).resolves.toMatchObject({ id: 'st-1' });
    await expect(service.post(sourceShopUser, 'st-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(state.ledger).toHaveLength(0);
  });

  it('lists only transfers touching the caller company plants and refuses a foreign shop filter', async () => {
    const { service, prisma } = makeService(buildTx());
    prisma.stockTransferHeader.findMany.mockResolvedValue([]);
    const otherCompanyAdmin: RequestUser = { ...orgAdmin, id: 'user-b', shopId: 'shop-9', companyId: 'co-2', tenantShopIds: ['shop-9'] };

    await service.list(otherCompanyAdmin, {});
    const scope = { OR: [{ companyId: 'co-2' }, { companyId: null, createdById: 'user-b' }] };
    expect(prisma.stockTransferHeader.findMany.mock.calls[0][0].where.OR).toEqual([{ fromShop: scope }, { toShop: scope }]);
    await expect(service.list(otherCompanyAdmin, { from_shop_id: 'shop-1' })).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('StockTransfersService remove', () => {
  function draft(more: Record<string, unknown> = {}) {
    const tx = { stockTransferHeader: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    const transfer = { id: 'st-1', transferNumber: 'ST-1', status: DocumentStatus.DRAFT, fromShopId: 'shop-1', toShopId: 'shop-2', materialRequestId: 'mr-1', items: [], ...more };
    const prisma = { stockTransferHeader: { findUnique: jest.fn().mockResolvedValue(transfer) }, $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
    const requests = { resolve: jest.fn(), refresh: jest.fn() };
    const audit = { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() };
    const service = new StockTransfersService(prisma as never, {} as never, {} as never, audit as never, {} as never, ledgerPortStub() as never, requests as never);
    return { service, tx, requests, audit };
  }

  it('deletes a draft only while it is one, and counts the request it was made from again', async () => {
    const { service, tx, requests, audit } = draft();
    await expect(service.remove(orgAdmin, 'st-1')).resolves.toEqual({ ok: true });
    expect(tx.stockTransferHeader.deleteMany).toHaveBeenCalledWith({ where: { id: 'st-1', status: DocumentStatus.DRAFT } });
    expect(requests.refresh).toHaveBeenCalledWith(tx, 'mr-1');
    expect(audit.logTenant).toHaveBeenCalledWith(orgAdmin, expect.objectContaining({ action: 'DELETE', entityType: 'STOCK_TRANSFER', entityId: 'st-1' }), tx);
  });

  it('leaves a transfer alone that was posted, before or in the meantime', async () => {
    const posted = draft({ status: DocumentStatus.POSTED });
    await expect(posted.service.remove(orgAdmin, 'st-1')).rejects.toThrow('Only DRAFT can be deleted');
    expect(posted.tx.stockTransferHeader.deleteMany).not.toHaveBeenCalled();

    const raced = draft();
    raced.tx.stockTransferHeader.deleteMany.mockResolvedValue({ count: 0 });
    await expect(raced.service.remove(orgAdmin, 'st-1')).rejects.toThrow('Only DRAFT can be deleted');
    expect(raced.requests.refresh).not.toHaveBeenCalled();
    expect(raced.audit.logTenant).not.toHaveBeenCalled();
  });

  it('asks for both shops: somebody of one of them may read the transfer, and not delete it', async () => {
    const { service, tx } = draft();
    const keeper: RequestUser = { ...orgAdmin, role: RoleName.WAREHOUSE_STAFF, shopId: 'shop-1', accessibleShopIds: ['shop-1'] };
    await expect(service.get(keeper, 'st-1')).resolves.toMatchObject({ id: 'st-1' });
    await expect(service.remove(keeper, 'st-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.stockTransferHeader.deleteMany).not.toHaveBeenCalled();
  });
});

describe('StockTransfersService update', () => {
  const productA = '11111111-1111-4111-8111-111111111111';
  const productB = '22222222-2222-4222-8222-222222222222';
  function draft(more: Record<string, unknown> = {}) {
    const transfer = {
      id: 'st-1',
      transferNumber: 'ST-1',
      status: DocumentStatus.DRAFT,
      fromShopId: 'shop-1',
      toShopId: 'shop-2',
      fromStorageLocationId: 'loc-1',
      toStorageLocationId: 'loc-2',
      transferDate: new Date('2026-12-26'),
      materialRequestId: null,
      items: [{ id: 'item-1', productId: productA, quantity: new Prisma.Decimal(2), uom: 'kg' }],
      ...more,
    };
    const tx = {
      stockTransferHeader: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...transfer, ...data, items: [{}, {}] })),
      },
      stockTransferItem: { deleteMany: jest.fn(), createMany: jest.fn() },
      shop: { findMany: jest.fn().mockResolvedValue([{ id: 'shop-1', companyId: 'co-1' }, { id: 'shop-2', companyId: 'co-1' }]), findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
      product: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))) },
      storageLocation: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, shopId: where.id === 'loc-1' ? 'shop-1' : 'shop-2', isActive: true })) },
    };
    const prisma = { stockTransferHeader: { findUnique: jest.fn().mockResolvedValue(transfer) }, $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
    const requests = { resolve: jest.fn(), refresh: jest.fn() };
    const audit = { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() };
    const service = new StockTransfersService(prisma as never, {} as never, {} as never, audit as never, {} as never, ledgerPortStub() as never, requests as never);
    return { service, tx, requests, audit };
  }

  it('replaces the lines of a draft and keeps the details it was not given', async () => {
    const { service, tx, audit } = draft();
    await service.update(orgAdmin, 'st-1', {
      items: [
        { productId: productA, quantity: 5, uom: 'kg' },
        { productId: productB, quantity: 1.5, uom: 'l' },
      ],
    });
    expect(tx.stockTransferHeader.updateMany).toHaveBeenCalledWith({ where: { id: 'st-1', status: DocumentStatus.DRAFT }, data: { updatedById: 'user-admin' } });
    expect(tx.stockTransferItem.deleteMany).toHaveBeenCalledWith({ where: { transferId: 'st-1' } });
    const created = tx.stockTransferItem.createMany.mock.calls[0][0].data;
    expect(created.map((line: { productId: string; quantity: Prisma.Decimal }) => [line.productId, line.quantity.toString()])).toEqual([
      [productA, '5'],
      [productB, '1.5'],
    ]);
    expect(tx.stockTransferHeader.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fromShopId: 'shop-1', toShopId: 'shop-2', fromStorageLocationId: 'loc-1', toStorageLocationId: 'loc-2', transferDate: new Date('2026-12-26') }),
      }),
    );
    expect(audit.logTenant).toHaveBeenCalledWith(orgAdmin, expect.objectContaining({ action: 'UPDATE', entityType: 'STOCK_TRANSFER', entityId: 'st-1' }), tx);
  });

  it('changes the date and notes without touching the lines', async () => {
    const { service, tx } = draft();
    await service.update(orgAdmin, 'st-1', { transferDate: '2026-12-28', notes: '  Moved to the 28th  ' });
    expect(tx.stockTransferItem.deleteMany).not.toHaveBeenCalled();
    expect(tx.stockTransferHeader.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ transferDate: new Date('2026-12-28'), notes: 'Moved to the 28th' }) }),
    );
  });

  it('a new destination drops the old destination storage location', async () => {
    const { service, tx } = draft({ toShopId: 'shop-1', fromShopId: 'shop-2', fromStorageLocationId: null, toStorageLocationId: 'loc-1' });
    await service.update(orgAdmin, 'st-1', { fromShopId: 'shop-1', toShopId: 'shop-2' });
    expect(tx.stockTransferHeader.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ fromShopId: 'shop-1', toShopId: 'shop-2', toStorageLocationId: null }) }),
    );
  });

  it('refuses a posted transfer, and one posted in the meantime', async () => {
    const posted = draft({ status: DocumentStatus.POSTED });
    await expect(posted.service.update(orgAdmin, 'st-1', { notes: 'x' })).rejects.toThrow('Only DRAFT can be edited');
    expect(posted.tx.stockTransferHeader.updateMany).not.toHaveBeenCalled();

    const raced = draft();
    raced.tx.stockTransferHeader.updateMany.mockResolvedValue({ count: 0 });
    await expect(raced.service.update(orgAdmin, 'st-1', { items: [{ productId: productA, quantity: 1, uom: 'kg' }] })).rejects.toThrow('Only DRAFT can be edited');
    expect(raced.tx.stockTransferItem.deleteMany).not.toHaveBeenCalled();
    expect(raced.audit.logTenant).not.toHaveBeenCalled();
  });

  it('refuses the same plant on both sides, a future date and a zero quantity', async () => {
    const { service, tx } = draft();
    await expect(service.update(orgAdmin, 'st-1', { toShopId: 'shop-1' })).rejects.toThrow('Source and destination shops must differ');
    await expect(service.update(orgAdmin, 'st-1', { transferDate: '2999-01-01' })).rejects.toThrow();
    await expect(service.update(orgAdmin, 'st-1', { items: [{ productId: productA, quantity: 0, uom: 'kg' }] })).rejects.toThrow('Line quantities must be > 0');
    expect(tx.stockTransferHeader.updateMany).not.toHaveBeenCalled();
  });

  it('a transfer made from a material request keeps its destination, and the request is counted again', async () => {
    const { service, tx, requests } = draft({ materialRequestId: 'mr-1' });
    await expect(service.update(orgAdmin, 'st-1', { fromShopId: 'shop-2', toShopId: 'shop-1' })).rejects.toThrow('material request');
    expect(tx.stockTransferHeader.updateMany).not.toHaveBeenCalled();
    await service.update(orgAdmin, 'st-1', { items: [{ productId: productA, quantity: 3, uom: 'kg' }] });
    expect(requests.refresh).toHaveBeenCalledWith(tx, 'mr-1');
  });

  it('asks for both shops: somebody of one of them may read the transfer, and not edit it', async () => {
    const { service, tx } = draft();
    const keeper: RequestUser = { ...orgAdmin, role: RoleName.WAREHOUSE_STAFF, shopId: 'shop-1', accessibleShopIds: ['shop-1'] };
    await expect(service.update(keeper, 'st-1', { notes: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.stockTransferHeader.updateMany).not.toHaveBeenCalled();
  });
});
