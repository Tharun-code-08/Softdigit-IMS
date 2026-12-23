import { ForbiddenException } from '@nestjs/common';
import { DocumentStatus, Prisma, RoleName, TransactionType } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { DocumentAlreadyPostedException, InsufficientStockException } from '../../common/exceptions/domain.exceptions';
import { GoodsIssuesService } from './goods-issues.service';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import { fakeStockValuation } from '../stock/stock-valuation.fake-spec';
import { manyFrom, withBatchedBalances } from '../stock/batched-reads.testing';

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
    goodsIssueHeader: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
    },
    product: {
      findUnique: jest.fn(),
      // Products on the document belong to the plant's company unless a test says otherwise.
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))),
    },
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
    stockSummary: {
      findMany: manyFrom(async () => ({ currentStock: new Prisma.Decimal(10) }), 'productId'),
    },
    ...overrides,
  };
}

function makeService(tx: ReturnType<typeof buildTx>) {
  const prisma = {
    goodsIssueHeader: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
    },
    $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  } as any;

  const stock = withBatchedBalances({
    postMovementOnce: jest.fn(),
    resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(10)),
  }) as any;
  const numbers = {
    nextConfiguredShopScopedNumber: jest.fn().mockResolvedValue('GI-202605-00001'),
  } as any;
  const audit = { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() } as any;
  const inventoryLots = { consumeFifo: jest.fn() } as any;

  const notifications = { create: jest.fn() } as any;
  const costing = {
    recordOutflow: jest.fn().mockResolvedValue({ totalCost: new Prisma.Decimal('24.6'), unitCost: new Prisma.Decimal('12.3') }),
  } as any;
  const valuation = fakeStockValuation(stock, costing, 'FIFO') as any;
  const service = new GoodsIssuesService(prisma, stock, numbers, audit, inventoryLots, notifications, valuation, ledgerPortStub() as never);
  return { service, prisma, tx, stock, audit, inventoryLots, notifications, costing, valuation };
}

