import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { SuppliersService } from './suppliers.service';

const user: RequestUser = { id: 'u1', email: 'a@b.c', role: RoleName.ADMIN, shopId: null, companyId: 'co-1', tenantShopIds: ['s1'], permissions: [] };
const oneTimeRecord = { id: 'ots', supplierCode: 'ONE-TIME', supplierName: 'One Time Supplier', isActive: true };

function make(prisma: any = {}) {
  return new SuppliersService(prisma, { isConfigured: jest.fn().mockReturnValue(false) } as any, {} as any, {} as any);
}

describe('SuppliersService and the One Time Supplier record', () => {
  it('keeps its name and code, keeps it active, and will not delete it', async () => {
    const prisma = { supplier: { update: jest.fn().mockResolvedValue({}) } };
    const service = make(prisma);
    jest.spyOn(service, 'get').mockResolvedValue(oneTimeRecord as any);
    await expect(service.update(user, 'ots', { supplierName: 'Casual sellers' } as any)).rejects.toThrow(/keeps its name and code/);
    await expect(service.update(user, 'ots', { supplierCode: 'OTS' } as any)).rejects.toThrow(/keeps its name and code/);
    await expect(service.update(user, 'ots', { isActive: false } as any)).rejects.toThrow(/stays active/);
    expect(prisma.supplier.update).not.toHaveBeenCalled();
    // Its other details may still be edited.
    await service.update(user, 'ots', { supplierName: 'One Time Supplier', phone: '044 2345 6789' } as any);
    expect(prisma.supplier.update).toHaveBeenCalledTimes(1);

    jest.spyOn(service, 'getDeletionImpact').mockResolvedValue({ supplier: oneTimeRecord } as any);
    await expect(service.requestDeletion(user, 'ots')).rejects.toThrow(/cannot be deleted/);
  });

  it('does not let another supplier take the ONE-TIME code', async () => {
    const service = make({ supplier: { update: jest.fn() } });
    jest.spyOn(service, 'get').mockResolvedValue({ id: 's2', supplierCode: 'SUP-0002', supplierName: 'Acme', isActive: true } as any);
    await expect(service.update(user, 's2', { supplierCode: 'one-time' } as any)).rejects.toThrow(/kept for the One Time Supplier/);
  });

  it('lists the one-time sellers under it, one entry per name and mobile number, newest email first', async () => {
    const order = (id: string, name: string, phone: string | null, email: string | null) => ({
      id, poNumber: `PO-${id}`, poDate: new Date('2026-11-01'), status: 'CONFIRMED', totalValue: { toString: () => '100.00' }, currency: 'INR',
      oneTimeSupplierName: name, oneTimeSupplierPhone: phone, oneTimeSupplierEmail: email,
    });
    const prisma = {
      purchaseOrderHeader: {
        findMany: jest.fn().mockResolvedValue([
          order('3', 'Ravi Traders', '9876543210', 'new@ravi.in'),
          order('2', 'ravi traders', '9876543210', 'old@ravi.in'),
          order('1', 'Meena', '9123456780', null),
        ]),
      },
    };
    const service = make(prisma);
    jest.spyOn(service, 'get').mockResolvedValue(oneTimeRecord as any);
    const result = await service.oneTimeParties(user, 'ots');
    expect(prisma.purchaseOrderHeader.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ supplierId: 'ots', oneTimeSupplierName: { not: null } }) }));
    expect(result.truncated).toBe(false);
    expect(result.data).toHaveLength(2);
    expect(result.data[0]).toEqual(expect.objectContaining({ name: 'Ravi Traders', phone: '9876543210', email: 'new@ravi.in', orderCount: 2 }));
    expect(result.data[0].orders.map((o) => o.poNumber)).toEqual(['PO-3', 'PO-2']);
    expect(result.data[1]).toEqual(expect.objectContaining({ name: 'Meena', orderCount: 1, email: null }));
  });

  it('only the One Time Supplier record has one-time sellers', async () => {
    const service = make({ purchaseOrderHeader: { findMany: jest.fn() } });
    jest.spyOn(service, 'get').mockResolvedValue({ id: 's2', supplierCode: 'SUP-0002', supplierName: 'Acme' } as any);
    await expect(service.oneTimeParties(user, 's2')).rejects.toThrow(/Only the One Time Supplier record/);
  });
});

/**
 * What get, create and update return goes to the tenant's users as it is. The companies row also holds billing and
 * platform columns (payment ids, suspension, a plan granted without payment), so no supplier query may load it.
 */
describe('SuppliersService and the company row', () => {
  const row = { id: 's1', supplierCode: 'SUP-0001', supplierName: 'Acme', companyId: 'co-1', isActive: true, deletedAt: null };
  const loadsCompany = (args: any) => Boolean(args?.include?.company || args?.select?.company);

  function supplierTable() {
    return {
      findUnique: jest.fn().mockResolvedValue(row),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue(row),
    };
  }

  it('reads, adds and changes a supplier without loading its company', async () => {
    const supplier = supplierTable();
    const service = make({ supplier });
    await service.get(user, 's1');
    await service.create(user, { supplierName: 'Acme' } as any);
    await service.update(user, 's1', { phone: '044 2345 6789' } as any);

    // get, create, then update's own read and its write.
    const queries = [...supplier.findUnique.mock.calls, ...supplier.create.mock.calls, ...supplier.update.mock.calls].map(([args]) => args);
    expect(queries).toHaveLength(4);
    expect(queries.filter(loadsCompany)).toEqual([]);
  });

  it('answers a repeated add (same idempotency key) without loading its company', async () => {
    const supplier = supplierTable();
    const tx = {
      $executeRaw: jest.fn(),
      idempotencyKey: { findUnique: jest.fn().mockResolvedValue({ result: { supplierId: 's1' }, expiresAt: null }) },
      supplier,
    };
    const service = make({ $transaction: (run: (client: typeof tx) => unknown) => run(tx) });
    await expect(service.create(user, { supplierName: 'Acme', idempotencyKey: 'key-1' } as any)).resolves.toBe(row);

    // The supplier the first request made is read back; nothing is created.
    expect(supplier.create).not.toHaveBeenCalled();
    expect(supplier.findUnique).toHaveBeenCalledTimes(1);
    expect(loadsCompany(supplier.findUnique.mock.calls[0][0])).toBe(false);
  });
});
