import { ConnectorExecutionStatus, EventClassification, OutboxStatus } from '@prisma/client';
import { CONNECTOR_EXECUTION_RETENTION_DAYS, RetentionService } from './retention.service';

describe('RetentionService.cleanup', () => {
  function build() {
    const prisma = {
      outboxEvent: { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
      notificationDelivery: { deleteMany: jest.fn().mockResolvedValue({ count: 5 }) },
      connectorExecution: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    return { service: new RetentionService(prisma as never), prisma };
  }

  it('purges only ACKNOWLEDGED outbox events older than the window', async () => {
    const { service, prisma } = build();
    await service.cleanup();
    const where = prisma.outboxEvent.deleteMany.mock.calls[0][0].where;
    expect(where.status).toBe(OutboxStatus.ACKNOWLEDGED);
    expect(where.createdAt.lt).toBeInstanceOf(Date);
  });

  it('excludes SECURITY and COMPLIANCE deliveries from purge (permanent classes)', async () => {
    const { service, prisma } = build();
    const result = await service.cleanup();
    const where = prisma.notificationDelivery.deleteMany.mock.calls[0][0].where;
    expect(where.classification.notIn).toEqual([
      EventClassification.SECURITY,
      EventClassification.COMPLIANCE,
    ]);
    expect(result).toEqual({ outboxDeleted: 3, deliveriesDeleted: 5, connectorExecutionsDeleted: 2 });
  });

  it('purges finished connector executions a year after their last change, and keeps the ones still retrying', async () => {
    const { service, prisma } = build();
    const now = new Date('2026-11-08T00:00:00Z');
    await service.cleanup(now);
    const where = prisma.connectorExecution.deleteMany.mock.calls[0][0].where;
    expect(where.status.in).toEqual([
      ConnectorExecutionStatus.SUCCEEDED,
      ConnectorExecutionStatus.FAILED,
      ConnectorExecutionStatus.BLOCKED,
      ConnectorExecutionStatus.NOT_ENTITLED,
    ]);
    expect(where.status.in).not.toContain(ConnectorExecutionStatus.RETRYING);
    expect(where.updatedAt.lt).toEqual(new Date(now.getTime() - CONNECTOR_EXECUTION_RETENTION_DAYS * 24 * 60 * 60 * 1000));
  });
});
