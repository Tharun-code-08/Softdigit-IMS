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
  approvalId: 'apr-1',
  items: [
    { accountId: 'a', debit: new Prisma.Decimal(10), credit: new Prisma.Decimal(0), shopId: 's', costCenterId: null, partyType: null, partyId: null, remarks: null },
    { accountId: 'b', debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(10), shopId: null, costCenterId: null, partyType: null, partyId: null, remarks: null },
  ],
  ...overrides,
});

const approverRole = (permissions: string[]) => ({ name: 'ADMIN', permissions });

function setup(found: unknown, approverPermissions: string[] = ['accounting:approve']) {
  const ledger = { post: jest.fn().mockResolvedValue({ voucher: { id: 'v1' }, replayed: false }) };
  const tx = {
    journalEntry: {
      findFirst: jest.fn().mockResolvedValue(found),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ ...(found as object), status: JournalEntryStatus.POSTED }),
    },
    user: {
      findFirst: jest.fn().mockResolvedValue({ id: 'checker', role: approverRole(approverPermissions), memberships: [{ role: approverRole(approverPermissions) }] }),
    },
  };
  const budgets = { checkPosted: jest.fn().mockResolvedValue([]), warnAhead: jest.fn().mockResolvedValue([]) };
  const service = new JournalEntryService({} as never, { logTenant: jest.fn() } as never, ledger as never, {} as never, budgets as never);
  return { service, tx, ledger, budgets };
}

describe('JournalEntryService approval decisions', () => {
  it('posts an approved entry to the ledger as a JOURNAL voucher keyed to the entry', async () => {
    const { service, tx, ledger } = setup(entry());
    await service.approveInTx(tx as never, 'co-1', 'je1', 'checker', 'apr-1');
    expect(ledger.post).toHaveBeenCalledWith(tx, expect.objectContaining({ sourceType: 'JOURNAL_ENTRY', sourceId: 'je1', sourceEvent: 'POST', voucherType: 'JOURNAL', reference: 'JV-2026-27-00001' }));
    expect(tx.journalEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'je1', status: JournalEntryStatus.PENDING_APPROVAL }, data: expect.objectContaining({ status: JournalEntryStatus.POSTED, voucherId: 'v1' }) }),
    );
  });

  it('refuses a request that is not the one the entry is waiting on', async () => {
    const { service, tx, ledger } = setup(entry());
    await expect(service.approveInTx(tx as never, 'co-1', 'je1', 'checker', 'forged-request')).rejects.toBeInstanceOf(ConflictException);
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('refuses an approver who no longer holds accounting:approve', async () => {
    const { service, tx, ledger } = setup(entry(), ['shop:read']);
    await expect(service.approveInTx(tx as never, 'co-1', 'je1', 'checker', 'apr-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it("rejecting moves the entry back to draft only through the entry's own request", async () => {
    const { service, tx } = setup(entry());
    await service.rejectInTx(tx as never, 'co-1', 'je1', 'checker', 'apr-1', 'Wrong account');
    expect(tx.journalEntry.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'je1', companyId: 'co-1', status: JournalEntryStatus.PENDING_APPROVAL, approvalId: 'apr-1' } }));
  });

  it('refuses approval by whoever made or submitted the entry', async () => {
    const { service, tx, ledger } = setup(entry());
    await expect(service.approveInTx(tx as never, 'co-1', 'je1', 'maker', 'apr-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('refuses to approve an entry that is no longer waiting', async () => {
    const { service, tx, ledger } = setup(entry({ status: JournalEntryStatus.DRAFT }));
    await expect(service.approveInTx(tx as never, 'co-1', 'je1', 'checker', 'apr-1')).rejects.toBeInstanceOf(ConflictException);
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('an opening-balance entry posts as an OPENING voucher, checked against no budget', async () => {
    const { service, tx, ledger, budgets } = setup(entry({ entryType: 'OPENING' }));
    await service.approveInTx(tx as never, 'co-1', 'je1', 'checker', 'apr-1');
    expect(ledger.post).toHaveBeenCalledWith(tx, expect.objectContaining({ voucherType: 'OPENING' }));
    expect(budgets.checkPosted).not.toHaveBeenCalled();
  });

  it('checks the posted voucher against the budgets, and an overrun of a stop budget refuses the approval', async () => {
    const { service, tx, budgets } = setup(entry());
    await service.approveInTx(tx as never, 'co-1', 'je1', 'checker', 'apr-1');
    expect(budgets.checkPosted).toHaveBeenCalledWith(tx, 'v1');

    const refused = setup(entry());
    refused.budgets.checkPosted.mockRejectedValue(new ConflictException({ code: 'BUDGET_EXCEEDED', message: 'Over budget' }));
    await expect(refused.service.approveInTx(refused.tx as never, 'co-1', 'je1', 'checker', 'apr-1')).rejects.toBeInstanceOf(ConflictException);
    expect(refused.tx.journalEntry.updateMany).not.toHaveBeenCalled();
  });

  it('a replayed post (already posted) is not checked again', async () => {
    const { service, tx, ledger, budgets } = setup(entry());
    ledger.post.mockResolvedValue({ voucher: { id: 'v1' }, replayed: true });
    await service.approveInTx(tx as never, 'co-1', 'je1', 'checker', 'apr-1');
    expect(budgets.checkPosted).not.toHaveBeenCalled();
  });
});