describe('GoodsIssuesService', () => {
  it('uses a serializable transaction and fails closed if the replay store is unavailable', async () => {
    const tx = buildTx({ idempotencyKey: { findUnique: jest.fn().mockRejectedValue(new Error('Replay store unavailable')) } });
    const { service, prisma } = makeService(tx);
    await expect(service.create(orgAdmin, { giDate: '2026-05-26', shopId: 'shop-1', issueReason: 'Sales Order', items: [{ productId: 'prod-1', quantity: 2, uom: 'pcs' }] }, 'offline-operation')).rejects.toThrow('Replay store unavailable');
    expect(tx.goodsIssueHeader.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: 'Serializable' }));
  });

  it('replays an existing document without creating or posting stock', async () => {
    const tx = buildTx({ idempotencyKey: { findUnique: jest.fn().mockResolvedValue({ result: { goodsIssueId: 'gi-existing' }, expiresAt: null }) } });
    tx.goodsIssueHeader.findUnique.mockResolvedValue({ id: 'gi-existing', shopId: 'shop-1' });
    const { service, stock } = makeService(tx);
    await expect(service.create(orgAdmin, { giDate: '2026-05-26', shopId: 'shop-1', issueReason: 'Sales Order', items: [{ productId: 'prod-1', quantity: 2, uom: 'pcs' }] }, 'offline-operation')).resolves.toMatchObject({ id: 'gi-existing' });
    expect(tx.goodsIssueHeader.create).not.toHaveBeenCalled();
    expect(stock.postMovementOnce).not.toHaveBeenCalled();
  });
  it('lists goods issues newest first with serialized item counts', async () => {
    const tx = buildTx();
    const { service, prisma } = makeService(tx);
    const createdAt = new Date('2026-05-26T10:00:00.000Z');
    prisma.goodsIssueHeader.findMany.mockResolvedValue([
      {
        id: 'gi-new',
        giNumber: 'GI-202605-00002',
        giDate: new Date('2026-05-26T00:00:00.000Z'),
        shopId: 'shop-1',
        issueReason: 'Sales Order',
        remarks: null,
        status: DocumentStatus.DRAFT,
        postedAt: null,
        createdAt,
        updatedAt: createdAt,
        shop: { id: 'shop-1', shopName: 'Main Plant', shopNumber: 'HQ-001' },
        _count: { items: 2 },
      },
    ]);

    const result = await service.list(orgAdmin, { take: 100 });

    expect(prisma.goodsIssueHeader.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          shop: true,
          _count: { select: { items: true } },
        },
      }),
    );
    expect(result.data).toEqual([
      expect.objectContaining({
        id: 'gi-new',
        giNumber: 'GI-202605-00002',
        giDate: '2026-05-26',
        itemCount: 2,
        shop: expect.objectContaining({ shopName: 'Main Plant' }),
      }),
    ]);
  });

  it('creates a draft goods issue and returns it from list scope', async () => {
    const tx = buildTx();
    const { service, prisma, tx: transaction } = makeService(tx);
    const createdAt = new Date('2026-05-26T10:00:00.000Z');
    transaction.goodsIssueHeader.create.mockResolvedValue({
      id: 'gi-1',
      giNumber: 'GI-202605-00001',
      giDate: new Date('2026-05-26T00:00:00.000Z'),
      shopId: 'shop-1',
      issueReason: 'Sales Order',
      remarks: null,
      status: DocumentStatus.DRAFT,
      items: [],
      shop: { id: 'shop-1', shopName: 'Main Plant' },
    });
    prisma.goodsIssueHeader.findMany.mockResolvedValue([
      {
        id: 'gi-1',
        giNumber: 'GI-202605-00001',
        giDate: new Date('2026-05-26T00:00:00.000Z'),
        shopId: 'shop-1',
        issueReason: 'Sales Order',
        remarks: null,
        status: DocumentStatus.DRAFT,
        postedAt: null,
        createdAt,
        updatedAt: createdAt,
        shop: { id: 'shop-1', shopName: 'Main Plant', shopNumber: 'HQ-001' },
        _count: { items: 1 },
      },
    ]);

    await service.create(orgAdmin, {
      giDate: '2026-05-26',
      shopId: 'shop-1',
      issueReason: 'Sales Order',
      items: [{ productId: 'prod-1', quantity: 2, uom: 'pcs' }],
    });
    const listed = await service.list(orgAdmin, { take: 100 });

    expect(transaction.goodsIssueHeader.create).toHaveBeenCalled();
    expect(listed.data[0]).toEqual(
      expect.objectContaining({
        id: 'gi-1',
        status: DocumentStatus.DRAFT,
        itemCount: 1,
      }),
    );
  });

  it('posts a draft goods issue and records stock movement once', async () => {
    const tx = buildTx();
    const { service, tx: transaction, stock, audit, inventoryLots, costing } = makeService(tx);
    const header = {
      id: 'gi-1',
      giNumber: 'GI-202605-00001',
      giDate: new Date('2026-05-26T00:00:00.000Z'),
      shopId: 'shop-1',
      status: DocumentStatus.DRAFT,
    };

    jest.spyOn(service, 'get').mockResolvedValue(header as never);
    transaction.goodsIssueHeader.findUnique.mockResolvedValue({
      ...header,
      items: [
        {
          id: 'line-1',
          productId: 'prod-1',
          quantity: new Prisma.Decimal(2),
        },
      ],
    });
    transaction.product.findUnique.mockResolvedValue({ productCode: 'SKU-1' });
    transaction.goodsIssueHeader.findUniqueOrThrow.mockResolvedValue({
      ...header,
      status: DocumentStatus.POSTED,
      items: [
        {
          id: 'line-1',
          productId: 'prod-1',
          quantity: new Prisma.Decimal(2),
          product: { productCode: 'SKU-1', description: 'Widget' },
        },
      ],
      shop: { id: 'shop-1', shopName: 'Main Plant' },
    });

    const posted = await service.post(orgAdmin, 'gi-1');

    expect(posted.status).toBe(DocumentStatus.POSTED);
    expect(stock.postMovementOnce).toHaveBeenCalledTimes(1);
    expect(stock.resolveBalance).toHaveBeenCalled();
    expect(stock.postMovementOnce).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: TransactionType.GOODS_ISSUE,
        ref: 'GI-202605-00001',
        shopId: 'shop-1',
        productId: 'prod-1',
        outQty: new Prisma.Decimal(2),
        // Issued stock now leaves at cost (it used to carry no value at all).
        unitRate: new Prisma.Decimal('12.3'),
        value: new Prisma.Decimal('24.6'),
        sourceType: 'GOODS_ISSUE',
        sourceId: 'gi-1',
      }),
    );
    expect(costing.recordOutflow).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({ shopId: 'shop-1', productId: 'prod-1', method: 'FIFO' }),
    );
    expect(inventoryLots.consumeFifo).toHaveBeenCalledTimes(1);
    expect(audit.logTenant).toHaveBeenCalledTimes(1);
  });
});

