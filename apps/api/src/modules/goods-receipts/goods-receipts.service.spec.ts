import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CostingMethod, DocumentStatus, Prisma, RoleName, TransactionType } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { DocumentAlreadyPostedException } from '../../common/exceptions/domain.exceptions';
import { GoodsReceiptsService } from './goods-receipts.service';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import { manyFrom } from '../stock/batched-reads.testing';

function makeService() {
  const tx = {
    goodsReceiptHeader: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    shop: {
      findUnique: jest.fn(),
    },
    storageLocation: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id === 'loc-1').map((id) => ({ id }))),
    },
    // RECEIVE_GOODS audit logging reads stock summaries (before/after qty)
    // inside the transaction; default to zero stock so the posting flow runs.
    stockSummary: {
      findUnique: jest.fn().mockResolvedValue({ currentStock: new Prisma.Decimal(0) }),
      findMany: manyFrom(async () => ({ currentStock: new Prisma.Decimal(0) }), 'productId'),
    },
    productPlant: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
    },
    // The books' category lookup: products answer with no category, so the stock line stays unmapped.
    product: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))),
    },
  } as any;

  const prisma = {
    goodsReceiptHeader: {
      findUnique: jest.fn(),
    },
    storageLocation: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id === 'loc-1').map((id) => ({ id }))),
    },
    $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  } as any;

  const stock = { postMovementOnce: jest.fn().mockResolvedValue({ value: null }) } as any;
  const numbers = { nextConfiguredShopScopedNumber: jest.fn() } as any;
  const audit = { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() } as any;
  const costing = { recordInflow: jest.fn() } as any;

  const service = new GoodsReceiptsService(
    prisma,
    stock,
    numbers,
    audit,
    costing,
    { sendInternalAlert: jest.fn().mockResolvedValue(undefined) } as any,
    { renderDocumentPdf: jest.fn() } as any,
    { sendDocument: jest.fn() } as any,
    { create: jest.fn() } as any,
    { emit: jest.fn().mockResolvedValue('evt-1') } as any, ledgerPortStub() as never,
  );
  return { service, prisma, tx, stock, audit, costing };
}

describe('GoodsReceiptsService', () => {
  it('posts stock movements when a draft goods receipt is posted', async () => {
    const { service, tx, stock, costing, audit } = makeService();
    const header = {
      id: 'gr-1',
      grNumber: 'GR-001',
      grDate: new Date('2026-05-25T00:00:00.000Z'),
      shopId: 'shop-1',
      status: DocumentStatus.DRAFT,
      purchaseOrderId: null,
    };

    jest.spyOn(service, 'get').mockResolvedValue(header as never);
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      ...header,
      items: [
        {
          id: 'line-1',
          productId: 'prod-1',
          quantity: new Prisma.Decimal(3),
          purchaseRate: new Prisma.Decimal(100),
          lineValue: new Prisma.Decimal(300),
          batchNumber: null,
          serialNumber: null,
          storageLocationId: 'loc-1',
          expiryDate: new Date('2027-12-31'),
        },
      ],
    });
    tx.shop.findUnique.mockResolvedValue({ costingMethod: CostingMethod.AVERAGE });
    tx.goodsReceiptHeader.updateMany.mockResolvedValue({ count: 1 });
    tx.goodsReceiptHeader.findUniqueOrThrow.mockResolvedValue({
      ...header,
      status: DocumentStatus.POSTED,
      totalValue: new Prisma.Decimal(300),
      items: [
        {
          id: 'line-1',
          productId: 'prod-1',
          quantity: new Prisma.Decimal(3),
          purchaseRate: new Prisma.Decimal(100),
          lineValue: new Prisma.Decimal(300),
          product: { productCode: 'SKU-1', description: 'Widget' },
        },
      ],
      shop: { id: 'shop-1', shopName: 'Main Plant' },
    });

    await service.post(
      { id: 'user-1', shopId: 'shop-1', role: 'ADMIN', companyId: 'co-1', permissions: [] } as never,
      'gr-1',
    );

    expect(stock.postMovementOnce).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: TransactionType.GOODS_RECEIPT,
        ref: 'GR-001',
        shopId: 'shop-1',
        productId: 'prod-1',
        inQty: 3,
        outQty: 0,
      }),
    );
    expect(costing.recordInflow).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledTimes(1);
  });
});

