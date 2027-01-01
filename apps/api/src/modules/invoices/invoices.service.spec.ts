import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { pricingOff } from '../pricing/line-pricing.testing';
import { InvoiceStatus, Prisma, RoleName, SalesOrderStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { InvoicesService } from './invoices.service';

const adminUser: RequestUser = {
  id: 'user-admin',
  email: 'admin@example.com',
  role: RoleName.ADMIN,
  shopId: null,
  companyId: 'co-1',
  tenantShopIds: ['s1'],
  permissions: [],
};

const subscriptions = () =>
  ({
    assertFeatureForShop: jest.fn().mockResolvedValue(undefined),
  }) as any;

function buildTx() {
  const create = jest.fn();
  return {
    $queryRaw: jest.fn().mockResolvedValue([]),
    // Prices exclusive of GST here (the MRP basis is covered by its own tests).
    companySetting: { findUnique: jest.fn().mockResolvedValue({ value: 'false' }) },
    salesOrderHeader: { findUnique: jest.fn() },
    // The service creates the header, then reads it back with its lines: return what create returned.
    invoiceHeader: { create, findUniqueOrThrow: jest.fn(async () => create.mock.results.at(-1)?.value) },
    invoiceItem: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    shop: {
      findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1', taxId: null }),
      findFirst: jest.fn().mockResolvedValue({ id: 's1', taxId: null, gstRegistration: null }),
    },
    // The place of supply comes from the customer: unregistered, no state, so the shop's own.
    customer: { findUnique: jest.fn().mockResolvedValue({ taxId: null, state: null }) },
    // No tax rules: the invoice's tax posts to the default accounts.
    taxRule: { findMany: jest.fn().mockResolvedValue([]) },
    gstRegistration: { findFirst: jest.fn().mockResolvedValue(null) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: 'INR' }) },
  };
}

function makePrisma(tx: any) {
  return {
    $transaction: async (fn: (t: any) => any) => fn(tx),
    customer: {
      findUnique: jest.fn().mockResolvedValue({ shopId: 's1', taxId: null }),
    },
    // An undated invoice is dated today in its shop's calendar: no settings found, so India's.
    shop: { findUnique: jest.fn().mockResolvedValue(null) },
  } as any;
}

const emailNotifications = () =>
  ({
    prepareTemplateForShop: jest.fn(),
  }) as any;
const mail = () =>
  ({
    isConfigured: jest.fn().mockReturnValue(false),
    sendInvoiceCreated: jest.fn(),
  }) as any;

function makeInvoicesService(prisma: any, audit = auditFactory(), numbers = numbersFactory()) {
  return new InvoicesService(
    prisma,
    audit,
    numbers,
    subscriptions(),
    emailNotifications(),
    mail(), { post: jest.fn().mockResolvedValue(null), reverseOrMirror: jest.fn().mockResolvedValue(null), cashOrBankAccount: jest.fn().mockResolvedValue(null) } as never, { applySchedule: jest.fn().mockResolvedValue(null), assertWithinCreditLimit: jest.fn().mockResolvedValue({ overridden: false }) } as never, { requestInTx: jest.fn().mockResolvedValue(null), beforeVoid: jest.fn().mockResolvedValue(undefined) } as never,
    { createForDocument: jest.fn().mockResolvedValue([]), cancelForDocument: jest.fn().mockResolvedValue(0) } as never,
    pricingOff,
  );
}

const auditFactory = () => ({
  log: jest.fn().mockResolvedValue(undefined),
  logTenant: jest.fn().mockResolvedValue(undefined),
  logPlatform: jest.fn().mockResolvedValue(undefined),
}) as any;
const numbersFactory = (n = 'INV-202605-00001') =>
  ({ nextConfiguredNumber: jest.fn().mockResolvedValue(n) }) as any;