/**
 * A small stateful stand-in for the database, enough to exercise the posting
 * protocol under concurrency: one goods issue header whose conditional status
 * update behaves like Postgres's (the first claim wins, later ones match zero
 * rows), a stock ledger with a unique idempotency key, and the idempotency_keys
 * table. Each transaction keeps an undo log, so a transaction that throws
 * leaves nothing behind, as a rolled-back database transaction would. The
 * header update takes a row lock held until the transaction ends: a second
 * transaction updating the row waits for it and then re-checks its WHERE, as
 * Postgres does under READ COMMITTED.
 */
function statefulGoodsIssue(options: { available?: number } = {}) {
  const state = {
    status: DocumentStatus.DRAFT as DocumentStatus,
    ledger: [] as Array<{ idempotencyKey: string; productId: string; outQty: Prisma.Decimal }>,
    idempotency: new Map<string, unknown>(),
  };
  const header = {
    id: 'gi-1',
    giNumber: 'GI-202605-00001',
    giDate: new Date('2026-05-26T00:00:00.000Z'),
    shopId: 'shop-1',
    issueType: 'Production',
    issueReason: 'Production',
    remarks: null,
    postedAt: null,
  };
  const items = [
    { id: 'line-1', productId: 'prod-1', quantity: new Prisma.Decimal(2), uom: 'pcs', product: { productCode: 'SKU-1', description: 'Widget' } },
  ];
  const document = () => ({ ...header, status: state.status, items, shop: { id: 'shop-1', shopName: 'Main Plant', companyId: 'co-1' } });

  let rowLock: { owner: number; released: Promise<void>; release: () => void } | null = null;
  let nextTransactionId = 0;

  const idempotencyKey = {
    findUnique: jest.fn(async ({ where }: { where: { key: string } }) =>
      state.idempotency.has(where.key) ? { result: state.idempotency.get(where.key), expiresAt: null } : null,
    ),
  };

  function makeTx(undo: Array<() => void>, transactionId: number) {
    return {
      goodsIssueHeader: {
        updateMany: jest.fn(async ({ where, data }: { where: { status?: DocumentStatus }; data: { status?: DocumentStatus } }) => {
          while (rowLock && rowLock.owner !== transactionId) await rowLock.released;
          if (where.status && state.status !== where.status) return { count: 0 };
          if (!rowLock) {
            let release!: () => void;
            const released = new Promise<void>((resolve) => {
              release = resolve;
            });
            rowLock = { owner: transactionId, released, release };
          }
          if (data.status) {
            const previous = state.status;
            state.status = data.status;
            undo.push(() => {
              state.status = previous;
            });
          }
          return { count: 1 };
        }),
        findUnique: jest.fn(async () => document()),
        findUniqueOrThrow: jest.fn(async () => document()),
      },
      product: {
        findUnique: jest.fn().mockResolvedValue({ productCode: 'SKU-1' }),
        // The books' category lookup: products answer with no category, so the stock line stays unmapped.
        findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id, productCode: 'SKU-1' }))),
      },
      stockSummary: { findMany: manyFrom(async () => ({ currentStock: new Prisma.Decimal(options.available ?? 10) }), 'productId') },
      idempotencyKey: {
        ...idempotencyKey,
        upsert: jest.fn(async ({ where, create }: { where: { key: string }; create: { result: unknown } }) => {
          state.idempotency.set(where.key, create.result);
          undo.push(() => state.idempotency.delete(where.key));
          return {};
        }),
      },
      /** What the ledger insert does: the unique idempotency key rejects a second row. */
      insertLedger(row: { idempotencyKey: string; productId: string; outQty: Prisma.Decimal }) {
        if (state.ledger.some((existing) => existing.idempotencyKey === row.idempotencyKey)) {
          throw new Error('unique violation on stock_ledger.idempotency_key');
        }
        state.ledger.push(row);
        undo.push(() => {
          state.ledger = state.ledger.filter((existing) => existing !== row);
        });
        return { id: `ledger-${state.ledger.length}`, value: new Prisma.Decimal(0) };
      },
    };
  }

  const prisma = {
    goodsIssueHeader: { findUnique: jest.fn(async () => document()) },
    idempotencyKey,
    productPlant: { findMany: jest.fn().mockResolvedValue([]) },
    stockSummary: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (work: (tx: ReturnType<typeof makeTx>) => Promise<unknown>) => {
      const transactionId = ++nextTransactionId;
      const undo: Array<() => void> = [];
      try {
        return await work(makeTx(undo, transactionId));
      } catch (error) {
        undo.reverse().forEach((revert) => revert());
        throw error;
      } finally {
        // Commit or rollback releases the row lock.
        if (rowLock?.owner === transactionId) {
          const held = rowLock;
          rowLock = null;
          held.release();
        }
      }
    }),
  } as any;

  const stock = withBatchedBalances({ resolveBalance: jest.fn().mockResolvedValue(new Prisma.Decimal(options.available ?? 10)) }) as any;
  const valuation = {
    costingMethodFor: jest.fn().mockResolvedValue('AVERAGE'),
    postOutflow: jest.fn(
      async (tx: ReturnType<typeof makeTx>, input: { idempotencyKey: string; productId: string; qty: Prisma.Decimal }) => {
        const movement = tx.insertLedger({ idempotencyKey: input.idempotencyKey, productId: input.productId, outQty: new Prisma.Decimal(input.qty) });
        return { movement, totalCost: new Prisma.Decimal(0), unitCost: new Prisma.Decimal(0), replayed: false };
      },
    ),
  } as any;
  const audit = { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() } as any;
  const ledger = ledgerPortStub();
  const service = new GoodsIssuesService(
    prisma,
    stock,
    { nextConfiguredShopScopedNumber: jest.fn() } as any,
    audit,
    { consumeFifo: jest.fn() } as any,
    { notifyRoles: jest.fn() } as any,
    valuation,
    ledger as never,
  );
  return { service, state, prisma, valuation, ledger, audit };
}

