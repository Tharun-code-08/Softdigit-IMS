import { validatePayload } from '../../../common/event-platform/schema-registry';
import { lookupEvent } from '../../../common/event-platform/event-ownership';
import { NOTIFICATION_RULES } from '../../../common/workflow-engine/notification-rules';
import { ApprovalService } from './approval.service';

// S17: approvals emit approval.requested / approved / rejected in the caller's transaction.

const row = { id: '11111111-1111-4111-8111-111111111111', companyId: 'co', requestedBy: '22222222-2222-4222-8222-222222222222', assignedTo: '33333333-3333-4333-8333-333333333333', approvalType: 'JOURNAL_ENTRY', documentNumber: 'JV-001', description: null };

function setup() {
  const outbox = { emit: jest.fn().mockResolvedValue('e1') };
  const service = new ApprovalService({} as never, {} as never, {} as never, {} as never, outbox as never);
  return { outbox, service };
}

describe('ApprovalService notifications', () => {
  it('tells the approver, in the given transaction, with a payload the registry accepts', async () => {
    const { outbox, service } = setup();
    const tx = {} as never;
    await service.notifyRequested(tx, row);
    expect(outbox.emit).toHaveBeenCalledWith(tx, expect.objectContaining({ eventType: 'approval.requested', aggregateId: row.id, companyId: 'co', actorId: row.requestedBy }));
    const payload = outbox.emit.mock.calls[0][1].payload;
    expect(payload).toEqual({ approvalId: row.id, approvalType: 'JOURNAL_ENTRY', assignedToUserId: row.assignedTo, documentNumber: 'JV-001' });
    expect(validatePayload(lookupEvent('approval.requested', 1)!.payloadSchema, payload)).toEqual([]);
  });

  it('tells the requester of a decision, with the reason for a rejection', async () => {
    const { outbox, service } = setup();
    await service.notifyDecided({} as never, row, 'APPROVED', { deciderId: row.assignedTo });
    await service.notifyDecided({} as never, row, 'REJECTED', { deciderId: row.assignedTo, reason: 'Wrong customer' });
    const [approved, rejected] = outbox.emit.mock.calls.map((c) => c[1]);
    expect(approved).toMatchObject({ eventType: 'approval.approved', actorId: row.assignedTo, payload: { requestedByUserId: row.requestedBy } });
    expect(approved.payload.rejectionReason).toBeUndefined();
    expect(rejected).toMatchObject({ eventType: 'approval.rejected', payload: { requestedByUserId: row.requestedBy, rejectionReason: 'Wrong customer' } });
    expect(validatePayload(lookupEvent('approval.rejected', 1)!.payloadSchema, rejected.payload)).toEqual([]);
  });

  it('links each notification to the approval', () => {
    for (const type of ['approval.requested', 'approval.approved', 'approval.rejected']) {
      expect(NOTIFICATION_RULES[type].build({ approvalId: row.id, approvalType: 'JOURNAL_ENTRY' }).deepLink).toBe(`/approvals/${row.id}`);
    }
  });

  it('does nothing without the outbox (hand-built services)', async () => {
    const service = new ApprovalService({} as never, {} as never, {} as never, {} as never);
    await expect(service.notifyRequested({} as never, row)).resolves.toBeUndefined();
  });
});
