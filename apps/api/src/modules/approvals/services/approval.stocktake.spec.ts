import { BadRequestException, ConflictException } from '@nestjs/common';
import { ApprovalStatus, ApprovalType, StockCountStatus } from '@prisma/client';
import { StocktakeApprovalHandler } from '../../stocktake/stocktake-approval.handler';
import { ApprovalHandlerRegistry } from './approval-handler.registry';
import { ApprovalService } from './approval.service';

/**
 * Deciding an approval request runs the handler its document type registered
 * (the stocktake's INVENTORY_ADJUSTMENT handler here), inside the decision's
 * transaction, exactly once.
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

function makeHarness(session: { id: string; startedById: string } | null, claimed = 1) {
  const tx = {
    approvalRequest: {
      updateMany: jest.fn().mockResolvedValue({ count: claimed }),
      findUniqueOrThrow: jest.fn().mockResolvedValue(makeApproval({ status: ApprovalStatus.APPROVED })),
    },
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
  const registry = new ApprovalHandlerRegistry();
  const stocktakes = { applyApproval: jest.fn().mockResolvedValue(undefined), sendBack: jest.fn().mockResolvedValue(undefined) };
  registry.register(new StocktakeApprovalHandler(stocktakes as never));
  const service = new ApprovalService(
    prisma as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { log: jest.fn().mockResolvedValue(undefined) } as never,
    registry,
  );
  return { service, tx, registry, stocktakes };
}

describe('ApprovalService decisions and registered handlers', () => {
  it('approving claims the PENDING request, then approves and posts the stocktake, in one transaction', async () => {
    const { service, tx, stocktakes } = makeHarness({ id: 'stc-1', startedById: 'counter-1' });
    jest.spyOn(service, 'getApproval').mockResolvedValue(makeApproval() as never);
    const lineReasons = [{ itemId: '2f0c1a52-1111-4222-8333-444455556666', reason: 'DAMAGE' }];

    await service.approve('appr-1', 'approver-1', 'company-1', { lineReasons } as never);

    expect(tx.approvalRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'appr-1', status: ApprovalStatus.PENDING },
      data: expect.objectContaining({ status: ApprovalStatus.APPROVED }),
    });
    expect(tx.stockCountSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { approvalId: 'appr-1', status: StockCountStatus.PENDING_APPROVAL } }),
    );
    expect(stocktakes.applyApproval).toHaveBeenCalledWith(tx, 'stc-1', 'approver-1', [expect.objectContaining(lineReasons[0]!)], { fromPhoneApp: undefined });
    expect(tx.approvalRequest.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      stocktakes.applyApproval.mock.invocationCallOrder[0],
    );
  });

  it('refuses a reason that is not one of the listed ones', async () => {
    const { service, stocktakes } = makeHarness({ id: 'stc-1', startedById: 'counter-1' });
    jest.spyOn(service, 'getApproval').mockResolvedValue(makeApproval() as never);

    await expect(
      service.approve('appr-1', 'approver-1', 'company-1', { lineReasons: [{ itemId: 'x', reason: 'BECAUSE' }] } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(stocktakes.applyApproval).not.toHaveBeenCalled();
  });

  it('rejecting sends the stocktake back with the reason', async () => {
    const { service, tx, stocktakes } = makeHarness({ id: 'stc-1', startedById: 'counter-1' });
    jest.spyOn(service, 'getApproval').mockResolvedValue(makeApproval() as never);

    await service.reject('appr-1', 'approver-1', 'company-1', { rejectionReason: 'Recount tea' } as never);

    expect(tx.approvalRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'appr-1', status: ApprovalStatus.PENDING },
      data: expect.objectContaining({ status: ApprovalStatus.REJECTED, rejectionReason: 'Recount tea' }),
    });
    expect(stocktakes.sendBack).toHaveBeenCalledWith(tx, 'stc-1', 'approver-1', 'Recount tea');
  });

  it('a decision that loses a race fails with a conflict and never runs the handler', async () => {
    const { service, tx } = makeHarness({ id: 'stc-1', startedById: 'counter-1' }, 0);
    jest.spyOn(service, 'getApproval').mockResolvedValue(makeApproval() as never);

    await expect(service.approve('appr-1', 'approver-1', 'company-1', {} as never)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      service.reject('appr-1', 'approver-1', 'company-1', { rejectionReason: 'late' } as never),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.stockCountSession.findFirst).not.toHaveBeenCalled();
  });

  it('decides a type with no registered handler on the request alone', async () => {
    const { service, tx } = makeHarness(null);
    jest
      .spyOn(service, 'getApproval')
      .mockResolvedValue(makeApproval({ approvalType: 'GOODS_RECEIPT' }) as never);

    await service.approve('appr-1', 'approver-1', 'company-1', {} as never);

    expect(tx.stockCountSession.findFirst).not.toHaveBeenCalled();
    expect(tx.approvalRequest.updateMany).toHaveBeenCalled();
  });

  it('runs whatever handler a document type registers', async () => {
    const { service, tx, registry } = makeHarness(null);
    const onApproved = jest.fn().mockResolvedValue(undefined);
    registry.register({ approvalType: ApprovalType.PURCHASE_ORDER, onApproved });
    jest
      .spyOn(service, 'getApproval')
      .mockResolvedValue(makeApproval({ approvalType: 'PURCHASE_ORDER' }) as never);

    await service.approve('appr-1', 'approver-1', 'company-1', {} as never);

    expect(onApproved).toHaveBeenCalledWith(tx, expect.objectContaining({ approverId: 'approver-1', companyId: 'company-1', request: expect.objectContaining({ id: 'appr-1' }) }));
  });
});

describe('ApprovalHandlerRegistry', () => {
  it('refuses a second, different handler for the same type, but tolerates re-registering the same one', () => {
    const registry = new ApprovalHandlerRegistry();
    const handler = new StocktakeApprovalHandler();
    registry.register(handler);
    registry.register(handler);
    expect(registry.get(ApprovalType.INVENTORY_ADJUSTMENT)).toBe(handler);
    expect(() => registry.register(new StocktakeApprovalHandler())).toThrow(/already registered/);
    expect(registry.get(ApprovalType.GOODS_RECEIPT)).toBeUndefined();
  });
});

describe('ApprovalService requests made by hand', () => {
  it('refuses a request for a document type that is approved by submitting the document', async () => {
    const { service } = makeHarness(null);
    await expect(
      service.createApprovalRequest({ approvalType: ApprovalType.INVENTORY_ADJUSTMENT, referenceId: 'stc-1', assignedTo: 'colleague-1' } as never, 'counter-1', 'company-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
