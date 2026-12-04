import { ForbiddenException } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import type { OpenDocument } from '../../common/finance/open-documents';
import type { RequestUser } from '../../common/types/request-user';
import { FinanceOverviewService, partyDocuments } from './finance-overview.service';

// Apps plan S13: GET /finance/customers/:id and /finance/suppliers/:id.

jest.mock('../../common/utils/shop-access', () => ({ verifyShopInTenant: jest.fn().mockResolvedValue(undefined) }));

const D = (n: number) => new Prisma.Decimal(n);
const doc = (id: string, open: number, due: string | null): OpenDocument => ({ id, number: id.toUpperCase(), kind: 'INVOICE', partyId: 'c1', documentDate: new Date('2026-11-01T00:00:00Z'), dueDate: due ? new Date(`${due}T00:00:00Z`) : null, total: D(open), open: D(open) });

function setup(modules: string[], companyId: string | null = 'co-1', permissions: string[] = ['shop:read', 'supplier_bill:read']) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([
      { id: 'i1', number: 'INV-1', kind: 'INVOICE', party_id: 'c1', document_date: new Date('2026-10-01T00:00:00Z'), due_date: new Date('2020-01-01T00:00:00Z'), total: '100', open: '60' },
      { id: 'i2', number: 'INV-2', kind: 'INVOICE', party_id: 'c1', document_date: new Date('2026-10-01T00:00:00Z'), due_date: new Date('2099-01-01T00:00:00Z'), total: '50', open: '50' },
    ]),
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1' }]) },
    customer: { findUnique: jest.fn().mockResolvedValue({ customerName: 'Asha Stores', shopId: 's1', creditLimit: D(500), paymentTerms: 'Net 15', taxId: '29ABCDE1234F1ZW', pan: null }) },
    supplier: { findUnique: jest.fn().mockResolvedValue({ supplierName: 'Kaveri Mills', companyId, paymentTerms: 'Net 30', taxId: null, vatNumber: 'ABCDE1234F', tdsSection: { id: 't1', code: '194C', name: 'Payment to contractors' } }) },
  };
  const isEnabled = jest.fn(async (_c: string, _s: string | null, key: string) => modules.includes(key));
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: RoleName.ACCOUNTANT, permissions } as RequestUser;
  return { svc: new FinanceOverviewService(prisma as never, { isEnabled } as never, {} as never), prisma, user };
}

describe('party finance panel', () => {
  it("shows a customer's open and overdue money, credit left and tax identity", async () => {
    const { svc, user } = setup(['invoices']);
    const r = await svc.party(user, 'CUSTOMER', 'c1');
    expect(r).toMatchObject({ partyName: 'Asha Stores', creditLimit: '500.00', creditAvailable: '390.00', paymentTerms: 'Net 15', gstin: '29ABCDE1234F1ZW', pan: 'ABCDE1234F', tdsSection: null });
    expect(r.open).toMatchObject({ open: '110.00', overdue: '60.00', overdueCount: 1 });
    expect(r.documents.map((d) => d.number)).toEqual(['INV-1', 'INV-2']);
    expect(r.documents[1].daysOverdue).toBe(0);
  });

  it('leaves the money out when the module is off, but keeps the terms', async () => {
    const { svc, user, prisma } = setup([]);
    const r = await svc.party(user, 'CUSTOMER', 'c1');
    expect(r.open).toBeNull();
    expect(r.documents).toEqual([]);
    expect(r.creditAvailable).toBeNull();
    expect(r.creditLimit).toBe('500.00');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("shows a supplier's PAN and TDS section", async () => {
    const { svc, user } = setup(['supplier-bills']);
    const r = await svc.party(user, 'SUPPLIER', 's1');
    expect(r).toMatchObject({ partyName: 'Kaveri Mills', pan: 'ABCDE1234F', tdsSection: { code: '194C' }, creditLimit: null });
  });

  it("shows a supplier's open bills only with supplier_bill:read (ASVS V8.2.1), keeping its terms and tax identity", async () => {
    const withRead = setup(['supplier-bills']);
    expect((await withRead.svc.party(withRead.user, 'SUPPLIER', 's1')).open).not.toBeNull();
    const { svc, user, prisma } = setup(['supplier-bills'], 'co-1', ['shop:read']);
    const r = await svc.party(user, 'SUPPLIER', 's1');
    expect(r.open).toBeNull();
    expect(r.documents).toEqual([]);
    expect(r).toMatchObject({ paymentTerms: 'Net 30', pan: 'ABCDE1234F', tdsSection: { code: '194C' } });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("refuses another company's supplier", async () => {
    const { svc, user } = setup(['supplier-bills'], 'co-2');
    await expect(svc.party(user, 'SUPPLIER', 's1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('orders documents most overdue first and caps them', () => {
    const today = new Date('2026-11-17T00:00:00Z');
    const docs = [doc('a', 10, '2026-11-20'), doc('b', 10, '2026-11-01'), doc('c', 10, null)];
    expect(partyDocuments(docs, today).map((d) => [d.id, d.daysOverdue])).toEqual([['b', 16], ['c', 16], ['a', 0]]);
    expect(partyDocuments(docs, today, 1)).toHaveLength(1);
  });
});
