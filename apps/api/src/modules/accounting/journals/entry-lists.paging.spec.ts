import { JournalEntryService } from './journal-entry.service';
import { PaymentEntryService } from '../payment-entries/payment-entry.service';

describe('journal entry list', () => {
  const journalEntry = { findMany: jest.fn().mockResolvedValue([{ id: 'je' }]), count: jest.fn().mockResolvedValue(130) };
  const service = new JournalEntryService({ journalEntry } as never, {} as never, {} as never, {} as never, {} as never);
  beforeEach(() => jest.clearAllMocks());

  it('keeps the newest 200 as a plain list without a page', async () => {
    await expect(service.list('co', {})).resolves.toEqual([{ id: 'je' }]);
    expect(journalEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 200, where: { companyId: 'co' } }));
  });

  it('pages and searches every entry with a page', async () => {
    const result = await service.list('co', { page: 3, limit: 50, q: ' rent ' });
    expect(result).toEqual({ rows: [{ id: 'je' }], pagination: { page: 3, limit: 50, totalCount: 130 } });
    const args = journalEntry.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ skip: 100, take: 50 });
    expect(args.where.OR).toContainEqual({ remarks: { contains: 'rent', mode: 'insensitive' } });
  });
});

describe('payment entry list', () => {
  const prisma = {
    paymentEntry: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    customer: { findMany: jest.fn().mockResolvedValue([{ id: 'c1' }]) },
    supplier: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'pe-open' }]),
    glAccount: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new PaymentEntryService(prisma as never, {} as never, {} as never, {} as never, {} as never);
  beforeEach(() => jest.clearAllMocks());

  it('finds entries by party name and keeps only those with money left to allocate', async () => {
    const result = await service.list('co', { page: 1, limit: 20, q: 'ravi', unallocated: 'true' });
    expect(result).toEqual({ rows: [], pagination: { page: 1, limit: 20, totalCount: 0 } });
    const where = prisma.paymentEntry.findMany.mock.calls[0][0].where;
    expect(where.id).toEqual({ in: ['pe-open'] });
    expect(where.OR).toContainEqual({ partyId: { in: ['c1'] } });
    expect(where.companyId).toBe('co');
  });

  it('keeps the plain list without a page', async () => {
    await expect(service.list('co', { take: 10 })).resolves.toEqual([]);
    expect(prisma.paymentEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 10 }));
    expect(prisma.paymentEntry.count).not.toHaveBeenCalled();
  });
});