describe('GoodsIssuesService stock ledger posting', () => {
  it('saving a draft does not touch the stock ledger', async () => {
    const tx = buildTx();
    tx.goodsIssueHeader.create.mockResolvedValue({ id: 'gi-1', status: DocumentStatus.DRAFT, items: [], shop: { id: 'shop-1' } });
    const { service, stock, valuation, audit } = makeService(tx);

    const created = await service.create(orgAdmin, {
      giDate: '2026-05-26',
      shopId: 'shop-1',
      issueType: 'Production',
      items: [{ productId: 'prod-1', quantity: 2, uom: 'pcs' }],
    });

    expect(created.status).toBe(DocumentStatus.DRAFT);
    expect(tx.goodsIssueHeader.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: DocumentStatus.DRAFT }) }),
    );
    expect(stock.postMovementOnce).not.toHaveBeenCalled();
    expect(valuation.postOutflow).not.toHaveBeenCalled();
    // The draft leaves an audit trail like goods receipt and stock transfer drafts do.
    expect(audit.logTenant).toHaveBeenCalledWith(
      orgAdmin,
      expect.objectContaining({ action: 'CREATE', entityType: 'GOODS_ISSUE', entityId: 'gi-1' }),
      tx,
    );
  });

  it('posting writes one ledger outflow per line inside the posting transaction', async () => {
    const { service, state, valuation, ledger, prisma } = statefulGoodsIssue();

    const posted = await service.post(orgAdmin, 'gi-1');

    expect(posted.status).toBe(DocumentStatus.POSTED);
    expect(state.ledger).toEqual([
      expect.objectContaining({ idempotencyKey: 'gi:gi-1:line-1', productId: 'prod-1', outQty: new Prisma.Decimal(2) }),
    ]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    // The ledger row and the announcement to the books go through the transaction client, not the base client.
    const txClient = valuation.postOutflow.mock.calls[0][0];
    expect(ledger.onStockIssued).toHaveBeenCalledWith(txClient, expect.objectContaining({ issueId: 'gi-1', shopId: 'shop-1' }));
  });

  it('insufficient stock rolls the whole post back: still a draft, nothing in the ledger', async () => {
    const { service, state } = statefulGoodsIssue({ available: 1 });

    await expect(service.post(orgAdmin, 'gi-1')).rejects.toBeInstanceOf(InsufficientStockException);

    expect(state.status).toBe(DocumentStatus.DRAFT);
    expect(state.ledger).toHaveLength(0);
  });

  it('a failure after the ledger write (voucher posting) rolls the ledger rows back too', async () => {
    const { service, state, ledger } = statefulGoodsIssue();
    ledger.onStockIssued.mockRejectedValueOnce(new Error('ACCOUNTING_PERIOD_NOT_OPEN: closed'));

    await expect(service.post(orgAdmin, 'gi-1')).rejects.toThrow('ACCOUNTING_PERIOD_NOT_OPEN');

    expect(state.status).toBe(DocumentStatus.DRAFT);
    expect(state.ledger).toHaveLength(0);
  });

  it('two concurrent posts of the same draft: one posts, the other gets 409, one ledger effect', async () => {
    const { service, state } = statefulGoodsIssue();

    const results = await Promise.allSettled([service.post(orgAdmin, 'gi-1'), service.post(orgAdmin, 'gi-1')]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(DocumentAlreadyPostedException);
    expect(state.ledger).toHaveLength(1);
    expect(state.status).toBe(DocumentStatus.POSTED);
  });

  it('two concurrent posts with the same idempotency key both return the posted document, one ledger effect', async () => {
    const { service, state } = statefulGoodsIssue();

    const [first, second] = await Promise.all([
      service.post(orgAdmin, 'gi-1', 'post-key-1'),
      service.post(orgAdmin, 'gi-1', 'post-key-1'),
    ]);

    expect(first).toMatchObject({ id: 'gi-1', status: DocumentStatus.POSTED });
    expect(second).toMatchObject({ id: 'gi-1', status: DocumentStatus.POSTED });
    expect(state.ledger).toHaveLength(1);
  });

  it('replaying a post with the same key returns the document; another key or no key is a 409', async () => {
    const { service, state, prisma } = statefulGoodsIssue();
    await service.post(orgAdmin, 'gi-1', 'post-key-1');

    await expect(service.post(orgAdmin, 'gi-1', 'post-key-1')).resolves.toMatchObject({ id: 'gi-1', status: DocumentStatus.POSTED });
    await expect(service.post(orgAdmin, 'gi-1', 'another-key')).rejects.toBeInstanceOf(DocumentAlreadyPostedException);
    await expect(service.post(orgAdmin, 'gi-1')).rejects.toBeInstanceOf(DocumentAlreadyPostedException);
    expect(state.ledger).toHaveLength(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('a draft edit that loses the race to a post is refused before any line is rewritten', async () => {
    const tx = buildTx({ goodsIssueItem: { deleteMany: jest.fn(), createMany: jest.fn() } });
    tx.goodsIssueHeader.updateMany.mockResolvedValue({ count: 0 });
    const { service } = makeService(tx);
    jest.spyOn(service, 'get').mockResolvedValue({
      id: 'gi-1',
      shopId: 'shop-1',
      status: DocumentStatus.DRAFT,
      giDate: new Date('2026-05-26'),
      issueType: 'Production',
      issueReason: 'Production',
    } as never);

    await expect(service.update(orgAdmin, 'gi-1', { items: [{ productId: 'prod-1', quantity: 1, uom: 'pcs' }] })).rejects.toThrow(
      'Only DRAFT can be edited',
    );
    expect((tx as any).goodsIssueItem.deleteMany).not.toHaveBeenCalled();
  });

  it('deleting a draft that was posted in the meantime is refused', async () => {
    const { service, prisma } = makeService(buildTx());
    prisma.goodsIssueHeader.deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    jest.spyOn(service, 'get').mockResolvedValue({ id: 'gi-1', shopId: 'shop-1', status: DocumentStatus.DRAFT } as never);

    await expect(service.remove(orgAdmin, 'gi-1')).rejects.toThrow('Only DRAFT can be deleted');
    expect(prisma.goodsIssueHeader.deleteMany).toHaveBeenCalledWith({ where: { id: 'gi-1', status: DocumentStatus.DRAFT } });
  });
});

describe('GoodsIssuesService tenant and store isolation', () => {
  const otherCompanyAdmin: RequestUser = {
    ...orgAdmin,
    id: 'user-b',
    shopId: 'shop-9',
    companyId: 'co-2',
    tenantShopIds: ['shop-9'],
  };
  const warehouseStaff: RequestUser = {
    ...orgAdmin,
    id: 'user-staff',
    role: RoleName.WAREHOUSE_STAFF,
    shopId: 'shop-1',
  };
  const companyADocument = {
    id: 'gi-1',
    shopId: 'shop-1',
    status: DocumentStatus.DRAFT,
    giDate: new Date('2026-05-26'),
    items: [],
    shop: { id: 'shop-1' },
  };
  const line = { productId: 'prod-1', quantity: 1, uom: 'pcs' };

  it('another company cannot read, edit, post or delete the document (403, no transaction)', async () => {
    const { service, prisma } = makeService(buildTx());
    prisma.goodsIssueHeader.findUnique.mockResolvedValue(companyADocument);

    await expect(service.get(otherCompanyAdmin, 'gi-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.update(otherCompanyAdmin, 'gi-1', { remarks: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.post(otherCompanyAdmin, 'gi-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(otherCompanyAdmin, 'gi-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('another company cannot create a document in this company plant', async () => {
    const { service, prisma } = makeService(buildTx());

    await expect(
      service.create(otherCompanyAdmin, { giDate: '2026-05-26', shopId: 'shop-1', issueType: 'Production', items: [line] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('lists only the caller company plants and refuses a foreign shop filter', async () => {
    const { service, prisma } = makeService(buildTx());
    prisma.goodsIssueHeader.findMany.mockResolvedValue([]);

    await service.list(otherCompanyAdmin, {});
    expect(prisma.goodsIssueHeader.findMany.mock.calls[0][0].where.shop).toEqual({
      OR: [{ companyId: 'co-2' }, { companyId: null, createdById: 'user-b' }],
    });
    await expect(service.list(otherCompanyAdmin, { shop_id: 'shop-1' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a shop-restricted user gets 403 for another shop of the same company', async () => {
    const { service, prisma } = makeService(buildTx());
    prisma.goodsIssueHeader.findUnique.mockResolvedValue({ ...companyADocument, shopId: 'shop-2' });
    prisma.goodsIssueHeader.findMany.mockResolvedValue([]);

    await expect(
      service.create(warehouseStaff, { giDate: '2026-05-26', shopId: 'shop-2', issueType: 'Production', items: [line] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.get(warehouseStaff, 'gi-2')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.post(warehouseStaff, 'gi-2')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.list(warehouseStaff, { shop_id: 'shop-2' })).rejects.toBeInstanceOf(ForbiddenException);

    // Unfiltered, the list is narrowed to the user's own shop.
    await service.list(warehouseStaff, {});
    expect(prisma.goodsIssueHeader.findMany.mock.calls[0][0].where.shop).toEqual({ id: { in: ['shop-1'] }, companyId: 'co-1' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a line whose product belongs to another company', async () => {
    const tx = buildTx();
    tx.product.findMany.mockResolvedValue([]);
    const { service } = makeService(tx);

    await expect(
      service.create(orgAdmin, { giDate: '2026-05-26', shopId: 'shop-1', issueType: 'Production', items: [{ ...line, productId: 'prod-of-co-2' }] }),
    ).rejects.toThrow('One or more products do not belong to this organisation');
    expect(tx.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['prod-of-co-2'] }, companyId: 'co-1' } }),
    );
    expect(tx.goodsIssueHeader.create).not.toHaveBeenCalled();
  });
});

describe('GoodsIssuesService units', () => {
  const rice = { id: 'rice', uom: 'KG', units: [] };
  const withStock = (kg: number, template: string | null = 'guest-house') => {
    const tx = buildTx({ companySetting: { findUnique: jest.fn().mockResolvedValue(template ? { value: template } : null) }, uom: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) } });
    tx.product.findMany.mockImplementation((async () => [rice]) as never);
    (tx.goodsIssueHeader.create as jest.Mock).mockImplementation(async ({ data }: { data: { items: { create: unknown[] } } }) => ({ id: 'gi-1', shopId: 'shop-1', items: data.items.create }));
    const made = makeService(tx);
    made.stock.resolveBalance.mockResolvedValue(new Prisma.Decimal(kg));
    return made;
  };
  const issue = (items: { quantity: number; uom: string }[]) => ({ giDate: '2026-05-26', shopId: 'shop-1', issueType: 'Production', items: items.map((i) => ({ productId: 'rice', ...i })) });

  it('on the Guest house template, 400 g issued from 2 kg is stored as 0.4 KG, so 1.6 kg is left', async () => {
    const { service, tx } = withStock(2);
    await service.create(orgAdmin, issue([{ quantity: 400, uom: 'g' }]));
    const line = (tx.goodsIssueHeader.create as jest.Mock).mock.calls[0][0].data.items.create[0];
    expect(line.uom).toBe('KG');
    expect(line.quantity.toString()).toBe('0.4');
    expect(line.availableStockSnapshot.toString()).toBe('2');
    expect(new Prisma.Decimal(2).minus(line.quantity).toString()).toBe('1.6');
  });

  it('refuses 2500 g from 2 kg: the check is in kg, not in the 2500 that was written', async () => {
    const { service, tx } = withStock(2);
    await expect(service.create(orgAdmin, issue([{ quantity: 2500, uom: 'g' }]))).rejects.toBeInstanceOf(InsufficientStockException);
    expect(tx.goodsIssueHeader.create).not.toHaveBeenCalled();
  });

  it('any other company is not converted by itself: the REST path keeps the line as written', async () => {
    const { service, tx } = withStock(2000, null);
    await service.create(orgAdmin, issue([{ quantity: 400, uom: 'g' }]));
    const line = (tx.goodsIssueHeader.create as jest.Mock).mock.calls[0][0].data.items.create[0];
    expect([line.uom, line.quantity.toString()]).toEqual(['g', '400']);
  });

  it('1.5 kg written in kg is unchanged', async () => {
    const { service, tx } = withStock(2);
    await service.create(orgAdmin, issue([{ quantity: 1.5, uom: 'kg' }]));
    expect((tx.goodsIssueHeader.create as jest.Mock).mock.calls[0][0].data.items.create[0].quantity.toString()).toBe('1.5');
  });
});
