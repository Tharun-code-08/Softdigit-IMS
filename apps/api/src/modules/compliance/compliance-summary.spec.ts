import { ForbiddenException } from '@nestjs/common';
import { EinvoiceStatus, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { ComplianceService } from './compliance.service';

// Apps plan S7: the Compliance home summary.

const now = new Date('2026-11-17T06:00:00Z');
const bill = (n: string, validUpto: string | null) => ({ id: n, shopId: `shop-of-${n}`, ewayBillNumber: n, toName: 'Asha Stores', vehicleNumber: 'KA01AB1234', validUpto: validUpto ? new Date(validUpto) : null });

function setup(modules: string[], permissions: string[] = ['compliance:read']) {
  const prisma = {
    ewayBill: {
      count: jest.fn().mockResolvedValueOnce(7).mockResolvedValueOnce(2).mockResolvedValueOnce(1),
      findMany: jest.fn().mockResolvedValueOnce([bill('EWB-1', '2026-11-17T20:00:00Z')]).mockResolvedValueOnce([bill('EWB-0', '2026-11-16T20:00:00Z')]),
    },
    customer: { count: jest.fn().mockResolvedValue(3) },
    supplier: { count: jest.fn().mockResolvedValue(2) },
    einvoiceDocument: { groupBy: jest.fn().mockResolvedValue([{ status: EinvoiceStatus.PENDING, _count: { _all: 3 } }, { status: EinvoiceStatus.FAILED, _count: { _all: 1 } }]) },
  };
  const access = { isEnabled: jest.fn(async (_c: string, _s: string | null, key: string) => modules.includes(key)) };
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: RoleName.OWNER, permissions } as RequestUser;
  return { svc: new ComplianceService(prisma as never, access as never), prisma, user };
}

describe('ComplianceService.summary', () => {
  it('counts e-way bills in force, expiring within a day and lapsed, with their lists', async () => {
    const { svc, prisma, user } = setup(['eway-bills']);
    const r = await svc.summary(user, now);
    expect(r.ewayBills).toMatchObject({ active: 7, expiringIn24h: 2, lapsed: 1 });
    expect(r.ewayBills!.expiring[0]).toMatchObject({ ewayBillNumber: 'EWB-1', validUpto: '2026-11-17T20:00:00.000Z' });
    expect(r.ewayBills!.lapsedList[0].ewayBillNumber).toBe('EWB-0');
    // Each names its shop, which a page that shows one shop at a time opens it by.
    expect([r.ewayBills!.expiring[0].shopId, r.ewayBills!.lapsedList[0].shopId]).toEqual(['shop-of-EWB-1', 'shop-of-EWB-0']);
    for (const [args] of prisma.ewayBill.findMany.mock.calls) expect(args.select.shopId).toBe(true);
    expect(r.einvoices).toBeNull();
    const expiringWhere = prisma.ewayBill.count.mock.calls[1][0].where;
    expect(expiringWhere.validUpto).toEqual({ gt: now, lte: new Date('2026-11-18T06:00:00Z') });
    expect(expiringWhere.shop.AND[0]).toEqual({ companyId: 'co-1' });
  });

  it('adds e-invoices waiting for an IRN or refused with GST & TDS on, with or without the books', async () => {
    const { svc, user } = setup(['compliance']);
    const r = await svc.summary(user, now);
    expect(r.ewayBills).toBeNull();
    expect(r.einvoices).toEqual({ pending: 3, failed: 1 });
  });

  it('counts customers and suppliers with no GSTIN, leaving out the walk-in customer and the one-time supplier', async () => {
    const { svc, prisma, user } = setup(['compliance']);
    expect((await svc.summary(user, now)).parties).toEqual({ missingGstin: 5 });
    const customerWhere = JSON.stringify(prisma.customer.count.mock.calls[0][0].where);
    expect(customerWhere).toContain('WALK-IN');
    expect(customerWhere).toContain('"taxId":null');
    expect(JSON.stringify(prisma.supplier.count.mock.calls[0][0].where)).toContain('ONE-TIME');
    // Not for a company with only e-way bills, nor without compliance:read.
    const eway = setup(['eway-bills']);
    expect((await eway.svc.summary(eway.user, now)).parties).toBeNull();
    const noRead = setup(['compliance'], []);
    expect((await noRead.svc.summary(noRead.user, now)).parties).toBeNull();
  });

  it('leaves e-invoices out without compliance:read, and is refused with neither module', async () => {
    const noRead = setup(['compliance'], []);
    expect((await noRead.svc.summary(noRead.user, now)).einvoices).toBeNull();
    const none = setup([]);
    await expect(none.svc.summary(none.user, now)).rejects.toBeInstanceOf(ForbiddenException);
    // The books alone no longer open it: GST and TDS are their own module.
    const booksOnly = setup(['accounting'], ['accounting:read', 'compliance:read']);
    await expect(booksOnly.svc.summary(booksOnly.user, now)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
