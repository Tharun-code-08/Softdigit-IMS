import { GlPartyType, PaymentAllocationDocType, Prisma } from '@prisma/client';
import { DocumentTermsService } from './document-terms.service';

const NET30 = { id: 't30', name: 'Net 30', isActive: true, items: [{ lineNo: 1, portionPercent: new Prisma.Decimal(100), dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 30 }] };
const OLD = { ...NET30, id: 'old', name: 'Net 90', isActive: false };

function setup(settings: object | null = { companyId: 'co-1', defaultCustomerTermsId: 't30', defaultSupplierTermsId: null }) {
  const db = {
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
    accountingSettings: { findUnique: jest.fn().mockResolvedValue(settings) },
    partyFinanceProfile: { findUnique: jest.fn().mockResolvedValue(null) },
    paymentTermsTemplate: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => [NET30, OLD].find((t) => t.id === where.id) ?? null),
      findMany: jest.fn().mockResolvedValue([{ id: 't30', name: 'Net 30' }]),
    },
    paymentSchedule: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  return { db, service: new DocumentTermsService() };
}

const invoice = { shopId: 's1', partyType: GlPartyType.CUSTOMER, partyId: 'c1', documentDate: new Date('2027-01-01'), total: 118 };

describe('payment terms of a document', () => {
  it('lists the terms in use, and none before the books are set up', async () => {
    const { db, service } = setup();
    await expect(service.inUse(db as never, 'co-1')).resolves.toEqual({ terms: [{ id: 't30', name: 'Net 30' }] });
    expect(db.paymentTermsTemplate.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'co-1', isActive: true } }));
    const before = setup(null);
    await expect(before.service.inUse(before.db as never, 'co-1')).resolves.toEqual({ terms: [] });
    expect(before.db.paymentTermsTemplate.findMany).not.toHaveBeenCalled();
  });

  it('says when a document would be due and writes nothing, as the schedule then does', async () => {
    const { db, service } = setup();
    await expect(service.dueDateOf(db as never, invoice)).resolves.toEqual(new Date('2027-01-31'));
    expect(db.paymentSchedule.createMany).not.toHaveBeenCalled();
    await expect(service.applySchedule(db as never, { ...invoice, documentType: PaymentAllocationDocType.INVOICE, documentId: 'inv-1' })).resolves.toEqual(new Date('2027-01-31'));
    expect(db.paymentSchedule.createMany.mock.calls[0][0].data).toEqual([expect.objectContaining({ documentId: 'inv-1', templateId: 't30', companyId: 'co-1' })]);
  });

  it('refuses terms that cannot be named, and gives none where none apply', async () => {
    const { db, service } = setup();
    await expect(service.dueDateOf(db as never, { ...invoice, templateId: 'old' })).rejects.toThrow('The payment terms "Net 90" are no longer in use');
    await expect(service.dueDateOf(db as never, { ...invoice, templateId: 'other' })).rejects.toThrow('Payment terms not found');
    await expect(service.dueDateOf(db as never, { ...invoice, partyType: GlPartyType.SUPPLIER })).resolves.toBeNull();
    const before = setup(null);
    await expect(before.service.dueDateOf(before.db as never, invoice)).resolves.toBeNull();
    await expect(before.service.dueDateOf(before.db as never, { ...invoice, templateId: 't30' })).rejects.toThrow('need the books to be set up');
  });
});
