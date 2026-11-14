import { BadRequestException, ConflictException } from '@nestjs/common';
import { JournalEntryStatus, Prisma } from '@prisma/client';
import { JournalEntryService } from './journal-entry.service';

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: 'je1',
  companyId: 'co-1',
  entryNumber: 'JV-2026-27-00001',
  entryType: 'JOURNAL',
  postingDate: new Date('2026-05-15'),
  remarks: null,
  status: JournalEntryStatus.PENDING_APPROVAL,
  createdById: 'maker',
  submittedById: 'maker',
  items: [
    { accountId: 'a', debit: new Prisma.Decimal(10), credit: new Prisma.Decimal(0), shopId: 's', costCenterId: null, partyType: null, partyId: null, remarks: null },
    { accountId: 'b', debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(10), shopId: null, costCenterId: null, partyType: null, partyId: null, remarks: null },
  ],
  ...overrides,
});

function setup(found: unknown) {
  const ledger = { post: jest.fn().mockResolvedValue({ voucher: { id: 'v1' }, replayed: false }) };
  const tx = {
    journalEntry: {
      findFirst: jest.fn().mockResolvedValue(found),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ ...(found as object), status: JournalEntryStatus.POSTED }),
    },
  };
  const service = new JournalEntryService({} as never, { logTenant: jest.fn() } as never, ledger as never, {} as never);
  return { service, tx, ledger };
}

describe('JournalEntryService approval decisions', () => {
  it('posts an approved entry to the ledger as a JOURNAL voucher keyed to the entry', async () => {
    const { service, tx, ledger } = setup(entry());
    await service.approveInTx(tx as never, 'co-1', 'je1', 'checker');
    expect(ledger.post).toHaveBeenCalledWith(tx, expect.objectContaining({ sourceType: 'JOURNAL_ENTRY', sourceId: 'je1', sourceEvent: 'POST', voucherType: 'JOURNAL', reference: 'JV-2026-27-00001' }));
    expect(tx.journalEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'je1', status: JournalEntryStatus.PENDING_APPROVAL }, data: expect.objectContaining({ status: JournalEntryStatus.POSTED, voucherId: 'v1' }) }),
    );
  });

  it('refuses approval by whoever made or submitted the entry', async () => {
    const { service, tx, ledger } = setup(entry());
    await expect(service.approveInTx(tx as never, 'co-1', 'je1', 'maker')).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('refuses to approve an entry that is no longer waiting', async () => {
    const { service, tx, ledger } = setup(entry({ status: JournalEntryStatus.DRAFT }));
    await expect(service.approveInTx(tx as never, 'co-1', 'je1', 'checker')).rejects.toBeInstanceOf(ConflictException);
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('an opening-balance entry posts as an OPENING voucher', async () => {
    const { service, tx, ledger } = setup(entry({ entryType: 'OPENING' }));
    await service.approveInTx(tx as never, 'co-1', 'je1', 'checker');
    expect(ledger.post).toHaveBeenCalledWith(tx, expect.objectContaining({ voucherType: 'OPENING' }));
  });
});
