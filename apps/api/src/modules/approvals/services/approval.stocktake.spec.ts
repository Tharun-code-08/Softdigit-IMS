import { BadRequestException } from '@nestjs/common';
import { ApprovalStatus, StockCountStatus } from '@prisma/client';
import { ApprovalService } from './approval.service';

/**
 * Deciding a stocktake's INVENTORY_ADJUSTMENT approval from the approvals inbox
 * must move the stocktake too; before this it stayed PENDING_APPROVAL for good.
 */

function makeApproval(overrides: Record<string, unknown> = {}) {
  return {
    id: 'appr-1',
    companyId: 'company-1',
    requestedBy: 'counter-1',
    assignedTo: 'approver-1',
    approvalType: 'INVENTORY_ADJUSTMENT',
    referenceId: 'stc-1',
    documentNumber: 'STC-00004',
    status: ApprovalStatus.PENDING,
    ...overrides,
  };
}

function makeHarness(session: { id: string; startedById: string } | null) {
  const tx = {
    approvalRequest: { update: jest.fn().mockResolvedValue({}) },
    stockCountSession: {
      findFirst: jest.fn().mockResolvedValue(session),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (cb: (c: unknown) => Promise<unknown>) => cb(tx)),
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    notification: { create: jest.fn().mockResolvedValue({}) },
  };
  const service = new ApprovalService(
    prisma as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { log: jest.fn().mockResolvedValue(undefined) } as never,
  );
  return { service, tx };
}

describe('ApprovalService and stocktakes', () => {
  it('approving moves the pending stocktake to APPROVED in the same transaction', async () => {
    const { service, tx } = makeHarness({ id: 'stc-1', startedById: 'counter-1' });
    jest.spyOn(service, 'getApproval').mockResolvedValue(makeApproval() as never);

    await service.approve('appr-1', 'approver-1', 'company-1', {} as never);

    expect(tx.stockCountSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { approvalId: 'appr-1', status: StockCountStatus.PENDING_APPROVAL } }),
    );
    expect(tx.stockCountSession.update).toHaveBeenCalledWith({
      where: { id: 'stc-1' },
      data: expect.objectContaining({ status: StockCountStatus.APPROVED, approvedById: 'approver-1' }),
    });
    expect(tx.approvalRequest.update).toHaveBeenCalled();
  });

  it('rejecting moves the stocktake to REJECTED with the reason', async () => {
    const { service, tx } = makeHarness({ id: 'stc-1', startedById: 'counter-1' });
    jest.spyOn(service, 'getApproval').mockResolvedValue(makeApproval() as never);

    await service.reject('appr-1', 'approver-1', 'company-1', { rejectionReason: 'Recount tea' } as never);

    expect(tx.stockCountSession.update).toHaveBeenCalledWith({
      where: { id: 'stc-1' },
      data: expect.objectContaining({
        status: StockCountStatus.REJECTED,
        rejectedById: 'approver-1',
        rejectionReason: 'Recount tea',
      }),
    });
  });

  it('refuses self-approval of a stocktake and changes nothing', async () => {
    const { service, tx } = makeHarness({ id: 'stc-1', startedById: 'approver-1' });
    jest.spyOn(service, 'getApproval').mockResolvedValue(makeApproval() as never);

    await expect(service.approve('appr-1', 'approver-1', 'company-1', {} as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.stockCountSession.update).not.toHaveBeenCalled();
    expect(tx.approvalRequest.update).not.toHaveBeenCalled();
  });

  it('leaves other approval types alone', async () => {
    const { service, tx } = makeHarness(null);
    jest
      .spyOn(service, 'getApproval')
      .mockResolvedValue(makeApproval({ approvalType: 'GOODS_RECEIPT' }) as never);

    await service.approve('appr-1', 'approver-1', 'company-1', {} as never);

    expect(tx.stockCountSession.findFirst).not.toHaveBeenCalled();
    expect(tx.approvalRequest.update).toHaveBeenCalled();
  });
});
