import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { InvoicesService } from './invoices.service';
import { SupplierBillsService } from '../supplier-bills/supplier-bills.service';

// Apps plan S4: search finds invoices and supplier bills by number or party name.
const user = {
  id: 'u1',
  email: 'a@example.com',
  role: RoleName.ADMIN,
  shopId: null,
  companyId: 'co-1',
  tenantShopIds: ['s1'],
  permissions: [],
} as unknown as RequestUser;

function withPrisma<T extends object>(proto: T, model: string) {
  const findMany = jest.fn().mockResolvedValue([]);
  const service = Object.create(proto) as T;
  (service as unknown as { prisma: unknown }).prisma = { [model]: { findMany } };
  return { service, findMany };
}

describe('list search', () => {
  it('matches an invoice number, customer name or walk-in buyer, ignoring case', async () => {
    const { service, findMany } = withPrisma(InvoicesService.prototype, 'invoiceHeader');
    await service.list(user, { search: '  inv-1 ' });
    expect(findMany.mock.calls[0][0].where.OR).toEqual([
      { invoiceNumber: { contains: 'inv-1', mode: 'insensitive' } },
      { customer: { customerName: { contains: 'inv-1', mode: 'insensitive' } } },
      { walkInName: { contains: 'inv-1', mode: 'insensitive' } },
      { walkInPhone: { contains: 'inv-1' } },
    ]);
  });

  it('finds a phone number however it is typed, of a walk-in buyer and of a customer', async () => {
    const { service, findMany } = withPrisma(InvoicesService.prototype, 'invoiceHeader');
    const $queryRaw = jest.fn().mockResolvedValue([{ id: 'c-7' }]);
    Object.assign((service as unknown as { prisma: object }).prisma, { $queryRaw });
    await service.list(user, { search: '+91 98765 43210' });
    expect(findMany.mock.calls[0][0].where.OR).toEqual(expect.arrayContaining([{ walkInPhone: { contains: '9876543210' } }, { customerId: { in: ['c-7'] } }]));
    // What is found stays within the shops the person may see.
    expect(findMany.mock.calls[0][0].where.shop).toBeDefined();
  });

  it("matches a bill number, the supplier invoice number, supplier name or a one-time supplier's name", async () => {
    const { service, findMany } = withPrisma(SupplierBillsService.prototype, 'supplierBillHeader');
    await service.list(user, { search: 'acme' });
    expect(findMany.mock.calls[0][0].where.OR).toEqual([
      { billNumber: { contains: 'acme', mode: 'insensitive' } },
      { supplierInvoiceNumber: { contains: 'acme', mode: 'insensitive' } },
      { supplier: { supplierName: { contains: 'acme', mode: 'insensitive' } } },
      { purchaseOrder: { oneTimeSupplierName: { contains: 'acme', mode: 'insensitive' } } },
    ]);
  });

  it('narrows invoices to the unpaid ones, also beside a filter on own fields', async () => {
    const { service, findMany } = withPrisma(InvoicesService.prototype, 'invoiceHeader');
    await service.list(user, { unpaid: true });
    const unpaid = [{ status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }];
    expect(findMany.mock.calls[0][0].where.AND).toEqual(unpaid);
    await service.list(user, { unpaid: true, cf: JSON.stringify({ route: 'North' }) });
    expect(findMany.mock.calls[1][0].where.AND[0].AND).toEqual(unpaid);
  });

  it('adds no filter for a blank search', async () => {
    const { service, findMany } = withPrisma(InvoicesService.prototype, 'invoiceHeader');
    await service.list(user, { search: '   ' });
    expect(findMany.mock.calls[0][0].where.OR).toBeUndefined();
  });
});