const adminUser: RequestUser = {
  id: 'user-admin',
  email: 'admin@example.com',
  role: RoleName.ADMIN,
  shopId: null,
  companyId: 'co-1',
  tenantShopIds: ['s1'],
  permissions: [],
};

function buildTx(overrides: Record<string, any> = {}) {
  return {
    $executeRaw: jest.fn().mockResolvedValue(1),
    purchaseOrderHeader: { findUnique: jest.fn() },
    supplierReturn: { findMany: jest.fn().mockResolvedValue([]) },
    goodsReceiptHeader: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn(),
    },
    goodsReceiptItem: { deleteMany: jest.fn() },
    storageLocation: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id === 'loc-1').map((id) => ({ id }))),
    },
    // CostingService inflow path queries the shop's costingMethod inside the
    // same transaction; default to AVERAGE so legacy tests don't need to know.
    shop: { findUnique: jest.fn().mockResolvedValue({ costingMethod: 'AVERAGE' }) },
    // The books' category lookup: products answer with no category, so the stock line stays unmapped.
    product: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))) },
    stockSummary: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
    },
    costLayer: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
    },
    productPlant: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
    },
    ...overrides,
  };
}

function makePrisma(tx: any) {
  return {
    $transaction: async (fn: (t: any) => any) => fn(tx),
    goodsReceiptHeader: {
      findUnique: jest.fn(),
    },
    storageLocation: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => id === 'loc-1').map((id) => ({ id }))),
    },
  } as any;
}

const auditFactory = () => ({
  log: jest.fn().mockResolvedValue(undefined),
  logTenant: jest.fn().mockResolvedValue(undefined),
  logPlatform: jest.fn().mockResolvedValue(undefined),
}) as any;
const numbersFactory = (n = 'GR-202605-00001') =>
  ({ nextConfiguredShopScopedNumber: jest.fn().mockResolvedValue(n) }) as any;
const stockFactory = () =>
  ({ postMovementOnce: jest.fn().mockResolvedValue({ value: null }) }) as any;
const costingFactory = () =>
  ({
    recordInflow: jest.fn().mockResolvedValue(undefined),
    recordOutflow: jest
      .fn()
      .mockResolvedValue({ totalCost: new Prisma.Decimal(0), unitCost: new Prisma.Decimal(0) }),
  }) as any;
const emailNotificationsFactory = () =>
  ({ sendInternalAlert: jest.fn().mockResolvedValue(undefined) }) as any;
const documentPdfFactory = () => ({ renderDocumentPdf: jest.fn() }) as any;
const documentEmailFactory = () => ({ sendDocument: jest.fn() }) as any;
const notificationsFactory = () => ({ create: jest.fn().mockResolvedValue(undefined) }) as any;
const outboxFactory = () => ({ emit: jest.fn().mockResolvedValue('evt-1') }) as any;

