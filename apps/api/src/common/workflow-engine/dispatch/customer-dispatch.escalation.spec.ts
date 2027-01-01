import { CustomerDispatchService } from './customer-dispatch.service';

describe('CustomerDispatchService escalation to staff', () => {
  it('links the notice to the overdue invoice itself', async () => {
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'owner' }]) },
      notificationDelivery: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
    };
    const notifications = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
    const service = new CustomerDispatchService(
      prisma as never, notifications as never, {} as never, {} as never, {} as never,
      { record: jest.fn() } as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    );
    const internals = service as unknown as { record: jest.Mock; escalateToStaff: (envelope: unknown, payload: unknown) => Promise<void> };
    internals.record = jest.fn();

    await internals.escalateToStaff(
      { eventId: 'e1', companyId: 'co', correlationId: 'c1', classification: 'OPERATIONAL' },
      { invoiceId: 'inv-9', invoiceNumber: 'INV-9', daysFromDue: 12, balanceDue: 500, stepIndex: 4, tone: 'FINAL' },
    );

    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ referenceType: 'invoice', referenceId: 'inv-9', deepLink: '/invoices/inv-9' }),
      null,
      'co',
    );
  });
});
