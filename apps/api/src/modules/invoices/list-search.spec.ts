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

  it('adds no filter for a blank search', async () => {
    const { service, findMany } = withPrisma(InvoicesService.prototype, 'invoiceHeader');
    await service.list(user, { search: '   ' });
    expect(findMany.mock.calls[0][0].where.OR).toBeUndefined();
  });
});