describe('GoodsReceiptsService.create', () => {
  it('rejects future grDate', async () => {
    const tx = buildTx();
    const service = new GoodsReceiptsService(
      makePrisma(tx),
      stockFactory(),
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(), ledgerPortStub() as never,
    );
    const future = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await expect(
      service.create(adminUser, {
        shopId: 's1',
        grDate: future,
        supplierName: 'ACME',
        items: [{ productId: 'p1', quantity: 1, uom: 'PCS', purchaseRate: 10 }],
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects non-positive line quantities', async () => {
    const tx = buildTx();
    const service = new GoodsReceiptsService(
      makePrisma(tx),
      stockFactory(),
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(), ledgerPortStub() as never,
    );
    await expect(
      service.create(adminUser, {
        shopId: 's1',
        grDate: '2026-04-01',
        supplierName: 'ACME',
        items: [{ productId: 'p1', quantity: 0, uom: 'PCS', purchaseRate: 10 }],
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects missing storage location on create', async () => {
    const tx = buildTx();
    const service = new GoodsReceiptsService(
      makePrisma(tx),
      stockFactory(),
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(), ledgerPortStub() as never,
    );
    await expect(
      service.create(adminUser, {
        shopId: 's1',
        grDate: '2026-04-01',
        supplierName: 'ACME',
        items: [{ productId: 'p1', quantity: 1, uom: 'PCS', purchaseRate: 10 }],
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('GoodsReceiptsService.post', () => {
  it('rejects when GR is already POSTED', async () => {
    const tx = buildTx();
    const prisma = makePrisma(tx);
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.POSTED,
      items: [],
    });
    const service = new GoodsReceiptsService(
      prisma,
      stockFactory(),
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(), ledgerPortStub() as never,
    );
    await expect(service.post(adminUser, 'gr-1')).rejects.toBeInstanceOf(
      DocumentAlreadyPostedException,
    );
  });

  it('rejects when concurrent post wins (updateMany affects 0 rows)', async () => {
    const items = [
      {
        id: 'l1',
        productId: 'p1',
        quantity: new Prisma.Decimal(1),
        purchaseRate: new Prisma.Decimal(10),
        lineValue: new Prisma.Decimal(10),
        storageLocationId: 'loc-1',
        expiryDate: new Date('2027-12-31'),
      },
    ];
    const tx = buildTx();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      purchaseOrderId: null,
      items,
    });
    tx.goodsReceiptHeader.updateMany.mockResolvedValue({ count: 0 });
    const prisma = makePrisma(tx);
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      items,
    });
    const service = new GoodsReceiptsService(
      prisma,
      stockFactory(),
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(), ledgerPortStub() as never,
    );
    await expect(service.post(adminUser, 'gr-1')).rejects.toBeInstanceOf(
      DocumentAlreadyPostedException,
    );
  });

  it('happy path: posts each item idempotently and audits with tx', async () => {
    const items = [
      {
        id: 'l1',
        productId: 'p1',
        quantity: new Prisma.Decimal(2),
        purchaseRate: new Prisma.Decimal(10),
        lineValue: new Prisma.Decimal(20),
        storageLocationId: 'loc-1',
        expiryDate: new Date('2027-12-31'),
      },
      {
        id: 'l2',
        productId: 'p2',
        quantity: new Prisma.Decimal(1),
        purchaseRate: new Prisma.Decimal(15),
        lineValue: new Prisma.Decimal(15),
        storageLocationId: 'loc-1',
        expiryDate: new Date('2027-12-31'),
      },
    ];
    const tx = buildTx();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      purchaseOrderId: null,
      items,
    });
    tx.goodsReceiptHeader.findUniqueOrThrow.mockResolvedValue({
      id: 'gr-1',
      grNumber: 'GR-1',
      status: DocumentStatus.POSTED,
      totalValue: new Prisma.Decimal('35.00'),
      items,
    });
    const prisma = makePrisma(tx);
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      items,
    });
    const stockSvc = stockFactory();
    const auditSvc = auditFactory();
    const service = new GoodsReceiptsService(
      prisma,
      stockSvc,
      numbersFactory(),
      auditSvc,
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(), ledgerPortStub() as never,
    );

    await service.post(adminUser, 'gr-1');

    expect(stockSvc.postMovementOnce).toHaveBeenCalledTimes(2);
    expect(stockSvc.postMovementOnce.mock.calls[0][1].idempotencyKey).toBe('gr:gr-1:l1');
    expect(stockSvc.postMovementOnce.mock.calls[1][1].idempotencyKey).toBe('gr:gr-1:l2');
    expect(tx.goodsReceiptHeader.updateMany).toHaveBeenCalledTimes(1);
    expect(auditSvc.log).toHaveBeenCalledTimes(1);
    expect(auditSvc.log.mock.calls[0][1]).toBe(tx);
  });

  it('takes a per-PO advisory lock when validating against purchase order', async () => {
    const items = [
      {
        id: 'l1',
        productId: 'p1',
        quantity: new Prisma.Decimal(1),
        purchaseRate: new Prisma.Decimal(10),
        lineValue: new Prisma.Decimal(10),
        storageLocationId: 'loc-1',
        expiryDate: new Date('2027-12-31'),
      },
    ];
    const tx = buildTx();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      purchaseOrderId: 'po-1',
      items,
    });
    tx.purchaseOrderHeader.findUnique.mockResolvedValue({
      id: 'po-1',
      shopId: 's1',
      status: 'CONFIRMED',
      lifecycleStatus: 'CONFIRMED',
      items: [{ productId: 'p1', orderQty: new Prisma.Decimal(10), product: { productCode: 'RICE-5' } }],
    });
    tx.goodsReceiptHeader.findUniqueOrThrow.mockResolvedValue({
      id: 'gr-1',
      grNumber: 'GR-1',
      status: DocumentStatus.POSTED,
      totalValue: new Prisma.Decimal('10.00'),
      items,
    });
    // Mock the postedReceipts findMany separately by extending tx:
    (tx.goodsReceiptHeader as any).findMany = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma(tx);
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      items,
    });
    const service = new GoodsReceiptsService(
      prisma,
      stockFactory(),
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(), ledgerPortStub() as never,
    );
    await service.post(adminUser, 'gr-1');

    expect(tx.$executeRaw).toHaveBeenCalled();
  });

  it('rejects a receipt that over-receives by splitting a product across lines', async () => {
    const line = (id: string) => ({
      id,
      productId: 'p1',
      quantity: new Prisma.Decimal(6),
      purchaseRate: new Prisma.Decimal(10),
      lineValue: new Prisma.Decimal(60),
      storageLocationId: 'loc-1',
      expiryDate: new Date('2027-12-31'),
    });
    const items = [line('l1'), line('l2')];
    const tx = buildTx();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      purchaseOrderId: 'po-1',
      items,
    });
    tx.purchaseOrderHeader.findUnique.mockResolvedValue({
      id: 'po-1',
      shopId: 's1',
      status: 'CONFIRMED',
      lifecycleStatus: 'CONFIRMED',
      items: [{ productId: 'p1', orderQty: new Prisma.Decimal(10), product: { productCode: 'RICE-5' } }],
    });
    (tx.goodsReceiptHeader as any).findMany = jest.fn().mockResolvedValue([]);
    const prisma = makePrisma(tx);
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      items,
    });
    const service = new GoodsReceiptsService(
      prisma,
      stockFactory(),
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(), ledgerPortStub() as never,
    );
    // 6 + 6 = 12 against an order of 10. The refusal names the product by its code.
    await expect(service.post(adminUser, 'gr-1')).rejects.toThrow('Partial GR exceeds PO quantity for product RICE-5. Remaining qty: 10');
  });

  describe('against an order of 15 on two lines', () => {
    const quantity = (value: number) => new Prisma.Decimal(value);
    const order = {
      id: 'po-1',
      shopId: 's1',
      status: 'CONFIRMED',
      items: [10, 5].map((orderQty) => ({ productId: 'p1', orderQty: quantity(orderQty), product: { productCode: 'RICE-5' } })),
    };
    const receive = (receiving: number, came: number[], wentBack: number[]) => {
      const tx = buildTx();
      tx.purchaseOrderHeader.findUnique.mockResolvedValue(order);
      (tx.goodsReceiptHeader as any).findMany = jest.fn().mockResolvedValue(came.map((value) => ({ status: 'POSTED', items: [{ productId: 'p1', quantity: quantity(value) }] })));
      tx.supplierReturn.findMany.mockResolvedValue(wentBack.map((value) => ({ status: 'DONE', items: [{ productId: 'p1', quantity: quantity(value) }] })));
      const service = new GoodsReceiptsService(
        makePrisma(tx), stockFactory(), numbersFactory(), auditFactory(), costingFactory(), emailNotificationsFactory(),
        documentPdfFactory(), documentEmailFactory(), notificationsFactory(), outboxFactory(), ledgerPortStub() as never,
      );
      return { tx, check: (service as any).validateAgainstPurchaseOrder(tx, null, 'po-1', [{ productId: 'p1', quantity: quantity(receiving) }], 's1') as Promise<void> };
    };

    it('takes what is left on both lines together, and no more', async () => {
      await expect(receive(3, [12], []).check).resolves.toBeUndefined();
      await expect(receive(4, [12], []).check).rejects.toThrow('for product RICE-5. Remaining qty: 3');
    });

    it('takes again what went back to the supplier, and no more', async () => {
      await expect(receive(1, [15], []).check).rejects.toThrow('Remaining qty: 0');
      const { tx, check } = receive(4, [15], [4]);
      await expect(check).resolves.toBeUndefined();
      // Only returns whose goods have left the shop.
      expect(tx.supplierReturn.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { purchaseOrderId: 'po-1', status: { in: ['POSTED', 'ACKNOWLEDGED', 'DONE'] } } }));
      await expect(receive(5, [15], [4]).check).rejects.toThrow('Remaining qty: 4');
    });
  });

  it('emits goods-receipt.created inside the posting transaction', async () => {
    const items = [
      {
        id: 'l1',
        productId: 'p1',
        quantity: new Prisma.Decimal(1),
        purchaseRate: new Prisma.Decimal(10),
        lineValue: new Prisma.Decimal(10),
        storageLocationId: 'loc-1',
        expiryDate: new Date('2027-12-31'),
      },
    ];
    const tx = buildTx({
      shop: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ costingMethod: 'AVERAGE', companyId: 'co-1' }),
      },
    });
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      purchaseOrderId: null,
      items,
    });
    tx.goodsReceiptHeader.findUniqueOrThrow.mockResolvedValue({
      id: 'gr-1',
      grNumber: 'GR-1',
      supplierName: 'ACME',
      shopId: 's1',
      status: DocumentStatus.POSTED,
      totalValue: new Prisma.Decimal('10.00'),
      items,
      shop: { id: 's1', shopName: 'Main', companyId: 'co-1' },
      purchaseOrder: { poNumber: 'PO-9' },
    });
    const prisma = makePrisma(tx);
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 's1',
      grNumber: 'GR-1',
      grDate: new Date('2026-04-01'),
      status: DocumentStatus.DRAFT,
      items,
    });
    const outbox = outboxFactory();
    const service = new GoodsReceiptsService(
      prisma,
      stockFactory(),
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emailNotificationsFactory(),
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outbox, ledgerPortStub() as never,
    );

    await service.post(adminUser, 'gr-1');

    expect(outbox.emit).toHaveBeenCalledTimes(1);
    expect(outbox.emit.mock.calls[0][0]).toBe(tx); // emitted inside the tx
    expect(outbox.emit.mock.calls[0][1]).toMatchObject({
      eventType: 'goods-receipt.created',
      eventVersion: 1,
      aggregateId: 'gr-1',
      companyId: 'co-1',
      payload: {
        goodsReceiptId: 'gr-1',
        grNumber: 'GR-1',
        supplierName: 'ACME',
        shopId: 's1',
        poNumber: 'PO-9',
      },
    });
  });
});

