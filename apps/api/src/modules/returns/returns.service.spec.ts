import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ReturnStatus, SupplierReturnReasonCode } from '@prisma/client';
import { ReturnsService } from './returns.service';
import { billingPortStub } from '../../common/ledger-port/billing-port.testing';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import { applyDebitToSupplierBill } from '../supplier-bills/apply-debit';
import { supplierReturnAmounts } from '../supplier-bills/supplier-return-lines';
import { fakeStockValuation } from '../stock/stock-valuation.fake-spec';

function makeBaseReturn(status: ReturnStatus = ReturnStatus.DRAFT) {
  return {
    id: 'ret-1',
    returnNumber: 'RMO-001',
    returnDate: new Date('2026-05-25'),
    shopId: 'shop-1',
    supplierName: 'Acme Supplies',
    supplierId: 'sup-1',
    purchaseOrderId: 'po-1',
    goodsReceiptId: 'gr-1',
    supplierRef: 'SUP-REF-1',
    reason: null,
    remarks: 'Damaged carton',
    internalCcEmail: 'buyer@example.com',
    status,
    totalValue: new Prisma.Decimal(200),
    postedAt: null,
    submittedAt: null,
    acknowledgedAt: null,
    emailSentAt: null,
    ackTokenHash: 'hashed-token',
    emailMessageId: null,
    createdAt: new Date('2026-05-25'),
    updatedAt: new Date('2026-05-25'),
    createdById: 'user-1',
    updatedById: null,
    shop: {
      id: 'shop-1',
      shopName: 'Main Plant',
      shopNumber: 'P-01',
      email: 'plant@example.com',
      companyId: 'company-1',
      company: { companyName: 'Softdigit Consulting' },
    },
    supplier: {
      id: 'sup-1',
      supplierName: 'Acme Supplies',
      email: 'supplier@example.com',
      city: null,
      state: null,
      country: null,
    },
    purchaseOrder: {
      id: 'po-1',
      poNumber: 'PO-001',
      supplier: 'Acme Supplies',
    },
    goodsReceipt: {
      id: 'gr-1',
      grNumber: 'GR-001',
      grDate: new Date('2026-05-20'),
      supplierName: 'Acme Supplies',
      purchaseOrderId: 'po-1',
    },
    images: [
      {
        id: 'img-header-1',
        returnId: 'ret-1',
        returnItemId: null,
        filePath: 'returns/ret-1/damage.jpg',
        publicUrl: '/uploads/returns/ret-1/damage.jpg',
        originalFilename: 'damage.jpg',
        mimeType: 'image/jpeg',
        createdAt: new Date('2026-05-25'),
        updatedAt: new Date('2026-05-25'),
        createdById: 'user-1',
      },
    ],
    items: [
      {
        id: 'line-1',
        returnId: 'ret-1',
        goodsReceiptItemId: 'gri-1',
        productId: 'prod-1',
        quantity: new Prisma.Decimal(2),
        grnQuantity: new Prisma.Decimal(5),
        uom: 'UNIT',
        unitCost: new Prisma.Decimal(100),
        lineValue: new Prisma.Decimal(200),
        reasonCode: SupplierReturnReasonCode.DAMAGED,
        product: {
          id: 'prod-1',
          productCode: 'P-100',
          description: 'Widget',
        },
        goodsReceiptItem: {
          id: 'gri-1',
          quantity: new Prisma.Decimal(5),
          uom: 'UNIT',
          product: {
            id: 'prod-1',
            productCode: 'P-100',
            description: 'Widget',
          },
        },
        images: [
          {
            id: 'img-item-1',
            returnId: 'ret-1',
            returnItemId: 'line-1',
            filePath: 'returns/ret-1/damage-item.jpg',
            publicUrl: '/uploads/returns/ret-1/damage-item.jpg',
            originalFilename: 'damage-item.jpg',
            mimeType: 'image/jpeg',
            createdAt: new Date('2026-05-25'),
            updatedAt: new Date('2026-05-25'),
            createdById: 'user-1',
          },
        ],
      },
    ],
  } as any;
}

