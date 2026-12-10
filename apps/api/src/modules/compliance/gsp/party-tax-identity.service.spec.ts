import { PartyTaxIdentityService } from './party-tax-identity.service';

/** Compliance "Party tax identity": the list with its filters, and edits that go through the customer and supplier services. */

const GSTIN = '27AAPFU0939F1ZV';

function setup() {
  const prisma = {
    customer: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'c1', customerName: 'Asha Stores', customerCode: 'C-1', taxId: GSTIN, pan: 'AAPFU0939F' },
        { id: 'c2', customerName: 'Counter Cash', customerCode: 'C-2', taxId: null, pan: null },
      ]),
      findFirst: jest.fn().mockResolvedValue({ id: 'c2', taxId: null, pan: null }),
    },
    supplier: {
      findMany: jest.fn().mockResolvedValue([
        { id: 's1', supplierName: 'Mill Co', supplierCode: 'S-1', taxId: null, vatNumber: 'ABCDE1234F', tdsSection: { id: 't1', code: '194C', name: 'Contractors' } },
      ]),
      findFirst: jest.fn().mockResolvedValue({ id: 's1', taxId: null, vatNumber: 'ABCDE1234F', tdsSectionId: 't1' }),
    },
    gstinLookup: { findMany: jest.fn().mockResolvedValue([{ gstin: GSTIN, status: 'CANCELLED', checkedAt: new Date(), legalName: 'Asha Stores & Co' }]) },
    gstinCheckFailure: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const customers = { update: jest.fn().mockResolvedValue({}) };
  const suppliers = { update: jest.fn().mockResolvedValue({}) };
  const audit = { logTenant: jest.fn().mockResolvedValue(undefined) };
  const user = { id: 'u1', companyId: 'co-1' } as never;
  return { svc: new PartyTaxIdentityService(prisma as never, customers as never, suppliers as never, audit as never), prisma, customers, suppliers, audit, user };
}

describe('PartyTaxIdentityService.list', () => {
  it('lists customers and suppliers together, leaving out the walk-in customer and the one-time supplier', async () => {
    const { svc, prisma, user } = setup();
    const r = await svc.list(user, {});
    expect(r.items.map((i) => i.partyName)).toEqual(['Asha Stores', 'Counter Cash', 'Mill Co']);
    expect(JSON.stringify(prisma.customer.findMany.mock.calls[0][0].where)).toContain('WALK-IN');
    expect(JSON.stringify(prisma.supplier.findMany.mock.calls[0][0].where)).toContain('ONE-TIME');
    expect(r.items[0]).toMatchObject({ state: 'CANCELLED', legalName: 'Asha Stores & Co' });
    expect(r.items[1].state).toBe('NONE');
    expect(r.items[2]).toMatchObject({ pan: 'ABCDE1234F', tdsSection: { code: '194C' } });
  });

  it('counts parties with no GSTIN and GSTINs with a problem whatever the filter', async () => {
    const { svc, user } = setup();
    const missing = await svc.list(user, { filter: 'missing' });
    expect(missing.items.map((i) => i.partyId)).toEqual(['c2', 's1']);
    expect(missing.summary).toEqual({ parties: 3, missingGstin: 2, problems: 1 });
    const problems = await svc.list(user, { filter: 'problems' });
    expect(problems.items.map((i) => i.partyId)).toEqual(['c1']);
  });

  it('filters by party kind and search, and pages', async () => {
    const { svc, user } = setup();
    expect((await svc.list(user, { party: 'suppliers' })).items.map((i) => i.partyId)).toEqual(['s1']);
    expect((await svc.list(user, { search: 'abcde' })).items.map((i) => i.partyId)).toEqual(['s1']);
    const page = await svc.list(user, { page: 2, limit: 2 });
    expect(page.items.map((i) => i.partyId)).toEqual(['s1']);
    expect(page.meta).toMatchObject({ page: 2, total: 3, totalPages: 2 });
  });
});

describe('PartyTaxIdentityService.list scope', () => {
  it('keeps a shop-scoped user to the customers of their shops', async () => {
    const { svc, prisma } = setup();
    const scoped = { id: 'u2', companyId: 'co-1', role: 'STORE_MANAGER', shopId: 'shop-1', shopIds: ['shop-1'], tenantShopIds: ['shop-1'] } as never;
    await svc.list(scoped, {});
    expect(JSON.stringify(prisma.customer.findMany.mock.calls[0][0].where)).toContain('shop-1');
  });
});

describe('PartyTaxIdentityService.update', () => {
  it('reloads only the party it edited, even one that is switched off', async () => {
    const { svc, prisma, user } = setup();
    await svc.update(user, 'customers', 'c2', { taxId: GSTIN });
    const where = prisma.customer.findMany.mock.calls[0][0].where;
    expect(where.id).toBe('c2');
    expect(where).not.toHaveProperty('isActive');
    expect(prisma.supplier.findMany).not.toHaveBeenCalled();
  });

  it('records what changed in the audit log, and only that', async () => {
    const { svc, audit, user, prisma } = setup();
    prisma.customer.findMany.mockResolvedValue([{ id: 'c2', customerName: 'Counter Cash', customerCode: 'C-2', taxId: GSTIN, pan: null }]);
    await svc.update(user, 'customers', 'c2', { taxId: GSTIN });
    expect(audit.logTenant).toHaveBeenCalledWith(user, expect.objectContaining({
      entityType: 'CUSTOMER_TAX_IDENTITY',
      entityId: 'c2',
      oldValues: { taxId: null },
      newValues: { taxId: GSTIN },
    }));
  });

  it('writes no audit entry when nothing changed', async () => {
    const { svc, audit, user } = setup();
    await svc.update(user, 'suppliers', 's1', { pan: 'ABCDE1234F' });
    expect(audit.logTenant).not.toHaveBeenCalled();
  });


  it('sends a customer’s GSTIN (upper case) and PAN through the customer service', async () => {
    const { svc, customers, user } = setup();
    await svc.update(user, 'customers', 'c2', { taxId: ' 27aapfu0939f1zv ', pan: 'AAPFU0939F' });
    expect(customers.update).toHaveBeenCalledWith(user, 'c2', { taxId: GSTIN, pan: 'AAPFU0939F' });
  });

  it('keeps a supplier’s PAN as vatNumber and sends its TDS section; a field left out stays undefined', async () => {
    const { svc, suppliers, user } = setup();
    await svc.update(user, 'suppliers', 's1', { tdsSectionId: null });
    expect(suppliers.update).toHaveBeenCalledWith(user, 's1', { taxId: undefined, vatNumber: undefined, tdsSectionId: null });
  });

  it('clears the GSTIN with a blank', async () => {
    const { svc, customers, user } = setup();
    await svc.update(user, 'customers', 'c2', { taxId: '   ' });
    expect(customers.update.mock.calls[0][2].taxId).toBeNull();
  });

  it('refuses a TDS section on a customer, and an unknown or other tenant’s party', async () => {
    const { svc, prisma, customers, user } = setup();
    await expect(svc.update(user, 'customers', 'c2', { tdsSectionId: 't1' })).rejects.toThrow('suppliers only');
    prisma.customer.findFirst.mockResolvedValue(null);
    await expect(svc.update(user, 'customers', 'c9', { taxId: GSTIN })).rejects.toThrow('Customer not found');
    prisma.supplier.findFirst.mockResolvedValue(null);
    await expect(svc.update(user, 'suppliers', 's9', { taxId: GSTIN })).rejects.toThrow('Supplier not found');
    expect(customers.update).not.toHaveBeenCalled();
  });
});