describe('InvoicesService.create', () => {
  it('rejects when shopId is unavailable', async () => {
    const tx = buildTx();
    const service = makeInvoicesService(makePrisma(tx));
    await expect(
      service.create(adminUser, { customerId: 'c1', totalValue: 10 } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects when totalValue is negative', async () => {
    const tx = buildTx();
    const service = makeInvoicesService(makePrisma(tx));
    await expect(
      service.create(adminUser, { shopId: 's1', customerId: 'c1', totalValue: -5 } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects invoicing a DRAFT sales order', async () => {
    const tx = buildTx();
    tx.salesOrderHeader.findUnique.mockResolvedValue({
      id: 'so-1',
      shopId: 's1',
      status: SalesOrderStatus.DRAFT,
      invoices: [],
    });
    const service = makeInvoicesService(makePrisma(tx));

    await expect(
      service.create(adminUser, {
        shopId: 's1',
        customerId: 'c1',
        salesOrderId: 'so-1',
        totalValue: 10,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects invoicing a CANCELLED sales order', async () => {
    const tx = buildTx();
    tx.salesOrderHeader.findUnique.mockResolvedValue({
      id: 'so-1',
      shopId: 's1',
      status: SalesOrderStatus.CANCELLED,
      invoices: [],
    });
    const service = makeInvoicesService(makePrisma(tx));

    await expect(
      service.create(adminUser, {
        shopId: 's1',
        customerId: 'c1',
        salesOrderId: 'so-1',
        totalValue: 10,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects invoicing a sales order that already has a non-VOID invoice', async () => {
    const tx = buildTx();
    tx.salesOrderHeader.findUnique.mockResolvedValue({
      id: 'so-1',
      shopId: 's1',
      status: SalesOrderStatus.CONFIRMED,
      invoices: [{ id: 'inv-existing', status: InvoiceStatus.ISSUED }],
    });
    const service = makeInvoicesService(makePrisma(tx));

    await expect(
      service.create(adminUser, {
        shopId: 's1',
        customerId: 'c1',
        salesOrderId: 'so-1',
        totalValue: 10,
      } as any),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects when sales order belongs to a different shop', async () => {
    const tx = buildTx();
    tx.salesOrderHeader.findUnique.mockResolvedValue({
      id: 'so-1',
      shopId: 'OTHER',
      status: SalesOrderStatus.CONFIRMED,
      invoices: [],
    });
    const service = makeInvoicesService(makePrisma(tx));

    await expect(
      service.create(adminUser, {
        shopId: 's1',
        customerId: 'c1',
        salesOrderId: 'so-1',
        totalValue: 10,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reports NotFoundException when the referenced sales order is missing', async () => {
    const tx = buildTx();
    tx.salesOrderHeader.findUnique.mockResolvedValue(null);
    const service = makeInvoicesService(makePrisma(tx));

    await expect(
      service.create(adminUser, {
        shopId: 's1',
        customerId: 'c1',
        salesOrderId: 'so-missing',
        totalValue: 10,
      } as any),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('happy path issues an invoiceNumber via DocumentNumberService and audits', async () => {
    const tx = buildTx();
    tx.invoiceHeader.create.mockResolvedValue({
      id: 'inv-1',
      invoiceNumber: 'INV-202605-00001',
      customerId: 'c1',
      totalValue: new Prisma.Decimal('10.00'),
      salesOrderId: null,
    });
    const numbers = numbersFactory('INV-202605-00001');
    const audit = auditFactory();
    const service = makeInvoicesService(makePrisma(tx), audit, numbers);

    const created = await service.create(adminUser, {
      shopId: 's1',
      customerId: 'c1',
      totalValue: 10,
    } as any);

    expect(numbers.nextConfiguredNumber).toHaveBeenCalledTimes(1);
    expect(tx.invoiceHeader.create).toHaveBeenCalledTimes(1);
    const data = tx.invoiceHeader.create.mock.calls[0][0].data;
    expect(data.invoiceNumber).toBe('INV-202605-00001');
    expect(data.status).toBe(InvoiceStatus.ISSUED);
    expect(new Prisma.Decimal(data.totalValue).toFixed(2)).toBe('10.00');
    // A manual invoice is in the tenant's base currency, not the column's USD default.
    expect(data.currency).toBe('INR');
    expect(audit.logTenant).toHaveBeenCalledTimes(1);
    expect(audit.logTenant.mock.calls[0][2]).toBe(tx);
    expect(created.id).toBe('inv-1');
  });

  it('honors a client-provided invoiceNumber instead of allocating', async () => {
    const tx = buildTx();
    tx.invoiceHeader.create.mockResolvedValue({
      id: 'inv-1',
      invoiceNumber: 'CUSTOM-1',
      customerId: 'c1',
      totalValue: new Prisma.Decimal('5.00'),
      salesOrderId: null,
    });
    const numbers = numbersFactory();
    const service = makeInvoicesService(makePrisma(tx), auditFactory(), numbers);

    await service.create(adminUser, {
      shopId: 's1',
      customerId: 'c1',
      totalValue: 5,
      invoiceNumber: 'CUSTOM-1',
    } as any);

    expect(numbers.nextConfiguredNumber).not.toHaveBeenCalled();
    expect(tx.invoiceHeader.create.mock.calls[0][0].data.invoiceNumber).toBe('CUSTOM-1');
  });
});

describe('InvoicesService.create for a walk-in buyer', () => {
  function walkInSetup(customerCode = 'WALK-IN') {
    const tx = buildTx();
    tx.invoiceHeader.create.mockResolvedValue({ id: 'inv-1', invoiceNumber: 'INV-1', customerId: 'walkin', totalValue: new Prisma.Decimal('10.00'), salesOrderId: null });
    const prisma = makePrisma(tx);
    prisma.customer.upsert = jest.fn().mockResolvedValue({ id: 'walkin', shopId: 's1', customerCode: 'WALK-IN' });
    prisma.customer.findUnique.mockResolvedValue({ shopId: 's1', taxId: null, customerName: 'Walk-in customer', salesPersonId: null, customerCode });
    return { tx, prisma, service: makeInvoicesService(prisma) };
  }

  it("bills the plant's walk-in customer and keeps the buyer's name and mobile number", async () => {
    const { tx, prisma, service } = walkInSetup();
    await service.create(adminUser, { shopId: 's1', walkIn: true, walkInName: ' Ravi  Kumar ', walkInPhone: '98765 43210', totalValue: 10 } as any);
    expect(prisma.customer.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { shopId_customerCode: { shopId: 's1', customerCode: 'WALK-IN' } } }));
    const data = tx.invoiceHeader.create.mock.calls[0][0].data;
    expect(data).toEqual(expect.objectContaining({ walkInName: 'Ravi Kumar', walkInPhone: '9876543210' }));
  });

  it('takes the mobile number as optional, but not the name', async () => {
    const { tx, service } = walkInSetup();
    await service.create(adminUser, { shopId: 's1', walkIn: true, walkInName: 'Ravi', totalValue: 10 } as any);
    expect(tx.invoiceHeader.create.mock.calls[0][0].data).toEqual(expect.objectContaining({ walkInName: 'Ravi', walkInPhone: null }));
    await expect(service.create(adminUser, { shopId: 's1', walkIn: true, walkInPhone: '9876543210', totalValue: 10 } as any)).rejects.toThrow("Enter the walk-in customer's name");
    await expect(service.create(adminUser, { shopId: 's1', walkIn: true, walkInName: 'Ravi', walkInPhone: '12ab', totalValue: 10 } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it("refuses a buyer's name for a named customer, and walkIn together with a customer", async () => {
    const { tx, service } = walkInSetup('C-0001');
    await expect(service.create(adminUser, { shopId: 's1', customerId: 'c1', walkInName: 'Ravi', totalValue: 10 } as any)).rejects.toThrow('only kept for the walk-in customer');
    await expect(service.create(adminUser, { shopId: 's1', customerId: 'c1', walkIn: true, walkInName: 'Ravi', totalValue: 10 } as any)).rejects.toThrow('leave customerId out');
    expect(tx.invoiceHeader.create).not.toHaveBeenCalled();
  });

  it('keeps no buyer details on an invoice to a named customer', async () => {
    const { tx, service } = walkInSetup('C-0001');
    await service.create(adminUser, { shopId: 's1', customerId: 'c1', totalValue: 10 } as any);
    expect(tx.invoiceHeader.create.mock.calls[0][0].data).toEqual(expect.objectContaining({ walkInName: null, walkInPhone: null }));
  });
});

describe('InvoicesService.voidInvoice', () => {
  const issued = {
    id: 'inv-1',
    invoiceNumber: 'INV-1',
    shopId: 's1',
    status: InvoiceStatus.ISSUED,
    totalValue: new Prisma.Decimal('100.00'),
    paidValue: new Prisma.Decimal('0.00'),
    creditedValue: new Prisma.Decimal('0.00'),
  };

  function setup(invoice: Record<string, unknown> | null = issued, counts = { eway: 0, credit: 0 }, updated = 1, pledgedIn: string | null = null) {
    const tx = {
      invoiceHeader: {
        findUnique: jest.fn().mockResolvedValue(invoice),
        updateMany: jest.fn().mockResolvedValue({ count: updated }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ ...invoice, status: InvoiceStatus.VOID }),
      },
      ewayBill: { count: jest.fn().mockResolvedValue(counts.eway) },
      creditNote: { count: jest.fn().mockResolvedValue(counts.credit) },
      invoiceDiscountingInvoice: { findUnique: jest.fn().mockResolvedValue(pledgedIn ? { discounting: { discountingNumber: pledgedIn } } : null) },
      paymentRequest: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const audit = auditFactory();
    const service = makeInvoicesService({ $transaction: async (fn: (t: any) => any) => fn(tx) }, audit);
    return { service, tx, audit };
  }

  it('voids an unpaid invoice, keeping it with the reason, and audits it', async () => {
    const { service, tx, audit } = setup();
    const result = await service.voidInvoice(adminUser, 'inv-1', { reason: '  Wrong customer  ' });
    expect(result.status).toBe(InvoiceStatus.VOID);
    expect(tx.invoiceHeader.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv-1', status: InvoiceStatus.ISSUED, paidValue: issued.paidValue, creditedValue: issued.creditedValue },
      data: expect.objectContaining({ status: InvoiceStatus.VOID, voidedById: 'user-admin', voidReason: 'Wrong customer', voidedAt: expect.any(Date) }),
    });
    expect(audit.logTenant.mock.calls[0][1]).toEqual(expect.objectContaining({ entityType: 'INVOICE', entityId: 'inv-1', newValues: expect.objectContaining({ status: InvoiceStatus.VOID }) }));
  });

  it('ends the payment requests that still ask for it', async () => {
    const { service, tx, audit } = setup();
    tx.paymentRequest.updateMany.mockResolvedValue({ count: 2 });
    await service.voidInvoice(adminUser, 'inv-1', { reason: 'Wrong customer' });
    expect(tx.paymentRequest.updateMany).toHaveBeenCalledWith({ where: { invoiceId: 'inv-1', status: 'OPEN' }, data: { status: 'CANCELLED', cancelledAt: expect.any(Date) } });
    expect(audit.logTenant.mock.calls[0][1].newValues).toMatchObject({ paymentRequestsCancelled: 2 });
  });

  it('refuses a paid, partly paid or credited invoice', async () => {
    for (const invoice of [
      { ...issued, status: InvoiceStatus.PAID, paidValue: new Prisma.Decimal('100.00') },
      { ...issued, status: InvoiceStatus.PARTIALLY_PAID, paidValue: new Prisma.Decimal('10.00') },
      { ...issued, creditedValue: new Prisma.Decimal('5.00') },
    ]) {
      const { service, tx } = setup(invoice);
      await expect(service.voidInvoice(adminUser, 'inv-1', { reason: 'mistake' })).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.invoiceHeader.updateMany).not.toHaveBeenCalled();
    }
  });

  it('refuses an invoice pledged to a bank in a live invoice discounting', async () => {
    const { service, tx } = setup(issued, { eway: 0, credit: 0 }, 1, 'INVD-00003');
    await expect(service.voidInvoice(adminUser, 'inv-1', { reason: 'mistake' })).rejects.toThrow('The invoice is pledged in invoice discounting INVD-00003: settle or cancel that first');
    expect(tx.invoiceDiscountingInvoice.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { liveInvoiceId: 'inv-1' } }));
    expect(tx.invoiceHeader.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an invoice with a live e-way bill or a credit note', async () => {
    await expect(setup(issued, { eway: 1, credit: 0 }).service.voidInvoice(adminUser, 'inv-1', { reason: 'mistake' })).rejects.toThrow(/e-way bill/);
    await expect(setup(issued, { eway: 0, credit: 1 }).service.voidInvoice(adminUser, 'inv-1', { reason: 'mistake' })).rejects.toThrow(/credit notes/);
  });

  it('reports an already void invoice, a missing one, and a concurrent payment', async () => {
    await expect(setup({ ...issued, status: InvoiceStatus.VOID }).service.voidInvoice(adminUser, 'inv-1', { reason: 'mistake' })).rejects.toBeInstanceOf(ConflictException);
    await expect(setup(null).service.voidInvoice(adminUser, 'inv-1', { reason: 'mistake' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup(issued, { eway: 0, credit: 0 }, 0).service.voidInvoice(adminUser, 'inv-1', { reason: 'mistake' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires a real reason', async () => {
    const { service } = setup();
    await expect(service.voidInvoice(adminUser, 'inv-1', { reason: '  a ' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