describe('GoodsReceiptsService hardening: drafts, idempotency, tenancy, races', () => {
  const draftDto = {
    shopId: 's1',
    grDate: '2026-04-01',
    supplierName: 'ACME',
    items: [{ productId: 'p1', quantity: 2, uom: 'PCS', purchaseRate: 10, storageLocationId: 'loc-1' }],
  };

  function createTx(overrides: Record<string, any> = {}): any {
    return buildTx({
      shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1', costingMethod: 'AVERAGE' }) },
      product: { findMany: jest.fn(async ({ where }: any) => where.id.in.map((id: string) => ({ id }))) },
      idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
      goodsReceiptHeader: {
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'gr-1', grNumber: 'GR-202605-00001', supplierName: 'ACME', status: DocumentStatus.DRAFT, shopId: 's1', items: [] }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn(),
      },
      ...overrides,
    });
  }

  /** No supplier bills, payments or returns hang off the receipt. */
  function noDownstream(prisma: any) {
    prisma.supplierBillHeader = { count: jest.fn().mockResolvedValue(0) };
    prisma.supplierPayment = { count: jest.fn().mockResolvedValue(0) };
    prisma.supplierReturn = { count: jest.fn().mockResolvedValue(0) };
    return prisma;
  }

  function serviceFor(prisma: any, stock = stockFactory(), emails = emailNotificationsFactory()) {
    return new GoodsReceiptsService(
      prisma,
      stock,
      numbersFactory(),
      auditFactory(),
      costingFactory(),
      emails,
      documentPdfFactory(),
      documentEmailFactory(),
      notificationsFactory(),
      outboxFactory(),
      ledgerPortStub() as never,
    );
  }

  it('Save as draft writes no stock ledger rows', async () => {
    const tx = createTx();
    const stock = stockFactory();
    const service = serviceFor(makePrisma(tx), stock);

    const created = await service.create(adminUser, draftDto as any);

    expect(created.status).toBe(DocumentStatus.DRAFT);
    expect(stock.postMovementOnce).not.toHaveBeenCalled();
  });

  it('replays a create with the same idempotency key: same receipt back, nothing created', async () => {
    const first = createTx();
    await serviceFor(makePrisma(first)).create(adminUser, { ...draftDto, idempotencyKey: 'gr-key-1' } as any);
    const stored = first.idempotencyKey.upsert.mock.calls[0][0].create.result;
    expect(stored).toEqual({ grId: 'gr-1', fingerprint: expect.any(String) });

    const retry = createTx();
    retry.idempotencyKey.findUnique.mockResolvedValue({ result: stored, expiresAt: null });
    retry.goodsReceiptHeader.findUnique.mockResolvedValue({ id: 'gr-1', shopId: 's1', status: DocumentStatus.DRAFT, items: [] });

    await expect(serviceFor(makePrisma(retry)).create(adminUser, { ...draftDto, idempotencyKey: 'gr-key-1' } as any)).resolves.toMatchObject({ id: 'gr-1' });
    expect(retry.goodsReceiptHeader.create).not.toHaveBeenCalled();
  });

  it('gives the receipt of a key before checking again, also when a check would now refuse it', async () => {
    const first = createTx();
    await serviceFor(makePrisma(first)).create(adminUser, { ...draftDto, idempotencyKey: 'gr-key-2' } as any);
    const stored = first.idempotencyKey.upsert.mock.calls[0][0].create.result;

    const retry = createTx();
    retry.idempotencyKey.findUnique.mockResolvedValue({ result: stored, expiresAt: null });
    retry.goodsReceiptHeader.findUnique.mockResolvedValue({ id: 'gr-1', shopId: 's1', status: DocumentStatus.DRAFT, items: [] });
    const prisma = makePrisma(retry);
    // The storage place was switched off after the first send.
    prisma.storageLocation.findMany = jest.fn().mockResolvedValue([]);

    await expect(serviceFor(prisma).create(adminUser, { ...draftDto, idempotencyKey: 'gr-key-2' } as any)).resolves.toMatchObject({ id: 'gr-1' });
    expect(prisma.storageLocation.findMany).not.toHaveBeenCalled();
    expect(retry.goodsReceiptHeader.create).not.toHaveBeenCalled();
  });

  it('rejects a receipt line whose product belongs to another company', async () => {
    const tx = createTx({ product: { findMany: jest.fn().mockResolvedValue([]) } });
    const service = serviceFor(makePrisma(tx));

    await expect(service.create(adminUser, draftDto as any)).rejects.toThrow('One or more products do not belong to this organisation');
    expect(tx.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['p1'] }, companyId: 'co-1' } }));
    expect(tx.goodsReceiptHeader.create).not.toHaveBeenCalled();
  });

  it('another company or a shop-restricted user cannot create a receipt for a plant they do not hold (403)', async () => {
    const otherCompany: RequestUser = { ...adminUser, id: 'user-b', companyId: 'co-2', tenantShopIds: ['s9'] };
    const shopUser: RequestUser = { ...adminUser, id: 'user-shop', role: RoleName.SHOP_USER, shopId: 's2', tenantShopIds: ['s1', 's2'] };
    const prisma = makePrisma(createTx());
    const service = serviceFor(prisma);

    await expect(service.create(otherCompany, draftDto as any)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create(shopUser, draftDto as any)).rejects.toBeInstanceOf(ForbiddenException);
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({ id: 'gr-1', shopId: 's1', status: DocumentStatus.DRAFT });
    await expect(service.get(otherCompany, 'gr-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.post(shopUser, 'gr-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('an edit that loses the race to a post re-reads the status inside the transaction and is refused', async () => {
    const tx = createTx();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({ status: DocumentStatus.POSTED });
    const prisma = noDownstream(makePrisma(tx));
    const service = serviceFor(prisma);
    jest.spyOn(service, 'get').mockResolvedValue({ id: 'gr-1', shopId: 's1', status: DocumentStatus.DRAFT, grDate: new Date('2026-04-01'), items: [], receiptSource: 'OUTSIDE' } as never);

    await expect(service.update(adminUser, 'gr-1', { supplierName: 'Changed' } as any)).rejects.toThrow('not allowed in status POSTED');
    expect(tx.goodsReceiptItem.deleteMany).not.toHaveBeenCalled();
  });

  it('a post retried with the same key returns the receipt without posting or alerting again', async () => {
    const tx = createTx();
    const prisma = makePrisma(tx);
    prisma.idempotencyKey = {
      findUnique: jest.fn().mockResolvedValue({ result: { documentId: 'gr-1' }, expiresAt: null }),
    };
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({ id: 'gr-1', shopId: 's1', status: DocumentStatus.POSTED, items: [] });
    const stock = stockFactory();
    const emails = emailNotificationsFactory();
    const service = serviceFor(prisma, stock, emails);

    await expect(service.post(adminUser, 'gr-1', 'post-key')).resolves.toMatchObject({ id: 'gr-1', status: DocumentStatus.POSTED });
    expect(prisma.idempotencyKey.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'company:co-1:goods-receipt:post:gr-1:post-key' } }));
    expect(stock.postMovementOnce).not.toHaveBeenCalled();
    expect(emails.sendInternalAlert).not.toHaveBeenCalled();
    // Without the key (or with another) the duplicate is still a conflict.
    prisma.idempotencyKey.findUnique.mockResolvedValue(null);
    await expect(service.post(adminUser, 'gr-1', 'other-key')).rejects.toBeInstanceOf(DocumentAlreadyPostedException);
  });

  it('a successful post stores its idempotency key inside the posting transaction', async () => {
    const items = [
      { id: 'l1', productId: 'p1', quantity: new Prisma.Decimal(1), purchaseRate: new Prisma.Decimal(10), lineValue: new Prisma.Decimal(10), storageLocationId: 'loc-1', expiryDate: new Date('2027-12-31') },
    ];
    const tx = createTx();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({ id: 'gr-1', shopId: 's1', grNumber: 'GR-1', grDate: new Date('2026-04-01'), status: DocumentStatus.DRAFT, purchaseOrderId: null, items });
    tx.goodsReceiptHeader.findUniqueOrThrow.mockResolvedValue({ id: 'gr-1', grNumber: 'GR-1', supplierName: 'ACME', shopId: 's1', status: DocumentStatus.POSTED, items, shop: { id: 's1', shopName: 'Main' } });
    const prisma = makePrisma(tx);
    prisma.goodsReceiptHeader.findUnique.mockResolvedValue({ id: 'gr-1', shopId: 's1', grDate: new Date('2026-04-01'), status: DocumentStatus.DRAFT, items });
    const service = serviceFor(prisma);

    await service.post(adminUser, 'gr-1', 'post-key');

    expect(tx.idempotencyKey.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: 'company:co-1:goods-receipt:post:gr-1:post-key' }, create: expect.objectContaining({ result: { documentId: 'gr-1' } }) }),
    );
  });

  it('deleting is conditional on the status read, so a concurrently posted receipt is not deleted', async () => {
    const prisma = noDownstream(makePrisma(createTx()));
    prisma.goodsReceiptHeader.deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    const service = serviceFor(prisma);
    jest.spyOn(service, 'get').mockResolvedValue({ id: 'gr-1', shopId: 's1', status: DocumentStatus.DRAFT } as never);

    await expect(service.remove(adminUser, 'gr-1')).rejects.toThrow('Goods receipt changed while deleting');
    expect(prisma.goodsReceiptHeader.deleteMany).toHaveBeenCalledWith({ where: { id: 'gr-1', status: DocumentStatus.DRAFT } });
  });
});
