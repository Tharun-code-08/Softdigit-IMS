import { ApprovalService } from './approval.service';

function setup(existing: { id: string; approvalId: string } | null) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    idempotencyKey: { findUnique: jest.fn().mockResolvedValue(existing ? { result: { id: existing.id } } : null), upsert: jest.fn() },
    approvalComment: { create: jest.fn().mockResolvedValue({ id: 'c-new', approvalId: 'a1' }), findUniqueOrThrow: jest.fn().mockResolvedValue(existing) },
  };
  const prisma = { $transaction: async (work: (t: typeof tx) => unknown) => work(tx), approvalComment: { create: jest.fn().mockResolvedValue({ id: 'c-plain' }) } };
  const service = new ApprovalService(prisma as never, {} as never, {} as never, {} as never);
  jest.spyOn(service, 'getApproval').mockResolvedValue({} as never);
  return { service, prisma, tx };
}

describe('a comment on an approval, sent with a key', () => {
  it('is written once and remembered for the person', async () => {
    const { service, tx } = setup(null);
    await expect(service.addComment('a1', 'u1', 'co-1', 'ok', undefined, 'k1')).resolves.toMatchObject({ id: 'c-new' });
    expect(tx.idempotencyKey.upsert.mock.calls[0][0].create).toMatchObject({ key: 'approval-comment:create:company:co-1:user:u1:k1', userId: 'u1', result: { id: 'c-new' } });
  });

  it('gives the first one back on a repeat, and refuses the key on another request', async () => {
    const again = setup({ id: 'c-1', approvalId: 'a1' });
    await expect(again.service.addComment('a1', 'u1', 'co-1', 'ok', undefined, 'k1')).resolves.toMatchObject({ id: 'c-1' });
    expect(again.tx.approvalComment.create).not.toHaveBeenCalled();
    const elsewhere = setup({ id: 'c-1', approvalId: 'a1' });
    await expect(elsewhere.service.addComment('a2', 'u1', 'co-1', 'ok', undefined, 'k1')).rejects.toThrow('another request');
  });

  it('is written as before without a key', async () => {
    const { service, prisma, tx } = setup(null);
    await expect(service.addComment('a1', 'u1', 'co-1', 'ok')).resolves.toMatchObject({ id: 'c-plain' });
    expect(prisma.approvalComment.create).toHaveBeenCalledTimes(1);
    expect(tx.idempotencyKey.upsert).not.toHaveBeenCalled();
  });
});