function makeService() {
  const tx = {
    goodsReceiptHeader: { findUnique: jest.fn() },
    // Pricing a return reads the supplier's GST state, the receipt's bill (none here) and the products' rates.
    supplier: { findFirst: jest.fn(), findUnique: jest.fn().mockResolvedValue({ taxId: null, state: null }) },
    product: { findMany: jest.fn().mockResolvedValue([]) },
    hsnCode: { findMany: jest.fn().mockResolvedValue([]) },
    supplierReturn: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    supplierReturnItem: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    supplierReturnImage: {
      create: jest.fn(),
      findFirst: jest.fn(),
      delete: jest.fn(),
    },
    shop: { findUnique: jest.fn() },
    supplierBillHeader: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  } as any;

  const prisma = {
    ...tx,
    $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  } as any;
  const stock = { postMovementOnce: jest.fn() } as any;
  const costing = { recordOutflow: jest.fn(), recordInflow: jest.fn() } as any;
  const numbers = { nextConfiguredNumber: jest.fn() } as any;
  const audit = { log: jest.fn(), logTenant: jest.fn(), logPlatform: jest.fn() } as any;
  const config = {
    get: jest.fn((key: string, fallback?: string) => {
      if (key === 'PUBLIC_WEB_URL') return 'http://localhost:5173';
      return fallback;
    }),
  } as unknown as ConfigService;
  const returnImages = {
    store: jest.fn(),
    remove: jest.fn(),
    read: jest.fn(),
  } as any;

  const emailNotifications = {
    prepareTemplateForShop: jest.fn().mockResolvedValue({
      enabled: true,
      subject: 'Return notice',
      text: 'Return notice text',
      html: '<p>Return notice</p>',
      context: {},
    }),
  } as any;
  const documentEmail = {
    sendGoodsReturnEmail: jest.fn().mockResolvedValue({ sent: true }),
  } as any;
  const modules = { assertEnabled: jest.fn().mockResolvedValue(undefined) } as any;

  // The books' pricing and debit are plain functions over the transaction: run the real ones, so these specs still
  // see the supplier bill priced and set off.
  const billing = billingPortStub();
  billing.supplierReturnAmounts.mockImplementation(supplierReturnAmounts);
  billing.applyDebitToSupplierBill.mockImplementation((tx, debit) => applyDebitToSupplierBill(tx, debit, debit.userId));

  const service = new ReturnsService(
    prisma,
    stock,
    fakeStockValuation(stock, costing) as any,
    numbers,
    audit,
    config,
    returnImages,
    emailNotifications,
    documentEmail,
    modules,
    ledgerPortStub() as never,
    billing as never,
  );

  return { service, prisma, tx, stock, costing, numbers, audit, returnImages, emailNotifications, documentEmail, modules, billing };
}

describe('ReturnsService', () => {
  it('rejects a supplier return draft when quantity exceeds remaining GR quantity', async () => {
    const { service, tx } = makeService();
    tx.goodsReceiptHeader.findUnique.mockResolvedValue({
      id: 'gr-1',
      shopId: 'shop-1',
      status: 'POSTED',
      supplierName: 'Acme Supplies',
      purchaseOrderId: 'po-1',
      shop: {
        id: 'shop-1',
        companyId: 'company-1',
        shopName: 'Main Plant',
        company: { companyName: 'Softdigit Consulting' },
      },
      purchaseOrder: { id: 'po-1', supplier: 'Acme Supplies' },
      items: [
        {
          id: 'gri-1',
          productId: 'prod-1',
          quantity: new Prisma.Decimal(5),
          uom: 'UNIT',
          purchaseRate: new Prisma.Decimal(100),
          product: { id: 'prod-1', productCode: 'P-100', description: 'Widget' },
        },
      ],
    });
    tx.supplier.findFirst.mockResolvedValue({
      id: 'sup-1',
      supplierName: 'Acme Supplies',
      email: 'supplier@example.com',
    });
    tx.supplierReturnItem.findMany.mockResolvedValue([
      { goodsReceiptItemId: 'gri-1', quantity: new Prisma.Decimal(4) },
    ]);

    await expect(
      service.createSupplierReturn(
        { id: 'user-1', shopId: 'shop-1', role: 'ADMIN', permissions: [] } as any,
        {
          goodsReceiptId: 'gr-1',
          items: [
            {
              goodsReceiptItemId: 'gri-1',
              returnQty: 2,
              reasonCode: SupplierReturnReasonCode.DAMAGED,
            },
          ],
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('submits a supplier return email without posting stock movements', async () => {
    const { service, prisma, tx, stock, returnImages, emailNotifications, documentEmail } = makeService();
    const draft = makeBaseReturn(ReturnStatus.DRAFT);
    prisma.supplierReturn.findUnique.mockResolvedValue(draft);
    tx.supplierReturn.update.mockResolvedValue({
      ...draft,
      status: ReturnStatus.SUBMITTED,
      submittedAt: new Date(),
      emailSentAt: new Date(),
    });
    emailNotifications.prepareTemplateForShop.mockResolvedValue({
      enabled: true,
      subject: 'Return notice',
      text: 'Return notice text',
      html: '<p>Return notice</p>',
      context: {},
    });
    documentEmail.sendGoodsReturnEmail.mockResolvedValue({ sent: true });
    returnImages.read.mockResolvedValue(Buffer.from('image'));

    const result = await service.submitSupplierReturn(
      { id: 'user-1', shopId: 'shop-1', role: 'ADMIN', permissions: [] } as any,
      'ret-1',
    );

    expect(documentEmail.sendGoodsReturnEmail).toHaveBeenCalledTimes(1);
    expect(stock.postMovementOnce).not.toHaveBeenCalled();
    expect(result.status).toBe(ReturnStatus.SUBMITTED);
  });

  it('posts stock only after supplier acknowledgement', async () => {
    const { service, prisma, tx, stock, costing } = makeService();
    const submitted = makeBaseReturn(ReturnStatus.SUBMITTED);
    prisma.supplierReturn.findFirst.mockResolvedValue(submitted);
    tx.supplierReturn.updateMany.mockResolvedValue({ count: 1 });
    tx.shop.findUnique.mockResolvedValue({ costingMethod: 'AVERAGE' });
    costing.recordOutflow.mockResolvedValue({ unitCost: new Prisma.Decimal(100) });
    tx.supplierReturn.update.mockResolvedValue({
      ...submitted,
      status: ReturnStatus.DONE,
      acknowledgedAt: new Date(),
      postedAt: new Date(),
    });

    const result = await service.acknowledgeSupplierReturn('plain-token');

    expect(costing.recordOutflow).toHaveBeenCalledTimes(1);
    expect(stock.postMovementOnce).toHaveBeenCalledTimes(1);
    expect(result.returnOrder.status).toBe(ReturnStatus.DONE);
  });

  it('sets an acknowledged return against the open bill for its goods receipt (debit note)', async () => {
    const { service, prisma, tx, costing } = makeService();
    const submitted = makeBaseReturn(ReturnStatus.SUBMITTED);
    prisma.supplierReturn.findFirst.mockResolvedValue(submitted);
    tx.supplierReturn.updateMany.mockResolvedValue({ count: 1 });
    tx.shop.findUnique.mockResolvedValue({ costingMethod: 'AVERAGE' });
    costing.recordOutflow.mockResolvedValue({ unitCost: new Prisma.Decimal(100) });
    tx.supplierReturn.update.mockResolvedValue({ ...submitted, status: ReturnStatus.DONE });
    const bill = {
      id: 'bill-1', goodsReceiptId: submitted.goodsReceiptId, status: 'PARTIALLY_PAID',
      totalValue: new Prisma.Decimal(1000), paidValue: new Prisma.Decimal(950), debitedValue: new Prisma.Decimal(0),
    };
    tx.supplierBillHeader.findMany.mockResolvedValue([bill]);

    await service.acknowledgeSupplierReturn('plain-token');

    // Capped at the bill's open balance (50), which settles the bill.
    const update = tx.supplierBillHeader.updateMany.mock.calls[0][0];
    expect(update.where).toEqual({ id: 'bill-1', paidValue: bill.paidValue, debitedValue: bill.debitedValue });
    expect(update.data).toMatchObject({ debitedValue: new Prisma.Decimal(50), status: 'PAID' });
    expect(tx.supplierReturn.update).toHaveBeenCalledWith({ where: { id: submitted.id }, data: { debitedAmount: new Prisma.Decimal(50), supplierBillId: 'bill-1' } });
  });

  it('treats repeated acknowledgement as idempotent', async () => {
    const { service, prisma, stock } = makeService();
    prisma.supplierReturn.findFirst.mockResolvedValue(makeBaseReturn(ReturnStatus.DONE));

    const result = await service.acknowledgeSupplierReturn('plain-token');

    expect(stock.postMovementOnce).not.toHaveBeenCalled();
    expect(result.message).toMatch(/already been acknowledged/i);
  });

  describe('public acknowledgement links when the returns module is disabled', () => {
    const disabled = () => {
      const built = makeService();
      const submitted = makeBaseReturn(ReturnStatus.SUBMITTED);
      built.prisma.supplierReturn.findFirst.mockResolvedValue(submitted);
      built.modules.assertEnabled.mockRejectedValue(new ForbiddenException({ code: 'MODULE_DISABLED' }));
      return { ...built, submitted };
    };

    it('checks the module of the company the token belongs to', async () => {
      const { service, prisma, modules } = makeService();
      const submitted = makeBaseReturn(ReturnStatus.SUBMITTED);
      prisma.supplierReturn.findFirst.mockResolvedValue(submitted);

      await service.getSupplierReturnPublic('plain-token');

      expect(modules.assertEnabled).toHaveBeenCalledWith(submitted.shop.companyId, submitted.shopId, 'returns');
    });

    it('refuses the preview', async () => {
      const { service } = disabled();
      await expect(service.getSupplierReturnPublic('plain-token')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses the acknowledgement and posts no stock', async () => {
      const { service, stock } = disabled();
      await expect(service.acknowledgeSupplierReturn('plain-token')).rejects.toBeInstanceOf(ForbiddenException);
      expect(stock.postMovementOnce).not.toHaveBeenCalled();
    });
  });
});
